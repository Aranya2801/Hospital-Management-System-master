const express = require('express');
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const rateLimit = require('express-rate-limit');
const { User, ROLES } = require('../models');
const { signToken, requireAuth, allow } = require('../middleware/auth');
const { HttpError } = require('../middleware/errors');
const { audit } = require('../middleware/audit');

const router = express.Router();

const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

// tighter limit on login than on the rest of the api
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: process.env.NODE_ENV === 'test' ? 1000 : 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

router.post('/login', loginLimiter, async (req, res) => {
  const { email, password } = loginSchema.parse(req.body);
  const user = await User.findOne({ where: { email: email.toLowerCase() } });

  // same message for "no such user" and "wrong password" on purpose
  const bad = new HttpError(401, 'Invalid email or password');
  if (!user || !user.active) throw bad;

  if (user.lockedUntil && user.lockedUntil > new Date()) {
    throw new HttpError(423, 'Account locked after too many failed attempts, try again later');
  }

  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) {
    user.failedLogins += 1;
    if (user.failedLogins >= MAX_FAILED) {
      user.lockedUntil = new Date(Date.now() + LOCK_MINUTES * 60000);
      user.failedLogins = 0;
    }
    await user.save();
    throw bad;
  }

  user.failedLogins = 0;
  user.lockedUntil = null;
  await user.save();
  req.user = user;
  await audit(req, 'login', 'User', user.id);

  res.json({ token: signToken(user), user });
});

router.get('/me', requireAuth, (req, res) => res.json(req.user));

const passwordRule = z
  .string()
  .min(10, 'Password must be at least 10 characters')
  .regex(/[A-Z]/, 'Needs an uppercase letter')
  .regex(/[0-9]/, 'Needs a digit');

const createUserSchema = z.object({
  name: z.string().min(2),
  email: z.string().email(),
  password: passwordRule,
  role: z.enum(ROLES),
});

// only admins create staff accounts - there is no public sign-up in a hospital system
router.post('/users', requireAuth, allow('admin'), async (req, res) => {
  const body = createUserSchema.parse(req.body);
  const user = await User.create({
    name: body.name,
    email: body.email.toLowerCase(),
    role: body.role,
    passwordHash: await bcrypt.hash(body.password, 12),
  });
  await audit(req, 'create', 'User', user.id, { role: user.role });
  res.status(201).json(user);
});

router.get('/users', requireAuth, allow('admin'), async (req, res) => {
  res.json(await User.findAll({ order: [['name', 'ASC']] }));
});

router.patch('/users/:id', requireAuth, allow('admin'), async (req, res) => {
  const body = z.object({ active: z.boolean().optional(), role: z.enum(ROLES).optional() }).parse(req.body);
  const user = await User.findByPk(req.params.id);
  if (!user) throw new HttpError(404, 'User not found');
  if (user.id === req.user.id && body.active === false) throw new HttpError(400, "You can't disable yourself");
  await user.update(body);
  await audit(req, 'update', 'User', user.id, body);
  res.json(user);
});

router.post('/change-password', requireAuth, async (req, res) => {
  const body = z.object({ current: z.string(), next: passwordRule }).parse(req.body);
  const ok = await bcrypt.compare(body.current, req.user.passwordHash);
  if (!ok) throw new HttpError(400, 'Current password is wrong');
  req.user.passwordHash = await bcrypt.hash(body.next, 12);
  await req.user.save();
  await audit(req, 'change_password', 'User', req.user.id);
  res.json({ ok: true });
});

module.exports = router;
