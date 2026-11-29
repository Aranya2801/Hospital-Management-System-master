const express = require('express');
const { z } = require('zod');
const { sequelize, Bill, BillItem, Payment, Patient } = require('../models');
const { allow } = require('../middleware/auth');
const { HttpError } = require('../middleware/errors');
const { audit } = require('../middleware/audit');
const billing = require('../services/billing');

const router = express.Router();

const itemSchema = z.object({
  category: z.enum(['consultation', 'procedure', 'room', 'pharmacy', 'consumable', 'lab']),
  description: z.string().min(1),
  qty: z.number().int().positive().default(1),
  unitPrice: z.number().int().nonnegative(), // paise
  gstRate: z.number().min(0).max(28).optional(),
});

async function loadBill(id, t) {
  const bill = await Bill.findByPk(id, {
    include: [{ model: BillItem, as: 'items' }, Payment, { model: Patient, attributes: ['id', 'mrn', 'firstName', 'lastName'] }],
    transaction: t,
  });
  if (!bill) throw new HttpError(404, 'Bill not found');
  return bill;
}

function present(bill) {
  const json = bill.toJSON();
  return { ...json, gst: billing.splitGst(bill.tax), balance: bill.total - bill.paid };
}

router.get('/', allow('accountant', 'receptionist'), async (req, res) => {
  const where = {};
  if (req.query.status) where.status = req.query.status;
  const bills = await Bill.findAll({
    where,
    include: [{ model: Patient, attributes: ['id', 'mrn', 'firstName', 'lastName'] }],
    order: [['createdAt', 'DESC']],
    limit: 200,
  });
  res.json(bills);
});

router.post('/', allow('accountant', 'receptionist'), async (req, res) => {
  const body = z
    .object({
      PatientId: z.number().int(),
      items: z.array(itemSchema).min(1),
      discount: z.number().int().nonnegative().default(0),
    })
    .parse(req.body);

  const patient = await Patient.findByPk(body.PatientId);
  if (!patient) throw new HttpError(404, 'Patient not found');

  const priced = body.items.map((i) => ({ ...i, ...billing.priceLine(i) }));
  let t;
  try {
    t = billing.totals(priced, body.discount);
  } catch (e) {
    throw new HttpError(400, e.message);
  }

  const bill = await sequelize.transaction(async (tx) => {
    const b = await Bill.create({ PatientId: patient.id, ...t }, { transaction: tx });
    await b.update({ number: `OPD-${String(b.id).padStart(6, '0')}` }, { transaction: tx });
    await BillItem.bulkCreate(
      priced.map((p) => ({ ...p, BillId: b.id })),
      { transaction: tx }
    );
    return b;
  });
  await audit(req, 'create', 'Bill', bill.id);
  res.status(201).json(present(await loadBill(bill.id)));
});

router.get('/:id', allow('accountant', 'receptionist'), async (req, res) => {
  res.json(present(await loadBill(req.params.id)));
});

router.post('/:id/issue', allow('accountant'), async (req, res) => {
  const bill = await loadBill(req.params.id);
  if (bill.status !== 'draft') throw new HttpError(409, `Bill is already ${bill.status}`);
  await bill.update({ status: 'issued' });
  await audit(req, 'issue', 'Bill', bill.id);
  res.json(present(bill));
});

router.post('/:id/payments', allow('accountant', 'receptionist'), async (req, res) => {
  const body = z
    .object({
      amount: z.number().int().positive(),
      method: z.enum(['cash', 'card', 'upi', 'insurance', 'bank']),
      reference: z.string().optional(),
    })
    .parse(req.body);

  const bill = await sequelize.transaction(async (t) => {
    const b = await loadBill(req.params.id, t);
    if (b.status === 'void') throw new HttpError(409, 'Bill is void');
    if (b.status === 'draft') throw new HttpError(409, 'Issue the bill before taking payment');
    if (b.paid + body.amount > b.total) {
      throw new HttpError(400, 'Payment exceeds balance', { balance: b.total - b.paid });
    }
    await Payment.create({ ...body, BillId: b.id }, { transaction: t });
    b.paid += body.amount;
    b.status = billing.statusAfterPayment(b);
    await b.save({ transaction: t });
    return b;
  });
  await audit(req, 'payment', 'Bill', bill.id, { amount: body.amount, method: body.method });
  res.status(201).json(present(await loadBill(bill.id)));
});

router.post('/:id/void', allow('admin'), async (req, res) => {
  const bill = await loadBill(req.params.id);
  if (bill.paid > 0) throw new HttpError(409, 'Refund payments before voiding');
  await bill.update({ status: 'void' });
  await audit(req, 'void', 'Bill', bill.id);
  res.json(present(bill));
});

module.exports = router;
