const express = require('express');
const { z } = require('zod');
const { Op } = require('sequelize');
const { Patient, Appointment, Admission, Bill, Doctor, User } = require('../models');
const { allow } = require('../middleware/auth');
const { HttpError } = require('../middleware/errors');
const { audit } = require('../middleware/audit');

const router = express.Router();

const phone = z.string().regex(/^\+?[0-9]{10,13}$/, 'Phone should be 10-13 digits');

const patientSchema = z.object({
  firstName: z.string().trim().min(1),
  lastName: z.string().trim().min(1),
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'dob must be YYYY-MM-DD'),
  sex: z.enum(['F', 'M', 'O']),
  phone,
  email: z.string().email().optional().nullable(),
  address: z.string().optional().nullable(),
  bloodGroup: z
    .enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'])
    .optional()
    .nullable(),
  smsOptIn: z.boolean().optional(),
  emergencyContact: z.string().optional().nullable(),
});

const clinical = ['doctor', 'nurse', 'receptionist'];

router.get('/', allow(...clinical, 'accountant', 'lab', 'pharmacist'), async (req, res) => {
  const q = (req.query.q || '').trim();
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Number(req.query.limit) || 20);

  const where = {};
  if (q) {
    const like = { [Op.like]: `%${q}%` };
    where[Op.or] = [{ firstName: like }, { lastName: like }, { mrn: like }, { phone: like }];
  }
  const { rows, count } = await Patient.findAndCountAll({
    where,
    limit,
    offset: (page - 1) * limit,
    order: [['createdAt', 'DESC']],
  });
  res.json({ data: rows, total: count, page, limit });
});

router.post('/', allow('receptionist', 'nurse', 'doctor'), async (req, res) => {
  const body = patientSchema.parse(req.body);

  // cheap duplicate check: same name + dob + phone is almost surely the same person
  const dupe = await Patient.findOne({
    where: { firstName: body.firstName, lastName: body.lastName, dob: body.dob, phone: body.phone },
  });
  if (dupe) throw new HttpError(409, 'Patient looks already registered', { mrn: dupe.mrn, id: dupe.id });

  const patient = await Patient.create(body);
  await audit(req, 'create', 'Patient', patient.id);
  res.status(201).json(patient);
});

async function load(id) {
  const p = await Patient.findByPk(id);
  if (!p) throw new HttpError(404, 'Patient not found');
  return p;
}

router.get('/:id', allow(...clinical, 'accountant', 'lab', 'pharmacist'), async (req, res) => {
  const p = await load(req.params.id);
  await audit(req, 'read', 'Patient', p.id);
  res.json(p);
});

router.put('/:id', allow(...clinical), async (req, res) => {
  const p = await load(req.params.id);
  const body = patientSchema.partial().parse(req.body);
  await p.update(body);
  await audit(req, 'update', 'Patient', p.id, { fields: Object.keys(body) });
  res.json(p);
});

// soft delete only; the row stays for the audit trail
router.delete('/:id', allow('admin'), async (req, res) => {
  const p = await load(req.params.id);
  await p.destroy();
  await audit(req, 'delete', 'Patient', p.id);
  res.status(204).end();
});

router.get('/:id/history', allow('doctor', 'nurse'), async (req, res) => {
  const p = await load(req.params.id);
  const [appointments, admissions] = await Promise.all([
    Appointment.findAll({
      where: { PatientId: p.id },
      include: [{ model: Doctor, include: [{ model: User, attributes: ['name'] }] }],
      order: [['start', 'DESC']],
    }),
    Admission.findAll({ where: { PatientId: p.id }, order: [['admittedAt', 'DESC']] }),
  ]);
  await audit(req, 'read_history', 'Patient', p.id);
  res.json({ patient: p, appointments, admissions });
});

router.get('/:id/bills', allow('accountant', 'receptionist'), async (req, res) => {
  const p = await load(req.params.id);
  res.json(await Bill.findAll({ where: { PatientId: p.id }, order: [['createdAt', 'DESC']] }));
});

module.exports = router;
