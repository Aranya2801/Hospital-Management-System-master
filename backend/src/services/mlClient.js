const config = require('../config');
const { toLocal } = require('./scheduling');

// Feature names must match ml_service/medcore_ml/features.py
function buildFeatures({ patient, appointment, history, bookedAt = new Date() }) {
  const start = new Date(appointment.start);
  const dob = new Date(patient.dob);
  const age = Math.floor((start - dob) / (365.25 * 864e5));
  const leadDays = Math.max(0, Math.floor((start - bookedAt) / 864e5));
  const prevNoShows = history.filter((a) => a.status === 'no_show').length;
  const prevVisits = history.filter((a) => ['completed', 'no_show'].includes(a.status)).length;

  const local = toLocal(start); // don't depend on the server's TZ setting

  return {
    age,
    sex: patient.sex,
    lead_days: leadDays,
    weekday: local.getUTCDay(),
    hour: local.getUTCHours(),
    sms_reminder: patient.smsOptIn ? 1 : 0,
    prev_appointments: prevVisits,
    prev_no_shows: prevNoShows,
  };
}

// Never let the ML service block a booking. If it's down or slow we just store null.
async function predictNoShow(features, { timeoutMs = 800 } = {}) {
  if (process.env.ML_DISABLED === '1') return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${config.mlServiceUrl}/predict/no-show`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(features),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const body = await res.json();
    return { risk: body.probability, version: body.model_version };
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { buildFeatures, predictNoShow };
