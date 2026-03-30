if (process.env.NODE_PATH) require('module').globalPaths.push(process.env.NODE_PATH);
const jwt = require('jsonwebtoken');
const SECRET = process.env.JWT_SECRET || 'spark-pos-secret-2026-xK9mP';

function auth(req, res, next) {
  const header = req.headers['authorization'] || req.headers['x-token'] || '';
  const token  = header.startsWith('Bearer ') ? header.slice(7) : header;
  if (!token) return res.status(401).json({ error: 'غير مصرح — يرجى تسجيل الدخول' });
  try {
    req.user = jwt.verify(token, SECRET);
    next();
  } catch(e) {
    return res.status(401).json({ error: 'انتهت الجلسة — سجّل دخولك مجدداً' });
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'غير مصرح' });
    // owner always passes
    if (req.user.role === 'owner') return next();
    const perms = req.user.permissions || {};
    if (perms.all || perms.owner) return next();
    if (roles.includes(req.user.role)) return next();
    return res.status(403).json({ error: 'صلاحيات غير كافية' });
  };
}

function ownerOnly(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'غير مصرح' });
  if (req.user.role === 'owner') return next();
  const p = req.user.permissions || {};
  if (p.owner || p.all) return next();
  return res.status(403).json({ error: 'هذه العملية للمالك فقط' });
}

module.exports = { auth, requireRole, ownerOnly };
