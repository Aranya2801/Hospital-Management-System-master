const { m, resetDb, login, api, samplePatient } = require('./helpers');

let recept;
beforeEach(async () => {
  await resetDb();
  recept = api(await login('receptionist'));
});
afterAll(() => m.sequelize.close());

test('register patient generates an MRN and writes an audit row', async () => {
  const res = await recept.post('/patients').send(samplePatient);
  expect(res.status).toBe(201);
  const p = await m.Patient.findByPk(res.body.id);
  expect(p.mrn).toMatch(/^MC\d{4}-0000\d\d$/);
  const logs = await m.AuditLog.findAll({ where: { entity: 'Patient', entityId: String(p.id) } });
  expect(logs.map((l) => l.action)).toContain('create');
});

test('duplicate registration is caught', async () => {
  await recept.post('/patients').send(samplePatient);
  const res = await recept.post('/patients').send(samplePatient);
  expect(res.status).toBe(409);
  expect(res.body.details.mrn).toBeTruthy();
});

test('validation errors are reported per field', async () => {
  const res = await recept.post('/patients').send({ ...samplePatient, phone: '12', dob: '12/04/1990' });
  expect(res.status).toBe(400);
  const paths = res.body.details.map((d) => d.path);
  expect(paths).toEqual(expect.arrayContaining(['phone', 'dob']));
});

test('search by name, phone or MRN', async () => {
  await recept.post('/patients').send(samplePatient);
  await recept.post('/patients').send({ ...samplePatient, firstName: 'Arjun', lastName: 'Nair', phone: '9000000001' });
  const byName = await recept.get('/patients?q=Nair');
  expect(byName.body.total).toBe(1);
  const byPhone = await recept.get('/patients?q=98300');
  expect(byPhone.body.data[0].firstName).toBe('Riya');
});

test('delete is soft and admin-only', async () => {
  const { body } = await recept.post('/patients').send(samplePatient);
  expect((await recept.delete(`/patients/${body.id}`)).status).toBe(403);
  const admin = api(await login('admin'));
  expect((await admin.delete(`/patients/${body.id}`)).status).toBe(204);
  const raw = await m.Patient.findByPk(body.id, { paranoid: false });
  expect(raw.deletedAt).not.toBeNull();
});

test('accountant can view but not edit', async () => {
  const { body } = await recept.post('/patients').send(samplePatient);
  const acc = api(await login('accountant'));
  expect((await acc.get(`/patients/${body.id}`)).status).toBe(200);
  expect((await acc.put(`/patients/${body.id}`).send({ phone: '9999999999' })).status).toBe(403);
});
