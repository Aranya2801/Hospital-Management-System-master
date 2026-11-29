const { AuditLog } = require('../models');

// Writes one row per access to patient-identifiable data.
// Called explicitly from the routes (instead of a blanket middleware) so the
// entity id is known and we don't log noise like health checks.
async function audit(req, action, entity, entityId, meta) {
  try {
    await AuditLog.create({
      UserId: req.user ? req.user.id : null,
      action,
      entity,
      entityId: entityId != null ? String(entityId) : null,
      ip: req.ip,
      meta: meta || null,
    });
  } catch (e) {
    // an audit failure shouldn't take the request down, but it should be loud
    console.error('audit log write failed', e.message);
  }
}

module.exports = { audit };
