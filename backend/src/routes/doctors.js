const express = require('express');
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const { sequelize, Doctor, Department, User } = require('../models');
const { allow } = require('../middleware/auth');
const { HttpError } = require('../middleware/errors');
const { audit } = require('../middleware/audit');
const { describeSlots, appointmentsForDay } = require('../services/scheduling');
const { Appointment } = require('../models');

const router = express.Router();

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'use HH:MM');

router.get('/departments', async (req, res) => {
  res.json(await Department.findAll({ order: [['name', 'ASC']] }));
});

router.post('/departments', allow('admin'), async (req, res) => {
  const body = z.object({ name: z.string().min(2), code: z.string().min(2).max(10) }).parse(req.body);
  const d = await Department.create({ ...body, code: body.code.toUpperCase() });
  res.status(201).json(d);
});

router.get('/', async (req, res) => {
  const where = {};
  if (req.query.department) where.DepartmentId = req.query.department;
  const docs = await Doctor.findAll({
    where,
    include: [
      { model: User, attributes: ['id', 'name', 'email', 'active'] },
      { model: Department, attributes: ['id', 'name', 'code'] },
    ],
  });
  res.json(docs.filter((d) => d.User && d.User.active));
});

const doctorSchema = z
  .object({
    name: z.string().min(2),
    email: z.string().email(),
    password: z.string().min(10),
    specialization: z.string().min(2),
    registrationNo: z.string().optional(),
    DepartmentId: z.number().int(),
    consultationFee: z.number().int().nonnegative().optional(),
    workStart: hhmm.optional(),
    workEnd: hhmm.optional(),
    workDays: z.string().regex(/^[0-6](,[0-6])*$/).optional(),
    maxOverbookPerDay: z.number().int().min(0).max(10).optional(),
  })
  .refine((d) => !d.workStart || !d.workEnd || d.workStart < d.workEnd, {
    message: 'workStart must be before workEnd',
  });

// creates the login and the doctor profile together
router.post('/', allow('admin'), async (req, res) => {
  const { name, email, password, ...profile } = doctorSchema.parse(req.body);
  const dept = await Department.findByPk(profile.DepartmentId);
  if (!dept) throw new HttpError(400, 'Unknown department');

  const doctor = await sequelize.transaction(async (t) => {
    const user = await User.create(
      { name, email: email.toLowerCase(), role: 'doctor', passwordHash: await bcrypt.hash(password, 12) },
      { transaction: t }
    );
    return Doctor.create({ ...profile, UserId: user.id }, { transaction: t });
  });
  await audit(req, 'create', 'Doctor', doctor.id);
  res.status(201).json(doctor);
});

router.patch('/:id/schedule', allow('admin', 'doctor'), async (req, res) => {
  const doctor = await Doctor.findByPk(req.params.id);
  if (!doctor) throw new HttpError(404, 'Doctor not found');
  if (req.user.role === 'doctor' && doctor.UserId !== req.user.id) {
    throw new HttpError(403, 'You can only edit your own schedule');
  }
  const body = z
    .object({
      workStart: hhmm.optional(),
      workEnd: hhmm.optional(),
      workDays: z.string().regex(/^[0-6](,[0-6])*$/).optional(),
      maxOverbookPerDay: z.number().int().min(0).max(10).optional(),
    })
    .parse(req.body);
  const next = { ...doctor.get(), ...body };
  if (next.workStart >= next.workEnd) throw new HttpError(400, 'workStart must be before workEnd');
  await doctor.update(body);
  res.json(doctor);
});

router.get('/:id/slots', async (req, res) => {
  const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(req.query.date);
  const doctor = await Doctor.findByPk(req.params.id);
  if (!doctor) throw new HttpError(404, 'Doctor not found');
  const appts = await appointmentsForDay(Appointment, doctor.id, day);
  res.json({ date: day, slots: describeSlots(doctor, day, appts) });
});

module.exports = router;
