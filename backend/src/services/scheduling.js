const { Op } = require('sequelize');
const config = require('../config');

const TZ = process.env.HOSPITAL_TZ_OFFSET || '+05:30';

// Overbooking rule (see docs/research.md for where these numbers come from):
// a second patient can be put into an already-booked slot only if the patient
// already sitting in that slot is predicted to be fairly likely to not show up.
const OVERBOOK_MIN_RISK = Number(process.env.OVERBOOK_MIN_RISK || 0.3);

function toDate(day, hhmm) {
  return new Date(`${day}T${hhmm}:00${TZ}`);
}

// UTC instant -> 'YYYY-MM-DD' in hospital local time
const [, tzSign, tzH, tzM] = TZ.match(/([+-])(\d\d):(\d\d)/);
const OFFSET_MS = (tzSign === '-' ? -1 : 1) * (Number(tzH) * 60 + Number(tzM)) * 60000;

// returns a Date whose getUTC*() fields read as hospital wall-clock time
function toLocal(date) {
  return new Date(new Date(date).getTime() + OFFSET_MS);
}

function localDay(date) {
  return toLocal(date).toISOString().slice(0, 10);
}

function dayRange(day) {
  const from = toDate(day, '00:00');
  return { from, to: new Date(from.getTime() + 864e5) };
}

function weekdayOf(day) {
  // day is YYYY-MM-DD in hospital local time; noon avoids DST/offset edge cases
  return new Date(`${day}T12:00:00${TZ}`).getUTCDay();
}

function worksOn(doctor, day) {
  const days = String(doctor.workDays || '')
    .split(',')
    .filter(Boolean)
    .map(Number);
  return days.includes(weekdayOf(day));
}

function slotGrid(doctor, day, minutes = config.slotMinutes) {
  if (!worksOn(doctor, day)) return [];
  const start = toDate(day, doctor.workStart);
  const end = toDate(day, doctor.workEnd);
  const out = [];
  for (let t = start.getTime(); t + minutes * 60000 <= end.getTime(); t += minutes * 60000) {
    out.push({ start: new Date(t), end: new Date(t + minutes * 60000) });
  }
  return out;
}

function overlaps(a, b) {
  return a.start < b.end && b.start < a.end;
}

const ACTIVE = ['scheduled', 'checked_in', 'completed'];

async function appointmentsForDay(Appointment, doctorId, day, transaction) {
  const { from, to } = dayRange(day);
  return Appointment.findAll({
    where: {
      DoctorId: doctorId,
      status: { [Op.in]: ACTIVE },
      start: { [Op.gte]: from, [Op.lt]: to },
    },
    order: [['start', 'ASC']],
    transaction,
  });
}

/**
 * Decide whether a new booking at [start, end) is allowed.
 * Returns { ok, overbook, reason }.
 */
function checkBooking({ doctor, dayAppointments, start, end }) {
  const clashing = dayAppointments.filter((a) => overlaps(a, { start, end }));
  if (clashing.length === 0) return { ok: true, overbook: false };

  if (clashing.length > 1) return { ok: false, reason: 'Slot already double-booked' };

  const usedOverbooks = dayAppointments.filter((a) => a.isOverbook).length;
  if (usedOverbooks >= doctor.maxOverbookPerDay) {
    return { ok: false, reason: 'Daily overbooking limit reached for this doctor' };
  }

  const existing = clashing[0];
  if (existing.noShowRisk == null) {
    // no prediction available -> we don't guess, just refuse
    return { ok: false, reason: 'Slot taken (no risk score available for overbooking)' };
  }
  if (existing.noShowRisk < OVERBOOK_MIN_RISK) {
    return { ok: false, reason: 'Slot taken and current patient is likely to attend' };
  }
  return { ok: true, overbook: true };
}

function describeSlots(doctor, day, dayAppointments) {
  return slotGrid(doctor, day).map((slot) => {
    const inSlot = dayAppointments.filter((a) => overlaps(a, slot));
    let state = 'free';
    if (inSlot.length) {
      const verdict = checkBooking({ doctor, dayAppointments, ...slot });
      state = verdict.ok ? 'overbookable' : 'booked';
    }
    return { start: slot.start.toISOString(), end: slot.end.toISOString(), state };
  });
}

module.exports = {
  OVERBOOK_MIN_RISK,
  toDate,
  localDay,
  toLocal,
  dayRange,
  worksOn,
  slotGrid,
  overlaps,
  checkBooking,
  describeSlots,
  appointmentsForDay,
};
