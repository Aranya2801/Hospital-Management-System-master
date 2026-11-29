const express = require('express');
const { z } = require('zod');
const { sequelize, Ward, Bed, Admission, Patient, Doctor, Bill, BillItem } = require('../models');
const { allow } = require('../middleware/auth');
const { HttpError } = require('../middleware/errors');
const { audit } = require('../middleware/audit');
const billing = require('../services/billing');

const router = express.Router();

router.get('/', async (req, res) => {
  const wards = await Ward.findAll({ include: [{ model: Bed }], order: [['name', 'ASC']] });
  // natural sort so GA-2 comes before GA-10 (SQL would sort these as text)
  const byLabel = (a, b) => a.label.localeCompare(b.label, undefined, { numeric: true });
  res.json(
    wards.map((w) => {
      const beds = (w.Beds || []).sort(byLabel);
      const count = (s) => beds.filter((b) => b.status === s).length;
      return {
        ...w.toJSON(),
        Beds: beds,
        summary: {
          total: beds.length,
          available: count('available'),
          occupied: count('occupied'),
          cleaning: count('cleaning'),
          maintenance: count('maintenance'),
        },
      };
    })
  );
});

router.post('/', allow('admin'), async (req, res) => {
  const body = z
    .object({
      name: z.string().min(2),
      type: z.enum(['general', 'semi_private', 'private', 'icu', 'emergency']),
      dailyRate: z.number().int().positive(),
      beds: z.number().int().min(0).max(200).default(0),
      prefix: z.string().max(6).optional(),
    })
    .parse(req.body);
  const ward = await sequelize.transaction(async (t) => {
    const w = await Ward.create(body, { transaction: t });
    const prefix = body.prefix || body.name.slice(0, 3).toUpperCase();
    const beds = Array.from({ length: body.beds }, (_, i) => ({ WardId: w.id, label: `${prefix}-${i + 1}` }));
    if (beds.length) await Bed.bulkCreate(beds, { transaction: t });
    return w;
  });
  res.status(201).json(ward);
});

// nurses flip cleaning -> available etc. occupied is only set via admit/discharge
router.patch('/beds/:id', allow('nurse'), async (req, res) => {
  const { status } = z.object({ status: z.enum(['available', 'cleaning', 'maintenance']) }).parse(req.body);
  const bed = await Bed.findByPk(req.params.id);
  if (!bed) throw new HttpError(404, 'Bed not found');
  if (bed.status === 'occupied') throw new HttpError(409, 'Discharge or transfer the patient first');
  await bed.update({ status });
  res.json(bed);
});

router.get('/admissions', allow('doctor', 'nurse', 'accountant'), async (req, res) => {
  const where = {};
  if (req.query.status) where.status = req.query.status;
  res.json(
    await Admission.findAll({
      where,
      include: [{ model: Patient, attributes: ['id', 'mrn', 'firstName', 'lastName'] }, { model: Bed, include: [Ward] }],
      order: [['admittedAt', 'DESC']],
    })
  );
});

router.post('/admissions', allow('doctor', 'nurse'), async (req, res) => {
  const body = z
    .object({ PatientId: z.number().int(), BedId: z.number().int(), DoctorId: z.number().int(), diagnosis: z.string().optional() })
    .parse(req.body);

  const adm = await sequelize.transaction(async (t) => {
    const [patient, bed, doctor] = await Promise.all([
      Patient.findByPk(body.PatientId, { transaction: t }),
      Bed.findByPk(body.BedId, { transaction: t }),
      Doctor.findByPk(body.DoctorId, { transaction: t }),
    ]);
    if (!patient || !bed || !doctor) throw new HttpError(404, 'Patient, bed or doctor not found');
    if (bed.status !== 'available') throw new HttpError(409, `Bed is ${bed.status}`);

    const already = await Admission.findOne({ where: { PatientId: patient.id, status: 'admitted' }, transaction: t });
    if (already) throw new HttpError(409, 'Patient is already admitted');

    await bed.update({ status: 'occupied' }, { transaction: t });
    return Admission.create({ ...body }, { transaction: t });
  });
  await audit(req, 'admit', 'Admission', adm.id, { bed: body.BedId });
  res.status(201).json(adm);
});

router.post('/admissions/:id/transfer', allow('doctor', 'nurse'), async (req, res) => {
  const { BedId } = z.object({ BedId: z.number().int() }).parse(req.body);
  const adm = await sequelize.transaction(async (t) => {
    const a = await Admission.findByPk(req.params.id, { transaction: t });
    if (!a || a.status !== 'admitted') throw new HttpError(404, 'Active admission not found');
    const target = await Bed.findByPk(BedId, { transaction: t });
    if (!target || target.status !== 'available') throw new HttpError(409, 'Target bed not available');
    await Bed.update({ status: 'cleaning' }, { where: { id: a.BedId }, transaction: t });
    await target.update({ status: 'occupied' }, { transaction: t });
    // NOTE: room charges are billed at the rate of the bed at discharge. Good enough for
    // now, per-segment billing would need a bed_assignments table.
    return a.update({ BedId }, { transaction: t });
  });
  await audit(req, 'transfer', 'Admission', adm.id, { to: BedId });
  res.json(adm);
});

// discharge closes the admission, frees the bed (to cleaning) and drafts the room bill
router.post('/admissions/:id/discharge', allow('doctor'), async (req, res) => {
  const result = await sequelize.transaction(async (t) => {
    const adm = await Admission.findByPk(req.params.id, { include: [{ model: Bed, include: [Ward] }], transaction: t });
    if (!adm || adm.status !== 'admitted') throw new HttpError(404, 'Active admission not found');

    const dischargedAt = new Date();
    await adm.update({ status: 'discharged', dischargedAt }, { transaction: t });
    await adm.Bed.update({ status: 'cleaning' }, { transaction: t });

    const days = billing.roomDays(adm.admittedAt, dischargedAt);
    const line = { category: 'room', qty: days, unitPrice: adm.Bed.Ward.dailyRate };
    const priced = { ...line, ...billing.priceLine(line), description: `${adm.Bed.Ward.name} - ${days} day(s)` };

    const bill = await Bill.create({ PatientId: adm.PatientId, AdmissionId: adm.id }, { transaction: t });
    await bill.update({ number: `IPD-${String(bill.id).padStart(6, '0')}` }, { transaction: t });
    await BillItem.create({ ...priced, BillId: bill.id }, { transaction: t });
    await bill.update(billing.totals([priced]), { transaction: t });
    return { admission: adm, bill };
  });
  await audit(req, 'discharge', 'Admission', result.admission.id);
  res.json(result);
});

module.exports = router;
