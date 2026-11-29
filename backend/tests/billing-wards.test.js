const { m, resetDb, login, api, samplePatient } = require('./helpers');
const billing = require('../src/services/billing');

describe('billing maths', () => {
  test('GST per line, rounded per line', () => {
    const line = billing.priceLine({ category: 'pharmacy', qty: 3, unitPrice: 3333 });
    expect(line.lineTotal).toBe(9999);
    expect(line.lineTax).toBe(1200); // 12% of 99.99 = 11.9988 -> 12.00
  });

  test('CGST/SGST split keeps the odd paisa', () => {
    expect(billing.splitGst(1201)).toEqual({ cgst: 601, sgst: 600 });
  });

  test('discount cannot exceed subtotal', () => {
    expect(() => billing.totals([{ lineTotal: 100, lineTax: 0 }], 200)).toThrow();
  });

  test('room days: part of a day counts, minimum one', () => {
    const t0 = new Date('2026-01-01T10:00:00Z');
    expect(billing.roomDays(t0, new Date('2026-01-01T12:00:00Z'))).toBe(1);
    expect(billing.roomDays(t0, new Date('2026-01-03T11:00:00Z'))).toBe(3);
  });
});

describe('bills and admissions api', () => {
  let ctx;
  let patientId;
  beforeEach(async () => {
    ctx = await resetDb();
    const recept = api(await login('receptionist'));
    patientId = (await recept.post('/patients').send(samplePatient)).body.id;
  });
  afterAll(() => m.sequelize.close());

  test('bill lifecycle: draft -> issued -> partial -> paid, no overpayment', async () => {
    const acc = api(await login('accountant'));
    const created = await acc.post('/bills').send({
      PatientId: patientId,
      items: [
        { category: 'consultation', description: 'OPD consult', unitPrice: 50000 },
        { category: 'pharmacy', description: 'Paracetamol 650 x10', qty: 1, unitPrice: 3000 },
      ],
    });
    expect(created.status).toBe(201);
    expect(created.body.total).toBe(50000 + 3000 + 360);
    const id = created.body.id;

    expect((await acc.post(`/bills/${id}/payments`).send({ amount: 100, method: 'cash' })).status).toBe(409); // draft
    await acc.post(`/bills/${id}/issue`);

    const part = await acc.post(`/bills/${id}/payments`).send({ amount: 20000, method: 'upi' });
    expect(part.body.status).toBe('partially_paid');
    const over = await acc.post(`/bills/${id}/payments`).send({ amount: 999999, method: 'card' });
    expect(over.status).toBe(400);
    const rest = await acc.post(`/bills/${id}/payments`).send({ amount: part.body.balance, method: 'card' });
    expect(rest.body.status).toBe('paid');
    expect(rest.body.balance).toBe(0);
  });

  test('admit -> discharge frees bed and drafts a room bill', async () => {
    const admin = api(await login('admin'));
    const ward = await admin.post('/wards').send({ name: 'General', type: 'general', dailyRate: 150000, beds: 2 });
    const beds = await m.Bed.findAll({ where: { WardId: ward.body.id } });

    const nurse = api(await login('nurse'));
    const adm = await nurse.post('/wards/admissions').send({ PatientId: patientId, BedId: beds[0].id, DoctorId: ctx.doctor.id });
    expect(adm.status).toBe(201);
    expect((await m.Bed.findByPk(beds[0].id)).status).toBe('occupied');

    // occupied bed can't be given to someone else, and patient can't be admitted twice
    expect((await nurse.post('/wards/admissions').send({ PatientId: patientId, BedId: beds[1].id, DoctorId: ctx.doctor.id })).status).toBe(409);

    const doc = api(await login('doctor'));
    const out = await doc.post(`/wards/admissions/${adm.body.id}/discharge`);
    expect(out.status).toBe(200);
    expect(out.body.bill.total).toBe(150000);
    expect((await m.Bed.findByPk(beds[0].id)).status).toBe('cleaning');
  });

  test('nurse cannot set a bed to occupied by hand', async () => {
    const admin = api(await login('admin'));
    const ward = await admin.post('/wards').send({ name: 'ICU', type: 'icu', dailyRate: 1000000, beds: 1 });
    const bed = await m.Bed.findOne({ where: { WardId: ward.body.id } });
    const nurse = api(await login('nurse'));
    expect((await nurse.patch(`/wards/beds/${bed.id}`).send({ status: 'occupied' })).status).toBe(400);
  });

  test('dashboard counts beds', async () => {
    const admin = api(await login('admin'));
    await admin.post('/wards').send({ name: 'General', type: 'general', dailyRate: 150000, beds: 4 });
    const res = await api(await login('nurse')).get('/analytics/dashboard');
    expect(res.status).toBe(200);
    expect(res.body.beds.total).toBe(4);
    expect(res.body.beds.occupancy).toBe(0);
  });
});
