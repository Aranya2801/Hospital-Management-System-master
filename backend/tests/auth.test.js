const request = require('supertest');
const { app, m, resetDb, login, api, PASSWORD } = require('./helpers');

beforeEach(resetDb);
afterAll(() => m.sequelize.close());

test('login returns a token and never the password hash', async () => {
  const res = await request(app).post('/api/v1/auth/login').send({ email: 'admin@test.local', password: PASSWORD });
  expect(res.status).toBe(200);
  expect(res.body.token).toBeTruthy();
  expect(res.body.user.passwordHash).toBeUndefined();
});

test('wrong password and unknown user give the same error', async () => {
  const a = await request(app).post('/api/v1/auth/login').send({ email: 'admin@test.local', password: 'nope' });
  const b = await request(app).post('/api/v1/auth/login').send({ email: 'ghost@test.local', password: 'nope' });
  expect(a.status).toBe(401);
  expect(b.status).toBe(401);
  expect(a.body.error).toBe(b.body.error);
});

test('account locks after 5 failed attempts', async () => {
  for (let i = 0; i < 5; i++) {
    await request(app).post('/api/v1/auth/login').send({ email: 'nurse@test.local', password: 'bad' });
  }
  const res = await request(app).post('/api/v1/auth/login').send({ email: 'nurse@test.local', password: PASSWORD });
  expect(res.status).toBe(423);
});

test('protected routes need a token', async () => {
  const res = await request(app).get('/api/v1/patients');
  expect(res.status).toBe(401);
});

test('only admin can create staff, and weak passwords are rejected', async () => {
  const recept = api(await login('receptionist'));
  const admin = api(await login('admin'));
  const user = { name: 'New Nurse', email: 'n2@test.local', role: 'nurse', password: 'Strong@Pass1' };

  expect((await recept.post('/auth/users').send(user)).status).toBe(403);
  expect((await admin.post('/auth/users').send({ ...user, password: 'short' })).status).toBe(400);
  expect((await admin.post('/auth/users').send(user)).status).toBe(201);
});

test('disabled user is rejected even with a valid token', async () => {
  const token = await login('nurse');
  await m.User.update({ active: false }, { where: { email: 'nurse@test.local' } });
  const res = await api(token).get('/patients');
  expect(res.status).toBe(401);
});
