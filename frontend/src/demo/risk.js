// No-show risk for the static demo. Same features as ml_service/medcore_ml/features.py
// and same weights as the shipped logistic regression (scripts/export_weights.py).
import model from './noshow-weights.json';

export const MODEL_VERSION = model.version;

export function encode(f) {
  const age = Math.min(100, Math.max(0, f.age));
  const lead = Math.min(180, Math.max(0, f.lead_days));
  const prev = Math.max(0, f.prev_appointments);
  const ns = Math.max(0, f.prev_no_shows);
  const dow = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const x = {
    age,
    is_child: +(f.age < 18),
    is_young_adult: +(f.age >= 18 && f.age < 30),
    is_female: +(f.sex === 'F'),
    lead_days: lead,
    log_lead: Math.log1p(lead),
    same_day: +(lead === 0),
    sms_effective: +(f.sms_reminder === 1 && lead >= 2),
    sms_reminder: f.sms_reminder,
    hour: f.hour,
    early_slot: +(f.hour < 10),
    post_lunch: +(f.hour >= 13 && f.hour < 15),
    prev_appointments: prev,
    prev_no_shows: ns,
    hist_rate: (ns + 0.2 * 2) / (prev + 2),
    new_patient: +(prev === 0),
  };
  dow.forEach((d, i) => (x[`dow_${d}`] = +(f.weekday === i)));
  return x;
}

export function predict(features) {
  const x = encode(features);
  let z = model.intercept;
  for (const [k, w] of Object.entries(model.weights)) z += w * (x[k] ?? 0);
  return 1 / (1 + Math.exp(-z));
}
