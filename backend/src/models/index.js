const { DataTypes } = require('sequelize');
const sequelize = require('../db');

const ROLES = ['admin', 'doctor', 'nurse', 'receptionist', 'pharmacist', 'lab', 'accountant'];

const User = sequelize.define('User', {
  name: { type: DataTypes.STRING, allowNull: false },
  email: { type: DataTypes.STRING, allowNull: false, unique: true, validate: { isEmail: true } },
  passwordHash: { type: DataTypes.STRING, allowNull: false },
  role: { type: DataTypes.ENUM(...ROLES), allowNull: false },
  active: { type: DataTypes.BOOLEAN, defaultValue: true },
  failedLogins: { type: DataTypes.INTEGER, defaultValue: 0 },
  lockedUntil: { type: DataTypes.DATE, allowNull: true },
});

// never leak the hash, even by accident through res.json(user)
User.prototype.toJSON = function toJSON() {
  const { passwordHash, failedLogins, lockedUntil, ...rest } = this.get();
  return rest;
};

const Department = sequelize.define('Department', {
  name: { type: DataTypes.STRING, allowNull: false, unique: true },
  code: { type: DataTypes.STRING(10), allowNull: false, unique: true },
});

const Doctor = sequelize.define('Doctor', {
  specialization: { type: DataTypes.STRING, allowNull: false },
  registrationNo: { type: DataTypes.STRING, allowNull: true }, // state medical council reg. number
  consultationFee: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 50000 }, // paise
  workStart: { type: DataTypes.STRING(5), defaultValue: '09:00' },
  workEnd: { type: DataTypes.STRING(5), defaultValue: '17:00' },
  workDays: { type: DataTypes.STRING, defaultValue: '1,2,3,4,5' }, // 0 = Sunday
  // how many extra bookings per day we allow on top of the normal slots
  maxOverbookPerDay: { type: DataTypes.INTEGER, defaultValue: 2 },
});

const Patient = sequelize.define(
  'Patient',
  {
    mrn: { type: DataTypes.STRING, unique: true }, // medical record number
    firstName: { type: DataTypes.STRING, allowNull: false },
    lastName: { type: DataTypes.STRING, allowNull: false },
    dob: { type: DataTypes.DATEONLY, allowNull: false },
    sex: { type: DataTypes.ENUM('F', 'M', 'O'), allowNull: false },
    phone: { type: DataTypes.STRING(15), allowNull: false },
    email: { type: DataTypes.STRING, allowNull: true, validate: { isEmail: true } },
    address: { type: DataTypes.TEXT, allowNull: true },
    bloodGroup: { type: DataTypes.STRING(3), allowNull: true },
    smsOptIn: { type: DataTypes.BOOLEAN, defaultValue: true },
    emergencyContact: { type: DataTypes.STRING, allowNull: true },
  },
  { paranoid: true } // soft delete; medical records shouldn't just disappear
);

Patient.addHook('afterCreate', async (p, opts) => {
  if (!p.mrn) {
    const year = new Date().getFullYear();
    p.mrn = `MC${year}-${String(p.id).padStart(6, '0')}`;
    await p.save({ transaction: opts.transaction, hooks: false });
  }
});

const APPT_STATUS = ['scheduled', 'checked_in', 'completed', 'cancelled', 'no_show'];

const Appointment = sequelize.define(
  'Appointment',
  {
    start: { type: DataTypes.DATE, allowNull: false },
    end: { type: DataTypes.DATE, allowNull: false },
    status: { type: DataTypes.ENUM(...APPT_STATUS), defaultValue: 'scheduled' },
    reason: { type: DataTypes.STRING, allowNull: true },
    token: { type: DataTypes.INTEGER, allowNull: true },
    isOverbook: { type: DataTypes.BOOLEAN, defaultValue: false },
    noShowRisk: { type: DataTypes.FLOAT, allowNull: true },
    riskModelVersion: { type: DataTypes.STRING, allowNull: true },
    checkedInAt: { type: DataTypes.DATE, allowNull: true },
  },
  {
    indexes: [{ fields: ['DoctorId', 'start'] }, { fields: ['PatientId'] }],
  }
);

const Ward = sequelize.define('Ward', {
  name: { type: DataTypes.STRING, allowNull: false },
  type: { type: DataTypes.ENUM('general', 'semi_private', 'private', 'icu', 'emergency'), allowNull: false },
  dailyRate: { type: DataTypes.INTEGER, allowNull: false }, // paise
});

const Bed = sequelize.define('Bed', {
  label: { type: DataTypes.STRING, allowNull: false },
  status: {
    type: DataTypes.ENUM('available', 'occupied', 'cleaning', 'maintenance'),
    defaultValue: 'available',
  },
});

const Admission = sequelize.define('Admission', {
  admittedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  dischargedAt: { type: DataTypes.DATE, allowNull: true },
  diagnosis: { type: DataTypes.STRING, allowNull: true },
  status: { type: DataTypes.ENUM('admitted', 'discharged'), defaultValue: 'admitted' },
});

const Bill = sequelize.define('Bill', {
  number: { type: DataTypes.STRING, unique: true },
  status: {
    type: DataTypes.ENUM('draft', 'issued', 'partially_paid', 'paid', 'void'),
    defaultValue: 'draft',
  },
  // all money is stored as integer paise. floats + money = sadness
  subtotal: { type: DataTypes.INTEGER, defaultValue: 0 },
  tax: { type: DataTypes.INTEGER, defaultValue: 0 },
  discount: { type: DataTypes.INTEGER, defaultValue: 0 },
  total: { type: DataTypes.INTEGER, defaultValue: 0 },
  paid: { type: DataTypes.INTEGER, defaultValue: 0 },
});

const BillItem = sequelize.define('BillItem', {
  category: {
    type: DataTypes.ENUM('consultation', 'procedure', 'room', 'pharmacy', 'consumable', 'lab'),
    allowNull: false,
  },
  description: { type: DataTypes.STRING, allowNull: false },
  qty: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
  unitPrice: { type: DataTypes.INTEGER, allowNull: false },
  gstRate: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
  lineTotal: { type: DataTypes.INTEGER, allowNull: false },
  lineTax: { type: DataTypes.INTEGER, allowNull: false },
});

const Payment = sequelize.define('Payment', {
  amount: { type: DataTypes.INTEGER, allowNull: false },
  method: { type: DataTypes.ENUM('cash', 'card', 'upi', 'insurance', 'bank'), allowNull: false },
  reference: { type: DataTypes.STRING, allowNull: true },
});

const AuditLog = sequelize.define(
  'AuditLog',
  {
    action: { type: DataTypes.STRING, allowNull: false },
    entity: { type: DataTypes.STRING, allowNull: false },
    entityId: { type: DataTypes.STRING, allowNull: true },
    ip: { type: DataTypes.STRING, allowNull: true },
    meta: { type: DataTypes.JSON, allowNull: true },
  },
  { updatedAt: false }
);

// --- associations ---
Doctor.belongsTo(User);
User.hasOne(Doctor);
Doctor.belongsTo(Department);
Department.hasMany(Doctor);

Appointment.belongsTo(Patient);
Patient.hasMany(Appointment);
Appointment.belongsTo(Doctor);
Doctor.hasMany(Appointment);

Bed.belongsTo(Ward);
Ward.hasMany(Bed);
Ward.belongsTo(Department);

Admission.belongsTo(Patient);
Patient.hasMany(Admission);
Admission.belongsTo(Bed);
Admission.belongsTo(Doctor);

Bill.belongsTo(Patient);
Patient.hasMany(Bill);
Bill.belongsTo(Admission);
Bill.hasMany(BillItem, { as: 'items' });
BillItem.belongsTo(Bill);
Bill.hasMany(Payment);
Payment.belongsTo(Bill);

AuditLog.belongsTo(User);

module.exports = {
  sequelize,
  ROLES,
  APPT_STATUS,
  User,
  Department,
  Doctor,
  Patient,
  Appointment,
  Ward,
  Bed,
  Admission,
  Bill,
  BillItem,
  Payment,
  AuditLog,
};
