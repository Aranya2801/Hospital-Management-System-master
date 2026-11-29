require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env') });

const env = process.env.NODE_ENV || 'development';

// in tests we always want a throwaway in-memory db
const dialect = env === 'test' ? 'sqlite' : process.env.DB_DIALECT || 'sqlite';

const config = {
  env,
  port: Number(process.env.PORT) || 5000,
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:3000',
  db: {
    dialect,
    storage: env === 'test' ? ':memory:' : process.env.DB_STORAGE || './medcore.sqlite',
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 3306,
    name: process.env.DB_NAME || 'hms_db',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
  },
  jwt: {
    secret: process.env.JWT_SECRET || (env === 'production' ? null : 'dev-only-secret-do-not-use'),
    expiresIn: process.env.JWT_EXPIRES_IN || '8h',
  },
  mlServiceUrl: process.env.ML_SERVICE_URL || 'http://localhost:8001',
  // GST on hospital services is mostly exempt in India, but pharmacy/consumables are not.
  // Rates are kept here so they're easy to change instead of being buried in the billing code.
  gst: {
    consultation: 0,
    procedure: 0,
    room: 0,
    pharmacy: 12,
    consumable: 18,
    lab: 0,
  },
  slotMinutes: 15,
};

if (!config.jwt.secret) {
  throw new Error('JWT_SECRET must be set in production');
}

module.exports = config;
