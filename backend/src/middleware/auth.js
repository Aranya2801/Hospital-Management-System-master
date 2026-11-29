const jwt = require('jsonwebtoken');
const config = require('../config');
const { User } = require('../models');
const { HttpError } = require('./errors');

function signToken(user) {
  return jwt.sign({ sub: user.id, role: user.role }, config.jwt.secret, {
    expiresIn: config.jwt.expiresIn,
  });
}

async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) return next(new HttpError(401, 'Missing bearer token'));

  let payload;
  try {
    payload = jwt.verify(token, config.jwt.secret);
  } catch (e) {
    return next(new HttpError(401, 'Invalid or expired token'));
  }

  // re-check the user on every request so deactivating someone takes effect immediately
  const user = await User.findByPk(payload.sub);
  if (!user || !user.active) return next(new HttpError(401, 'Account disabled'));

  req.user = user;
  next();
}

// usage: allow('admin', 'doctor')
const allow =
  (...roles) =>
  (req, res, next) => {
    if (!req.user) return next(new HttpError(401, 'Not authenticated'));
    if (req.user.role === 'admin' || roles.includes(req.user.role)) return next();
    return next(new HttpError(403, `Role '${req.user.role}' cannot do this`));
  };

module.exports = { signToken, requireAuth, allow };
