const { m, resetDb, login, api, futureDay, samplePatient } = require('./helpers');
const sched = require('../src/services/scheduling');

let ctx;
let recept;
let patientIds;

beforeEach(async () => {
  ctx = await resetDb();
  recept = api(await login('receptionist'));
  patientIds = [];
  for (let i = 0; i < 4; i++) {
    const r = await recept.post('/patients').send({ ...samplePatient, firstName: `P${i}`, phone: `98300${10000 + i}` });
    patientIds.push(r.body.id);
  }
});
afterAll(() => m.sequelize.close());

const at = (day, hhmm) => sched.toDate(day, hhmm).toISOString();

test('slot grid respects working hours', async () => {
  const day = futureDay();
  const res = await recept.get(`/doctors/${ctx.doctor.id}/slots?date=${day}`);
  expect(res.status).toBe(200);
  expect(res.body.slots).toHaveLength(12); // 09:00-12:00 in 15 min slots
  expect(res.body.slots.every((s) => s.state === 'free')).toBe(true);
});

test('books a free slot, refuses off-hours and past times', async () => {
  const day = futureDay();
  const ok = await recept.post('/appointments').send({ PatientId: patientIds[0], DoctorId: ctx.doctor.id, start: at(day, '09:15') });
  expect(ok.status).toBe(201);
  expect(ok.body.isOverbook).toBe(false);

  const late = await recept.post('/appointments').send({ PatientId: patientIds[1], DoctorId: ctx.doctor.id, start: at(day, '18:00') });
  expect(late.status).toBe(400);

  const odd = await recept.post('/appointments').send({ PatientId: patientIds[1], DoctorId: ctx.doctor.id, start: at(day, '09:07') });
  expect(odd.status).toBe(400);

  const past = await recept.post('/appointments').send({ PatientId: patientIds[1], DoctorId: ctx.doctor.id, start: '2020-01-01T09:00:00+05:30' });
  expect(past.status).toBe(400);
});

test('double booking is refused when there is no risk score', async () => {
  const day = futureDay();
  const body = { DoctorId: ctx.doctor.id, start: at(day, '10:00') };
  await recept.post('/appointments').send({ ...body, PatientId: patientIds[0] });
  const res = await recept.post('/appointments').send({ ...body, PatientId: patientIds[1] });
  expect(res.status).toBe(409);
});

test('risk-aware overbooking: allowed only on a high-risk slot, and capped per day', async () => {
  const day = futureDay();
  const mk = (pid, hhmm, risk) =>
    m.Appointment.create({
      PatientId: pid,
      DoctorId: ctx.doctor.id,
      start: sched.toDate(day, hhmm),
      end: new Date(sched.toDate(day, hhmm).getTime() + 15 * 60000),
      noShowRisk: risk,
    });
  await mk(patientIds[0], '09:00', 0.05); // reliable patient
  await mk(patientIds[1], '09:30', 0.6); // likely no-show

  const low = await recept.post('/appointments').send({ PatientId: patientIds[2], DoctorId: ctx.doctor.id, start: at(day, '09:00') });
  expect(low.status).toBe(409);

  const high = await recept.post('/appointments').send({ PatientId: patientIds[2], DoctorId: ctx.doctor.id, start: at(day, '09:30') });
  expect(high.status).toBe(201);
  expect(high.body.isOverbook).toBe(true);

  // maxOverbookPerDay is 1 for this doctor
  await mk(patientIds[3], '10:00', 0.7);
  const capped = await recept.post('/appointments').send({ PatientId: patientIds[0], DoctorId: ctx.doctor.id, start: at(day, '10:00') });
  expect(capped.status).toBe(409);
});

test('slots endpoint shows overbookable slots', async () => {
  const day = futureDay();
  await m.Appointment.create({
    PatientId: patientIds[0],
    DoctorId: ctx.doctor.id,
    start: sched.toDate(day, '11:00'),
    end: sched.toDate(day, '11:15'),
    noShowRisk: 0.5,
  });
  const res = await recept.get(`/doctors/${ctx.doctor.id}/slots?date=${day}`);
  const slot = res.body.slots.find((s) => s.start === at(day, '11:00'));
  expect(slot.state).toBe('overbookable');
});

test('status workflow and OPD tokens', async () => {
  const day = futureDay();
  const a = await recept.post('/appointments').send({ PatientId: patientIds[0], DoctorId: ctx.doctor.id, start: at(day, '09:00') });
  const b = await recept.post('/appointments').send({ PatientId: patientIds[1], DoctorId: ctx.doctor.id, start: at(day, '09:15') });

  // b arrives first
  const cb = await recept.patch(`/appointments/${b.body.id}/status`).send({ status: 'checked_in' });
  const ca = await recept.patch(`/appointments/${a.body.id}/status`).send({ status: 'checked_in' });
  expect(cb.body.token).toBe(1);
  expect(ca.body.token).toBe(2);

  expect((await recept.patch(`/appointments/${a.body.id}/status`).send({ status: 'completed' })).status).toBe(200);
  // can't go back
  expect((await recept.patch(`/appointments/${a.body.id}/status`).send({ status: 'scheduled' })).status).toBe(409);
});

test('no-show cannot be marked before the appointment', async () => {
  const day = futureDay();
  const a = await recept.post('/appointments').send({ PatientId: patientIds[0], DoctorId: ctx.doctor.id, start: at(day, '09:00') });
  const res = await recept.patch(`/appointments/${a.body.id}/status`).send({ status: 'no_show' });
  expect(res.status).toBe(409);
});

test('same patient cannot be booked twice with the same doctor on one day', async () => {
  const day = futureDay();
  await recept.post('/appointments').send({ PatientId: patientIds[0], DoctorId: ctx.doctor.id, start: at(day, '09:00') });
  const res = await recept.post('/appointments').send({ PatientId: patientIds[0], DoctorId: ctx.doctor.id, start: at(day, '11:00') });
  expect(res.status).toBe(409);
});
