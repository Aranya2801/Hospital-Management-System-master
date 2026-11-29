const express = require('express');
const { z } = require('zod');
const { Op } = require('sequelize');
const { sequelize, Appointment, Patient, Doctor, User } = require('../models');
const { allow } = require('../middleware/auth');
const { HttpError } = require('../middleware/errors');
const { audit } = require('../middleware/audit');
const sched = require('../services/scheduling');
const ml = require('../services/mlClient');
const config = require('../config');

const router = express.Router();

const front = ['receptionist', 'nurse', 'doctor'];

router.get('/', allow(...front), async (req, res) => {
  const where = {};
  if (req.query.doctor) where.DoctorId = req.query.doctor;
  if (req.query.patient) where.PatientId = req.query.patient;
  if (req.query.status) where.status = req.query.status;
  if (req.query.date) {
    const { from, to } = sched.dayRange(req.query.date);
    where.start = { [Op.gte]: from, [Op.lt]: to };
  }
  // doctors only see their own list
  if (req.user.role === 'doctor') {
    const me = await Doctor.findOne({ where: { UserId: req.user.id } });
    where.DoctorId = me ? me.id : -1;
  }
  const rows = await Appointment.findAll({
    where,
    include: [
      { model: Patient, attributes: ['id', 'mrn', 'firstName', 'lastName', 'phone'] },
      { model: Doctor, attributes: ['id', 'specialization'], include: [{ model: User, attributes: ['name'] }] },
    ],
    order: [['start', 'ASC']],
    limit: 500,
  });
  res.json(rows);
});

const bookSchema = z.object({
  PatientId: z.number().int(),
  DoctorId: z.number().int(),
  start: z.string().datetime({ offset: true }),
  reason: z.string().max(255).optional(),
});

router.post('/', allow(...front), async (req, res) => {
  const body = bookSchema.parse(req.body);
  const start = new Date(body.start);
  const end = new Date(start.getTime() + config.slotMinutes * 60000);
  if (start < new Date()) throw new HttpError(400, "Can't book in the past");

  const [patient, doctor] = await Promise.all([Patient.findByPk(body.PatientId), Doctor.findByPk(body.DoctorId)]);
  if (!patient) throw new HttpError(404, 'Patient not found');
  if (!doctor) throw new HttpError(404, 'Doctor not found');

  // the slot must be one of the doctor's real slots
  const day = sched.localDay(start);
  const grid = sched.slotGrid(doctor, day);
  if (!grid.some((s) => s.start.getTime() === start.getTime())) {
    throw new HttpError(400, 'Doctor is not available at that time');
  }

  // risk is computed before the transaction so a slow ML call doesn't hold a lock
  const history = await Appointment.findAll({ where: { PatientId: patient.id }, attributes: ['status'] });
  const features = ml.buildFeatures({ patient, appointment: { start }, history });
  const prediction = await ml.predictNoShow(features);

  const appt = await sequelize.transaction(async (t) => {
    const dayAppts = await sched.appointmentsForDay(Appointment, doctor.id, day, t);
    const samePatient = dayAppts.find((a) => a.PatientId === patient.id);
    if (samePatient) throw new HttpError(409, 'Patient already has an appointment with this doctor that day');

    const verdict = sched.checkBooking({ doctor, dayAppointments: dayAppts, start, end });
    if (!verdict.ok) throw new HttpError(409, verdict.reason);

    return Appointment.create(
      {
        PatientId: patient.id,
        DoctorId: doctor.id,
        start,
        end,
        reason: body.reason,
        isOverbook: verdict.overbook,
        noShowRisk: prediction ? prediction.risk : null,
        riskModelVersion: prediction ? prediction.version : null,
      },
      { transaction: t }
    );
  });

  await audit(req, 'create', 'Appointment', appt.id, { overbook: appt.isOverbook });
  res.status(201).json(appt);
});

// allowed status moves. anything else is a 409
const TRANSITIONS = {
  scheduled: ['checked_in', 'cancelled', 'no_show'],
  checked_in: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
  no_show: [],
};

router.patch('/:id/status', allow(...front), async (req, res) => {
  const { status } = z.object({ status: z.enum(Object.keys(TRANSITIONS)) }).parse(req.body);
  const appt = await Appointment.findByPk(req.params.id);
  if (!appt) throw new HttpError(404, 'Appointment not found');

  if (!TRANSITIONS[appt.status].includes(status)) {
    throw new HttpError(409, `Can't go from ${appt.status} to ${status}`);
  }
  if (status === 'no_show' && appt.start > new Date()) {
    throw new HttpError(409, "Can't mark no-show before the appointment time");
  }

  const patch = { status };
  if (status === 'checked_in') {
    // OPD token = order of arrival for that doctor today
    const { from, to } = sched.dayRange(sched.localDay(appt.start));
    const arrived = await Appointment.count({
      where: {
        DoctorId: appt.DoctorId,
        checkedInAt: { [Op.ne]: null },
        start: { [Op.gte]: from, [Op.lt]: to },
      },
    });
    patch.token = arrived + 1;
    patch.checkedInAt = new Date();
  }
  await appt.update(patch);
  await audit(req, 'status', 'Appointment', appt.id, { status });
  res.json(appt);
});

module.exports = router;
