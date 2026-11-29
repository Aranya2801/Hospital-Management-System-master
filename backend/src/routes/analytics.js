const express = require('express');
const { Op, fn, col } = require('sequelize');
const { Appointment, Patient, Bed, Bill, Payment, AuditLog, User } = require('../models');
const { allow } = require('../middleware/auth');
const sched = require('../services/scheduling');

const router = express.Router();

async function outstanding() {
  const open = { status: { [Op.in]: ['issued', 'partially_paid'] } };
  const [total, paid] = await Promise.all([Bill.sum('total', { where: open }), Bill.sum('paid', { where: open })]);
  return (total || 0) - (paid || 0);
}

router.get('/dashboard', allow('doctor', 'nurse', 'receptionist', 'accountant'), async (req, res) => {
  const today = sched.localDay(new Date());
  const { from, to } = sched.dayRange(today);

  const [patients, apptByStatus, beds, revenueToday] = await Promise.all([
    Patient.count(),
    Appointment.findAll({
      attributes: ['status', [fn('COUNT', col('id')), 'n']],
      where: { start: { [Op.gte]: from, [Op.lt]: to } },
      group: ['status'],
      raw: true,
    }),
    Bed.findAll({ attributes: ['status', [fn('COUNT', col('id')), 'n']], group: ['status'], raw: true }),
    Payment.sum('amount', { where: { createdAt: { [Op.gte]: from, [Op.lt]: to } } }),
  ]);

  const toMap = (rows) => Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
  const bedMap = toMap(beds);
  const totalBeds = Object.values(bedMap).reduce((a, b) => a + b, 0);

  res.json({
    date: today,
    patients,
    appointments: toMap(apptByStatus),
    beds: { ...bedMap, total: totalBeds, occupancy: totalBeds ? (bedMap.occupied || 0) / totalBeds : 0 },
    revenueToday: revenueToday || 0,
    outstanding: await outstanding(),
  });
});

// how well did the risk score do on appointments that have actually happened?
// used to keep an eye on model drift after deployment.
router.get('/no-show-calibration', allow('doctor'), async (req, res) => {
  const rows = await Appointment.findAll({
    where: { status: { [Op.in]: ['completed', 'no_show'] }, noShowRisk: { [Op.ne]: null } },
    attributes: ['noShowRisk', 'status'],
    raw: true,
  });
  const bins = Array.from({ length: 10 }, (_, i) => ({ lo: i / 10, hi: (i + 1) / 10, n: 0, noShows: 0 }));
  let brier = 0;
  for (const r of rows) {
    const y = r.status === 'no_show' ? 1 : 0;
    const b = bins[Math.min(9, Math.floor(r.noShowRisk * 10))];
    b.n += 1;
    b.noShows += y;
    brier += (r.noShowRisk - y) ** 2;
  }
  res.json({
    n: rows.length,
    brier: rows.length ? brier / rows.length : null,
    bins: bins.map((b) => ({ ...b, observedRate: b.n ? b.noShows / b.n : null })),
  });
});

router.get('/audit', allow('admin'), async (req, res) => {
  const where = {};
  if (req.query.entity) where.entity = req.query.entity;
  if (req.query.entityId) where.entityId = String(req.query.entityId);
  res.json(
    await AuditLog.findAll({
      where,
      include: [{ model: User, attributes: ['id', 'name', 'role'] }],
      order: [['createdAt', 'DESC']],
      limit: Math.min(500, Number(req.query.limit) || 100),
    })
  );
});

module.exports = router;
