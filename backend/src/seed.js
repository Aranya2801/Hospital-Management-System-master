/* Dev seed. Run with `npm run db:seed`. Wipes the database! */
const bcrypt = require('bcryptjs');
const config = require('./config');
const m = require('./models');

if (config.env === 'production' && process.env.FORCE_SEED !== '1') {
  console.error('Refusing to seed a production database (set FORCE_SEED=1 if you really mean it)');
  process.exit(1);
}

// every dev account gets the same password so it's easy to try roles
const DEV_PASSWORD = process.env.SEED_PASSWORD || 'Medcore@2026';

const firstNames = ['Aarav', 'Ishita', 'Rohan', 'Priya', 'Kabir', 'Ananya', 'Vikram', 'Sneha', 'Arjun', 'Meera', 'Sourav', 'Riya', 'Debashis', 'Pooja', 'Imran', 'Tanvi'];
const lastNames = ['Sharma', 'Das', 'Mukherjee', 'Iyer', 'Khan', 'Patel', 'Banerjee', 'Reddy', 'Nair', 'Sen', 'Gupta', 'Mohanty'];

function pick(arr, i) {
  return arr[i % arr.length];
}

async function main() {
  await m.sequelize.sync({ force: true });
  const hash = await bcrypt.hash(DEV_PASSWORD, 10);

  const staff = [
    ['Admin', 'admin@medcore.local', 'admin'],
    ['Front Desk', 'reception@medcore.local', 'receptionist'],
    ['Nurse Station', 'nurse@medcore.local', 'nurse'],
    ['Accounts', 'accounts@medcore.local', 'accountant'],
    ['Pharmacy', 'pharmacy@medcore.local', 'pharmacist'],
    ['Lab', 'lab@medcore.local', 'lab'],
  ];
  for (const [name, email, role] of staff) await m.User.create({ name, email, role, passwordHash: hash });

  const depts = await m.Department.bulkCreate([
    { name: 'General Medicine', code: 'GM' },
    { name: 'Cardiology', code: 'CARD' },
    { name: 'Orthopaedics', code: 'ORTHO' },
    { name: 'Paediatrics', code: 'PAED' },
  ]);

  const docs = [
    ['Dr. Nandini Rao', 'nandini@medcore.local', 'Internal Medicine', 0, 50000],
    ['Dr. Sameer Ghosh', 'sameer@medcore.local', 'Cardiology', 1, 100000],
    ['Dr. Kavya Menon', 'kavya@medcore.local', 'Orthopaedics', 2, 80000],
    ['Dr. Rahul Verma', 'rahul@medcore.local', 'Paediatrics', 3, 60000],
  ];
  const doctors = [];
  for (const [name, email, spec, d, fee] of docs) {
    const u = await m.User.create({ name, email, role: 'doctor', passwordHash: hash });
    doctors.push(
      await m.Doctor.create({ UserId: u.id, DepartmentId: depts[d].id, specialization: spec, consultationFee: fee, workDays: '1,2,3,4,5,6' })
    );
  }

  const wards = [
    ['General Ward A', 'general', 150000, 12, 'GA'],
    ['Semi-Private B', 'semi_private', 300000, 6, 'SB'],
    ['ICU', 'icu', 1200000, 4, 'ICU'],
  ];
  for (const [name, type, dailyRate, n, prefix] of wards) {
    const w = await m.Ward.create({ name, type, dailyRate, DepartmentId: depts[0].id });
    await m.Bed.bulkCreate(Array.from({ length: n }, (_, i) => ({ WardId: w.id, label: `${prefix}-${i + 1}` })));
  }

  const patients = [];
  for (let i = 0; i < 40; i++) {
    const year = 1950 + ((i * 7) % 70);
    patients.push(
      await m.Patient.create({
        firstName: pick(firstNames, i),
        lastName: pick(lastNames, i * 5), // 5 is coprime with 12 so every surname gets used
        dob: `${year}-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 27) + 1).padStart(2, '0')}`,
        sex: i % 2 ? 'F' : 'M',
        phone: `98${String(30000000 + i * 1379).padStart(8, '0')}`,
        smsOptIn: i % 4 !== 0,
        bloodGroup: pick(['O+', 'B+', 'A+', 'AB+', 'O-'], i),
      })
    );
  }

  console.log(`Seeded ${patients.length} patients, ${doctors.length} doctors.`);
  console.log(`All dev accounts use password: ${DEV_PASSWORD}`);
  console.log('e.g. admin@medcore.local / reception@medcore.local / nandini@medcore.local');
  await m.sequelize.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
