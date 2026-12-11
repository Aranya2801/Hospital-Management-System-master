// In-browser stand-in for the Express API, used only by the GitHub Pages demo
// (VITE_DEMO=1). It answers the same routes with the same rules as backend/src:
// slot grid, overbooking rule, status transitions, GST billing in paise, RBAC.
// State lives in localStorage and is rebuilt every day so the demo stays current.
import { MODEL_VERSION, predict } from './risk';

const KEY = 'mc_demo_v1';
export const DEMO_PASSWORD = 'Medcore@2026';
const SLOT_MIN = 15;
const OVERBOOK_MIN_RISK = 0.3;
const IST = 330 * 60000;
const GST = { consultation: 0, procedure: 0, room: 0, pharmacy: 12, consumable: 18, lab: 0 };

export class DemoError extends Error {
  constructor(status, error, details) {
    super(error);
    this.status = status;
    this.body = { error, details };
  }
}

// ---------- time helpers (hospital time is IST, same as the backend default) ----------
const localDay = (d) => new Date(new Date(d).getTime() + IST).toISOString().slice(0, 10);
const toDate = (day, hhmm) => new Date(`${day}T${hhmm}:00+05:30`);
const dayRange = (day) => {
  const from = toDate(day, '00:00');
  return { from, to: new Date(from.getTime() + 864e5) };
};
const weekdayOf = (day) => new Date(`${day}T12:00:00+05:30`).getUTCDay();
const addDays = (day, n) => localDay(toDate(day, '12:00').getTime() + n * 864e5);
const t = (iso) => new Date(iso).getTime();

function slotGrid(doc, day) {
  if (!doc.workDays.split(',').map(Number).includes(weekdayOf(day))) return [];
  const out = [];
  const end = toDate(day, doc.workEnd).getTime();
  for (let s = toDate(day, doc.workStart).getTime(); s + SLOT_MIN * 60000 <= end; s += SLOT_MIN * 60000) {
    out.push({ start: s, end: s + SLOT_MIN * 60000 });
  }
  return out;
}

const overlaps = (a, b) => t(a.start) < t(b.end) && t(b.start) < t(a.end);
const ACTIVE = ['scheduled', 'checked_in', 'completed'];

function dayAppointments(db, doctorId, day) {
  const { from, to } = dayRange(day);
  return db.appointments
    .filter((a) => a.DoctorId === doctorId && ACTIVE.includes(a.status) && t(a.start) >= from && t(a.start) < to)
    .sort((a, b) => t(a.start) - t(b.start));
}

function checkBooking(doc, dayAppts, slot) {
  const clashing = dayAppts.filter((a) => overlaps(a, slot));
  if (!clashing.length) return { ok: true, overbook: false };
  if (clashing.length > 1) return { ok: false, reason: 'Slot already double-booked' };
  if (dayAppts.filter((a) => a.isOverbook).length >= doc.maxOverbookPerDay) {
    return { ok: false, reason: 'Daily overbooking limit reached for this doctor' };
  }
  const risk = clashing[0].noShowRisk;
  if (risk == null) return { ok: false, reason: 'Slot taken (no risk score available for overbooking)' };
  if (risk < OVERBOOK_MIN_RISK) return { ok: false, reason: 'Slot taken and current patient is likely to attend' };
  return { ok: true, overbook: true };
}

function features(db, patient, start, bookedAt) {
  const history = db.appointments.filter((a) => a.PatientId === patient.id && t(a.start) < t(start));
  const local = new Date(t(start) + IST);
  return {
    age: Math.floor((t(start) - t(patient.dob)) / (365.25 * 864e5)),
    sex: patient.sex,
    lead_days: Math.max(0, Math.floor((t(start) - bookedAt) / 864e5)),
    weekday: local.getUTCDay(),
    hour: local.getUTCHours(),
    sms_reminder: patient.smsOptIn ? 1 : 0,
    prev_appointments: history.filter((a) => ['completed', 'no_show'].includes(a.status)).length,
    prev_no_shows: history.filter((a) => a.status === 'no_show').length,
  };
}

// ---------- billing (backend/src/services/billing.js) ----------
function priceLine(i) {
  const rate = i.gstRate != null ? i.gstRate : GST[i.category] || 0;
  const lineTotal = (i.qty || 1) * i.unitPrice;
  return { ...i, qty: i.qty || 1, gstRate: rate, lineTotal, lineTax: Math.round((lineTotal * rate) / 100) };
}
function totals(items, discount = 0) {
  const subtotal = items.reduce((s, i) => s + i.lineTotal, 0);
  const tax = items.reduce((s, i) => s + i.lineTax, 0);
  return { subtotal, tax, discount, total: subtotal - discount + tax };
}
const splitGst = (tax) => ({ cgst: tax - Math.floor(tax / 2), sgst: Math.floor(tax / 2) });

// ---------- seed ----------
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

function seed() {
  const now = Date.now();
  const today = localDay(now);
  const rand = rng(Number(today.replaceAll('-', '')));
  const iso = (ms) => new Date(ms).toISOString();
  const db = { day: today, ids: {}, users: [], departments: [], doctors: [], patients: [], appointments: [], wards: [], beds: [], admissions: [], bills: [], items: [], payments: [], audit: [] };
  const id = (k) => (db.ids[k] = (db.ids[k] || 0) + 1);

  const staff = [
    ['Admin', 'admin@medcore.local', 'admin'],
    ['Front Desk', 'reception@medcore.local', 'receptionist'],
    ['Nurse Station', 'nurse@medcore.local', 'nurse'],
    ['Accounts', 'accounts@medcore.local', 'accountant'],
    ['Pharmacy', 'pharmacy@medcore.local', 'pharmacist'],
    ['Lab', 'lab@medcore.local', 'lab'],
  ];
  for (const [name, email, role] of staff) db.users.push({ id: id('user'), name, email, role, active: true, failedLogins: 0, lockedUntil: null });

  for (const [name, code] of [['General Medicine', 'GM'], ['Cardiology', 'CARD'], ['Orthopaedics', 'ORTHO'], ['Paediatrics', 'PAED']]) {
    db.departments.push({ id: id('dept'), name, code });
  }

  const docs = [
    ['Dr. Nandini Rao', 'nandini@medcore.local', 'Internal Medicine', 1, 50000],
    ['Dr. Sameer Ghosh', 'sameer@medcore.local', 'Cardiology', 2, 100000],
    ['Dr. Kavya Menon', 'kavya@medcore.local', 'Orthopaedics', 3, 80000],
    ['Dr. Rahul Verma', 'rahul@medcore.local', 'Paediatrics', 4, 60000],
  ];
  for (const [name, email, specialization, DepartmentId, consultationFee] of docs) {
    const u = { id: id('user'), name, email, role: 'doctor', active: true, failedLogins: 0, lockedUntil: null };
    db.users.push(u);
    db.doctors.push({ id: id('doctor'), UserId: u.id, DepartmentId, specialization, consultationFee, workStart: '09:00', workEnd: '17:00', workDays: '1,2,3,4,5,6', maxOverbookPerDay: 2 });
  }

  const first = ['Aarav', 'Ishita', 'Rohan', 'Priya', 'Kabir', 'Ananya', 'Vikram', 'Sneha', 'Arjun', 'Meera', 'Sourav', 'Riya', 'Debashis', 'Pooja', 'Imran', 'Tanvi'];
  const last = ['Sharma', 'Das', 'Mukherjee', 'Iyer', 'Khan', 'Patel', 'Banerjee', 'Reddy', 'Nair', 'Sen', 'Gupta', 'Mohanty'];
  const year = new Date(now).getFullYear();
  for (let i = 0; i < 40; i++) {
    const pid = id('patient');
    const y = 1950 + ((i * 7) % 70);
    db.patients.push({
      id: pid,
      mrn: `MC${year}-${String(pid).padStart(6, '0')}`,
      firstName: first[i % first.length],
      lastName: last[(i * 5) % last.length],
      dob: `${y}-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 27) + 1).padStart(2, '0')}`,
      sex: i % 2 ? 'F' : 'M',
      phone: `98${String(30000000 + i * 1379).padStart(8, '0')}`,
      email: null,
      smsOptIn: i % 4 !== 0,
      bloodGroup: ['O+', 'B+', 'A+', 'AB+', 'O-'][i % 5],
      createdAt: iso(now - (40 - i) * 36e5 * 20),
    });
  }

  // two weeks of past OPD, today's clinic, and the next three days
  for (let d = -14; d <= 3; d++) {
    const day = addDays(today, d);
    for (const doc of db.doctors) {
      const grid = slotGrid(doc, day);
      if (!grid.length) continue;
      const fill = d < 0 ? 0.45 : d === 0 ? 0.7 : 0.35 - d * 0.06;
      const usedToday = new Set();
      for (const slot of grid) {
        if (rand() > fill) continue;
        let p;
        do p = db.patients[Math.floor(rand() * db.patients.length)];
        while (usedToday.has(p.id));
        usedToday.add(p.id);
        const bookedAt = slot.start - Math.floor(rand() * 20) * 864e5 - 36e5;
        const appt = {
          id: id('appt'), PatientId: p.id, DoctorId: doc.id, start: iso(slot.start), end: iso(slot.end),
          status: 'scheduled', token: null, isOverbook: false, checkedInAt: null, riskModelVersion: MODEL_VERSION,
          noShowRisk: Math.round(predict(features(db, p, slot.start, bookedAt)) * 1000) / 1000,
        };
        db.appointments.push(appt);
        if (slot.end < now) appt.status = rand() < appt.noShowRisk ? 'no_show' : 'completed';
        else if (slot.start < now + 30 * 60000 && d === 0) appt.status = rand() < 0.6 ? 'checked_in' : 'scheduled';
        if (appt.status === 'completed' || appt.status === 'checked_in') appt.checkedInAt = iso(Math.min(now, slot.start - 10 * 60000));
      }
      // one overbook on a high-risk slot later today, so the feature is visible
      if (d === 0) {
        const appts = dayAppointments(db, doc.id, day);
        const target = appts.find((a) => a.status === 'scheduled' && t(a.start) > now + 36e5 && a.noShowRisk >= OVERBOOK_MIN_RISK);
        const p = db.patients.find((x) => !usedToday.has(x.id));
        if (target && p) {
          db.appointments.push({ ...target, id: id('appt'), PatientId: p.id, isOverbook: true, noShowRisk: Math.round(predict(features(db, p, t(target.start), now - 864e5)) * 1000) / 1000 });
        }
      }
      // tokens in order of arrival
      const { from, to } = dayRange(day);
      db.appointments
        .filter((a) => a.DoctorId === doc.id && a.checkedInAt && t(a.start) >= from && t(a.start) < to)
        .sort((a, b) => t(a.start) - t(b.start))
        .forEach((a, i) => (a.token = i + 1));
    }
  }

  for (const [name, type, dailyRate, n, prefix] of [['General Ward A', 'general', 150000, 12, 'GA'], ['Semi-Private B', 'semi_private', 300000, 6, 'SB'], ['ICU', 'icu', 1200000, 4, 'ICU']]) {
    const w = { id: id('ward'), name, type, dailyRate, DepartmentId: 1 };
    db.wards.push(w);
    for (let i = 1; i <= n; i++) db.beds.push({ id: id('bed'), WardId: w.id, label: `${prefix}-${i}`, status: 'available' });
  }
  const admit = [[1, 30, 2, 'Dengue fever'], [3, 31, 1, 'Pneumonia'], [6, 32, 3, 'Fractured femur'], [8, 33, 1, 'Diabetic ketoacidosis'], [13, 34, 2, 'Unstable angina'], [15, 35, 4, 'Post-op observation'], [19, 36, 2, 'Acute MI']];
  for (const [bedId, pid, daysIn, diagnosis] of admit) {
    db.beds[bedId - 1].status = 'occupied';
    db.admissions.push({ id: id('adm'), PatientId: pid, BedId: bedId, DoctorId: 1 + (pid % 4), diagnosis, status: 'admitted', admittedAt: iso(now - daysIn * 864e5), dischargedAt: null });
  }
  db.beds[4].status = 'cleaning';
  db.beds[14].status = 'cleaning';
  db.beds[10].status = 'maintenance';

  const bill = (PatientId, lines, status, paid, prefix = 'OPD') => {
    const priced = lines.map(priceLine);
    const b = { id: id('bill'), PatientId, AdmissionId: null, status: 'draft', paid: 0, createdAt: iso(now - rand() * 864e5 * 3), ...totals(priced) };
    b.number = `${prefix}-${String(b.id).padStart(6, '0')}`;
    db.bills.push(b);
    priced.forEach((p) => db.items.push({ ...p, id: id('item'), BillId: b.id }));
    b.status = status;
    if (paid) {
      const amount = paid === 'all' ? b.total : Math.round(b.total * paid);
      db.payments.push({ id: id('pay'), BillId: b.id, amount, method: ['upi', 'cash', 'card'][b.id % 3], createdAt: iso(now - rand() * 4 * 36e5) });
      b.paid = amount;
    }
  };
  const consult = (fee, who) => ({ category: 'consultation', description: `OPD consultation - ${who}`, unitPrice: fee });
  bill(2, [consult(50000, 'Dr. Nandini Rao'), { category: 'pharmacy', description: 'Paracetamol 650mg x10', qty: 2, unitPrice: 3200 }], 'paid', 'all');
  bill(5, [consult(100000, 'Dr. Sameer Ghosh'), { category: 'lab', description: 'Lipid profile', unitPrice: 65000 }, { category: 'procedure', description: 'ECG', unitPrice: 30000 }], 'partially_paid', 0.5);
  bill(9, [consult(80000, 'Dr. Kavya Menon'), { category: 'consumable', description: 'Crepe bandage', qty: 2, unitPrice: 18000 }], 'issued');
  bill(12, [consult(60000, 'Dr. Rahul Verma'), { category: 'pharmacy', description: 'Amoxicillin syrup', unitPrice: 9500 }], 'paid', 'all');
  bill(17, [consult(50000, 'Dr. Nandini Rao'), { category: 'lab', description: 'CBC', unitPrice: 35000 }], 'draft');
  bill(22, [{ category: 'room', description: 'General Ward A - 3 day(s)', qty: 3, unitPrice: 150000 }, { category: 'pharmacy', description: 'IV fluids', qty: 6, unitPrice: 12000 }], 'issued', null, 'IPD');
  bill(26, [consult(100000, 'Dr. Sameer Ghosh'), { category: 'procedure', description: '2D Echo', unitPrice: 250000 }], 'paid', 'all');
  return db;
}

// ---------- persistence ----------
let db = null;
function load() {
  if (db && db.day === localDay(Date.now())) return db;
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    if (saved && saved.day === localDay(Date.now())) return (db = saved);
  } catch {
    /* storage blocked or corrupt: start fresh */
  }
  db = seed();
  save();
  return db;
}
function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(db));
  } catch {
    /* demo still works in memory */
  }
}
export function resetDemo() {
  db = seed();
  save();
}

// ---------- views ----------
const publicUser = ({ failedLogins, lockedUntil, ...u }) => u;
const patientBrief = (p) => p && { id: p.id, mrn: p.mrn, firstName: p.firstName, lastName: p.lastName, phone: p.phone };
const userOf = (uid) => db.users.find((u) => u.id === uid);
function doctorView(d) {
  const u = userOf(d.UserId);
  return { ...d, User: { id: u.id, name: u.name, email: u.email, active: u.active }, Department: db.departments.find((x) => x.id === d.DepartmentId) };
}
function billView(b) {
  return {
    ...b,
    items: db.items.filter((i) => i.BillId === b.id),
    Payments: db.payments.filter((p) => p.BillId === b.id),
    Patient: patientBrief(db.patients.find((p) => p.id === b.PatientId)),
    gst: splitGst(b.tax),
    balance: b.total - b.paid,
  };
}

function audit(user, action, entity, entityId, meta) {
  db.audit.push({ id: id2('audit'), UserId: user?.id ?? null, action, entity, entityId: String(entityId), ip: 'browser-demo', meta, createdAt: new Date().toISOString() });
}
const id2 = (k) => (db.ids[k] = (db.ids[k] || 0) + 1);

// ---------- routes ----------
function allow(user, ...roles) {
  if (user.role !== 'admin' && !roles.includes(user.role)) throw new DemoError(403, 'Not allowed for your role');
}
const intParam = (v) => Number(v);
const find = (arr, idv, what) => {
  const row = arr.find((x) => x.id === Number(idv));
  if (!row) throw new DemoError(404, `${what} not found`);
  return row;
};

const routes = [
  ['POST', /^\/auth\/login$/, (_, body) => {
    const user = db.users.find((u) => u.email === String(body?.email || '').toLowerCase());
    const bad = new DemoError(401, 'Invalid email or password');
    if (!user || !user.active) throw bad;
    if (user.lockedUntil && t(user.lockedUntil) > Date.now()) throw new DemoError(423, 'Account locked after too many failed attempts, try again later');
    if (body.password !== DEMO_PASSWORD) {
      user.failedLogins += 1;
      if (user.failedLogins >= 5) {
        user.lockedUntil = new Date(Date.now() + 15 * 60000).toISOString();
        user.failedLogins = 0;
      }
      throw bad;
    }
    user.failedLogins = 0;
    user.lockedUntil = null;
    audit(user, 'login', 'User', user.id);
    return { token: `demo.${user.id}`, user: publicUser(user) };
  }, { open: true }],

  ['GET', /^\/auth\/me$/, ({ user }) => publicUser(user)],

  ['GET', /^\/patients$/, ({ user, query }) => {
    allow(user, 'doctor', 'nurse', 'receptionist', 'accountant', 'lab', 'pharmacist');
    const q = (query.get('q') || '').trim().toLowerCase();
    const limit = Math.min(100, Number(query.get('limit')) || 20);
    const page = Math.max(1, Number(query.get('page')) || 1);
    const rows = db.patients
      .filter((p) => !p.deletedAt)
      .filter((p) => !q || [p.firstName, p.lastName, p.mrn, p.phone].some((v) => v.toLowerCase().includes(q)))
      .sort((a, b) => t(b.createdAt) - t(a.createdAt));
    return { data: rows.slice((page - 1) * limit, page * limit), total: rows.length, page, limit };
  }],

  ['POST', /^\/patients$/, ({ user }, body) => {
    allow(user, 'receptionist', 'nurse', 'doctor');
    const errs = [];
    for (const k of ['firstName', 'lastName']) if (!String(body[k] || '').trim()) errs.push({ path: k, message: 'Required' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(body.dob || '')) errs.push({ path: 'dob', message: 'dob must be YYYY-MM-DD' });
    if (!/^\+?[0-9]{10,13}$/.test(body.phone || '')) errs.push({ path: 'phone', message: 'Phone should be 10-13 digits' });
    if (errs.length) throw new DemoError(400, 'Validation failed', errs);
    const p = { ...body, firstName: body.firstName.trim(), lastName: body.lastName.trim() };
    const dupe = db.patients.find((x) => !x.deletedAt && x.firstName === p.firstName && x.lastName === p.lastName && x.dob === p.dob && x.phone === p.phone);
    if (dupe) throw new DemoError(409, 'Patient looks already registered', { mrn: dupe.mrn, id: dupe.id });
    p.id = id2('patient');
    p.mrn = `MC${new Date().getFullYear()}-${String(p.id).padStart(6, '0')}`;
    p.createdAt = new Date().toISOString();
    db.patients.push(p);
    audit(user, 'create', 'Patient', p.id);
    return p;
  }],

  ['GET', /^\/patients\/(\d+)$/, ({ user, params }) => {
    allow(user, 'doctor', 'nurse', 'receptionist', 'accountant', 'lab', 'pharmacist');
    const p = find(db.patients, params[0], 'Patient');
    audit(user, 'read', 'Patient', p.id);
    return p;
  }],

  ['GET', /^\/doctors$/, () => db.doctors.map(doctorView).filter((d) => d.User.active)],

  ['GET', /^\/doctors\/(\d+)\/slots$/, ({ params, query }) => {
    const day = query.get('date');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) throw new DemoError(400, 'Validation failed');
    const doc = find(db.doctors, params[0], 'Doctor');
    const appts = dayAppointments(db, doc.id, day);
    const slots = slotGrid(doc, day).map((slot) => {
      let state = 'free';
      if (appts.some((a) => overlaps(a, slot))) state = checkBooking(doc, appts, slot).ok ? 'overbookable' : 'booked';
      return { start: new Date(slot.start).toISOString(), end: new Date(slot.end).toISOString(), state };
    });
    return { date: day, slots };
  }],

  ['GET', /^\/appointments$/, ({ user, query }) => {
    allow(user, 'receptionist', 'nurse', 'doctor');
    let rows = db.appointments;
    if (query.get('doctor')) rows = rows.filter((a) => a.DoctorId === intParam(query.get('doctor')));
    if (query.get('patient')) rows = rows.filter((a) => a.PatientId === intParam(query.get('patient')));
    if (query.get('status')) rows = rows.filter((a) => a.status === query.get('status'));
    if (query.get('date')) {
      const { from, to } = dayRange(query.get('date'));
      rows = rows.filter((a) => t(a.start) >= from && t(a.start) < to);
    }
    if (user.role === 'doctor') {
      const me = db.doctors.find((d) => d.UserId === user.id);
      rows = rows.filter((a) => a.DoctorId === (me ? me.id : -1));
    }
    return rows
      .slice()
      .sort((a, b) => t(a.start) - t(b.start))
      .slice(0, 500)
      .map((a) => {
        const d = db.doctors.find((x) => x.id === a.DoctorId);
        return { ...a, Patient: patientBrief(db.patients.find((p) => p.id === a.PatientId)), Doctor: { id: d.id, specialization: d.specialization, User: { name: userOf(d.UserId).name } } };
      });
  }],

  ['POST', /^\/appointments$/, ({ user }, body) => {
    allow(user, 'receptionist', 'nurse', 'doctor');
    const start = t(body.start);
    if (Number.isNaN(start)) throw new DemoError(400, 'Validation failed');
    if (start < Date.now()) throw new DemoError(400, "Can't book in the past");
    const patient = find(db.patients, body.PatientId, 'Patient');
    const doc = find(db.doctors, body.DoctorId, 'Doctor');
    const day = localDay(start);
    const slot = slotGrid(doc, day).find((s) => s.start === start);
    if (!slot) throw new DemoError(400, 'Doctor is not available at that time');
    const appts = dayAppointments(db, doc.id, day);
    if (appts.some((a) => a.PatientId === patient.id)) throw new DemoError(409, 'Patient already has an appointment with this doctor that day');
    const verdict = checkBooking(doc, appts, slot);
    if (!verdict.ok) throw new DemoError(409, verdict.reason);
    const risk = predict(features(db, patient, start, Date.now()));
    const appt = {
      id: id2('appt'), PatientId: patient.id, DoctorId: doc.id, start: new Date(start).toISOString(), end: new Date(slot.end).toISOString(),
      status: 'scheduled', token: null, isOverbook: verdict.overbook, checkedInAt: null, reason: body.reason || null,
      noShowRisk: Math.round(risk * 1000) / 1000, riskModelVersion: MODEL_VERSION,
    };
    db.appointments.push(appt);
    audit(user, 'create', 'Appointment', appt.id, { overbook: appt.isOverbook });
    return appt;
  }],

  ['PATCH', /^\/appointments\/(\d+)\/status$/, ({ user, params }, body) => {
    allow(user, 'receptionist', 'nurse', 'doctor');
    const TRANSITIONS = { scheduled: ['checked_in', 'cancelled', 'no_show'], checked_in: ['completed', 'cancelled'], completed: [], cancelled: [], no_show: [] };
    const appt = find(db.appointments, params[0], 'Appointment');
    const status = body?.status;
    if (!(status in TRANSITIONS)) throw new DemoError(400, 'Validation failed');
    if (!TRANSITIONS[appt.status].includes(status)) throw new DemoError(409, `Can't go from ${appt.status} to ${status}`);
    if (status === 'no_show' && t(appt.start) > Date.now()) throw new DemoError(409, "Can't mark no-show before the appointment time");
    if (status === 'checked_in') {
      const { from, to } = dayRange(localDay(appt.start));
      appt.token = db.appointments.filter((a) => a.DoctorId === appt.DoctorId && a.checkedInAt && t(a.start) >= from && t(a.start) < to).length + 1;
      appt.checkedInAt = new Date().toISOString();
    }
    appt.status = status;
    audit(user, 'status', 'Appointment', appt.id, { status });
    return appt;
  }],

  ['GET', /^\/wards$/, () =>
    db.wards
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((w) => {
        const beds = db.beds.filter((b) => b.WardId === w.id).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
        const count = (s) => beds.filter((b) => b.status === s).length;
        return { ...w, Beds: beds, summary: { total: beds.length, available: count('available'), occupied: count('occupied'), cleaning: count('cleaning'), maintenance: count('maintenance') } };
      })],

  ['PATCH', /^\/wards\/beds\/(\d+)$/, ({ user, params }, body) => {
    allow(user, 'nurse');
    if (!['available', 'cleaning', 'maintenance'].includes(body?.status)) throw new DemoError(400, 'Validation failed');
    const bed = find(db.beds, params[0], 'Bed');
    if (bed.status === 'occupied') throw new DemoError(409, 'Discharge or transfer the patient first');
    bed.status = body.status;
    return bed;
  }],

  ['GET', /^\/bills$/, ({ user, query }) => {
    allow(user, 'accountant', 'receptionist');
    const s = query.get('status');
    return db.bills
      .filter((b) => !s || b.status === s)
      .sort((a, b) => t(b.createdAt) - t(a.createdAt))
      .map((b) => ({ ...b, Patient: patientBrief(db.patients.find((p) => p.id === b.PatientId)) }));
  }],

  ['GET', /^\/bills\/(\d+)$/, ({ user, params }) => {
    allow(user, 'accountant', 'receptionist');
    return billView(find(db.bills, params[0], 'Bill'));
  }],

  ['POST', /^\/bills\/(\d+)\/issue$/, ({ user, params }) => {
    allow(user, 'accountant');
    const b = find(db.bills, params[0], 'Bill');
    if (b.status !== 'draft') throw new DemoError(409, `Bill is already ${b.status}`);
    b.status = 'issued';
    audit(user, 'issue', 'Bill', b.id);
    return billView(b);
  }],

  ['POST', /^\/bills\/(\d+)\/payments$/, ({ user, params }, body) => {
    allow(user, 'accountant', 'receptionist');
    const b = find(db.bills, params[0], 'Bill');
    const amount = Number(body?.amount);
    if (!Number.isInteger(amount) || amount <= 0) throw new DemoError(400, 'Validation failed');
    if (b.status === 'void') throw new DemoError(409, 'Bill is void');
    if (b.status === 'draft') throw new DemoError(409, 'Issue the bill before taking payment');
    if (b.paid + amount > b.total) throw new DemoError(400, 'Payment exceeds balance', { balance: b.total - b.paid });
    db.payments.push({ id: id2('pay'), BillId: b.id, amount, method: body.method, reference: body.reference || null, createdAt: new Date().toISOString() });
    b.paid += amount;
    b.status = b.paid >= b.total ? 'paid' : 'partially_paid';
    audit(user, 'payment', 'Bill', b.id, { amount, method: body.method });
    return billView(b);
  }],

  ['GET', /^\/analytics\/dashboard$/, ({ user }) => {
    allow(user, 'doctor', 'nurse', 'receptionist', 'accountant');
    const today = localDay(Date.now());
    const { from, to } = dayRange(today);
    const appointments = {};
    for (const a of db.appointments) if (t(a.start) >= from && t(a.start) < to) appointments[a.status] = (appointments[a.status] || 0) + 1;
    const beds = {};
    for (const b of db.beds) beds[b.status] = (beds[b.status] || 0) + 1;
    const open = db.bills.filter((b) => ['issued', 'partially_paid'].includes(b.status));
    return {
      date: today,
      patients: db.patients.filter((p) => !p.deletedAt).length,
      appointments,
      beds: { ...beds, total: db.beds.length, occupancy: (beds.occupied || 0) / db.beds.length },
      revenueToday: db.payments.filter((p) => t(p.createdAt) >= from && t(p.createdAt) < to).reduce((s, p) => s + p.amount, 0),
      outstanding: open.reduce((s, b) => s + b.total - b.paid, 0),
    };
  }],

  ['GET', /^\/analytics\/audit$/, ({ user }) => {
    allow(user);
    return db.audit.slice(-100).reverse().map((a) => ({ ...a, User: a.UserId && publicUser(userOf(a.UserId)) }));
  }],
];

export async function handle(method, path, body, token) {
  await new Promise((r) => setTimeout(r, 60)); // feels like a network round trip
  load();
  const url = new URL(path, 'http://demo');
  const route = routes.find(([m, re]) => m === method && re.test(url.pathname));
  if (!route) throw new DemoError(404, 'Not found');
  const [, re, fn, opts] = route;
  let user = null;
  if (!opts?.open) {
    const uid = Number(String(token || '').replace(/^demo\./, ''));
    user = db.users.find((u) => u.id === uid && u.active);
    if (!user) throw new DemoError(401, 'Not signed in');
  }
  try {
    return structuredClone(fn({ user, params: url.pathname.match(re).slice(1), query: url.searchParams }, body || {}));
  } finally {
    save();
  }
}
