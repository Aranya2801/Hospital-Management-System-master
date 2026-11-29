const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
const config = require('./config');
const { sequelize } = require('./models');
const { requireAuth } = require('./middleware/auth');
const { errorHandler } = require('./middleware/errors');

const app = express();

app.set('trust proxy', 1); // behind nginx
app.use(helmet());
app.use(cors({ origin: config.frontendUrl.split(','), credentials: true }));
app.use(express.json({ limit: '1mb' }));
if (config.env !== 'test') app.use(morgan('dev'));

app.use(
  '/api',
  rateLimit({
    windowMs: 60 * 1000,
    limit: config.env === 'test' ? 10000 : 300,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
  })
);

app.get('/api/health', async (req, res) => {
  try {
    await sequelize.authenticate();
    res.json({ status: 'ok', db: 'up' });
  } catch (e) {
    res.status(503).json({ status: 'degraded', db: 'down' });
  }
});

const v1 = express.Router();
v1.use('/auth', require('./routes/auth'));
v1.use('/patients', requireAuth, require('./routes/patients'));
v1.use('/doctors', requireAuth, require('./routes/doctors'));
v1.use('/appointments', requireAuth, require('./routes/appointments'));
v1.use('/wards', requireAuth, require('./routes/wards'));
v1.use('/bills', requireAuth, require('./routes/billing'));
v1.use('/analytics', requireAuth, require('./routes/analytics'));

app.use('/api/v1', v1);

app.use('/api', (req, res) => res.status(404).json({ error: `No route ${req.method} ${req.originalUrl}` }));
app.use(errorHandler);

module.exports = app;
