process.env.NODE_ENV = 'test';
process.env.ML_DISABLED = '1';

const bcrypt = require('bcryptjs');
const request = require('supertest');
const app = require('../src/app');
const m = require('../src/models');

const PASSWORD = 'Testing@1234';

async function resetDb() {
  await m.sequelize.sync({ force: true });
  const hash = await bcrypt.hash(PASSWORD, 4); // low cost, tests only
  const users = {};
  for (const role of ['admin', 'receptionist', 'nurse', 'doctor', 'accountant']) {
    users[role] = await m.User.create({ name: role, email: `${role}@test.local`, role, passwordHash: hash });
  }
  const dept = await m.Department.create({ name: 'General Medicine', code: 'GM' });
  const doctor = await m.Doctor.create({
    UserId: users.doctor.id,
    DepartmentId: dept.id,
    specialization: 'Medicine',
    workDays: '0,1,2,3,4,5,6', // every day so tests don't depend on today's weekday
    workStart: '09:00',
    workEnd: '12:00',
    maxOverbookPerDay: 1,
  });
  return { users, dept, doctor };
}

async function login(role) {
  const res = await request(app).post('/api/v1/auth/login').send({ email: `${role}@test.local`, password: PASSWORD });
  if (res.status !== 200) throw new Error(`login failed for ${role}: ${res.status}`);
  return res.body.token;
}

function api(token) {
  const wrap = (method) => (url) => request(app)[method](`/api/v1${url}`).set('Authorization', `Bearer ${token}`);
  return { get: wrap('get'), post: wrap('post'), put: wrap('put'), patch: wrap('patch'), delete: wrap('delete') };
}

// a date a few days ahead, as YYYY-MM-DD in IST
function futureDay(days = 3) {
  const d = new Date(Date.now() + days * 864e5 + 330 * 60000);
  return d.toISOString().slice(0, 10);
}

const samplePatient = {
  firstName: 'Riya',
  lastName: 'Sen',
  dob: '1990-04-12',
  sex: 'F',
  phone: '9830012345',
};

module.exports = { app, m, resetDb, login, api, futureDay, samplePatient, PASSWORD };
