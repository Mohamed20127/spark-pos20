if (process.env.NODE_PATH) require('module').globalPaths.push(process.env.NODE_PATH);
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const jwt    = require('jsonwebtoken');
const { queryOne, run, query, saveDb, auditLog } = require('../db');
const { auth, requireRole, ownerOnly } = require('../middleware/auth');
const SECRET = process.env.JWT_SECRET || 'spark-pos-secret-2026-xK9mP';

const DEFAULT_PERMS = {
  owner:   { all:true, owner:true },
  admin:   { all:true },
  manager: { dashboard:true, orders:true, products:true, customers:true, offers:true,
              shifts:true, reports:true, discount:true, cancel_order:true,
              settings:true, expenses:true, backup:true },
  cashier: { pos:true, orders:true, customers:true },
};

function buildToken(user, perms) {
  return jwt.sign({
    id: user.id, username: user.username, name: user.name,
    role: user.role, branch_id: user.branch_id, permissions: perms,
  }, SECRET, { expiresIn: '16h' });
}

function parsePerms(raw) {
  try { return JSON.parse(raw || '{}'); } catch(e) { return {}; }
}

// POST /api/auth/login
router.post('/login', (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password)
      return res.status(400).json({ error: 'اسم المستخدم وكلمة المرور مطلوبان' });

    const user = queryOne('SELECT * FROM users WHERE username=? AND active=1', [username]);
    if (!user || !bcrypt.compareSync(password, user.password))
      return res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيح' });

    let perms = parsePerms(user.permissions);
    if (!Object.keys(perms).length) perms = DEFAULT_PERMS[user.role] || DEFAULT_PERMS.cashier;

    const token = buildToken(user, perms);
    auditLog(user.id, user.name, 'login', 'users', user.id);
    saveDb();
    res.json({ token, user: { id:user.id, name:user.name, username:user.username, role:user.role, permissions:perms }});
  } catch(e) {
    console.error('Login error:', e.message);
    res.status(500).json({ error: 'خطأ في الخادم أثناء تسجيل الدخول' });
  }
});

// GET /api/auth/me
router.get('/me', auth, (req, res) => {
  try {
    const user = queryOne('SELECT id,name,username,role,permissions,branch_id FROM users WHERE id=? AND active=1', [req.user.id]);
    if (!user) return res.status(404).json({ error: 'المستخدم غير موجود' });
    res.json({ ...user, permissions: parsePerms(user.permissions) });
  } catch(e) {
    res.status(500).json({ error: 'خطأ في جلب بيانات المستخدم' });
  }
});

// GET /api/auth/users
router.get('/users', auth, requireRole('admin','manager','owner'), (req, res) => {
  try {
    const users = query('SELECT id,name,username,role,permissions,active,created_at FROM users ORDER BY role,name');
    res.json(users.map(u => ({ ...u, permissions: parsePerms(u.permissions) })));
  } catch(e) {
    res.status(500).json({ error: 'خطأ في جلب المستخدمين' });
  }
});

// POST /api/auth/users
router.post('/users', auth, requireRole('admin','owner'), (req, res) => {
  try {
    const { username, password, name, role, permissions } = req.body;
    if (!username || !password || !name)
      return res.status(400).json({ error: 'الاسم واسم المستخدم وكلمة المرور مطلوبة' });
    // Prevent creating owner if not owner
    if (role === 'owner' && req.user.role !== 'owner')
      return res.status(403).json({ error: 'فقط المالك يمكنه إنشاء مالك آخر' });
    const hash  = bcrypt.hashSync(password, 8);
    const perms = permissions || DEFAULT_PERMS[role] || DEFAULT_PERMS.cashier;
    const info  = run('INSERT INTO users(username,password,name,role,permissions) VALUES(?,?,?,?,?)',
      [username, hash, name, role||'cashier', JSON.stringify(perms)]);
    saveDb();
    auditLog(req.user.id, req.user.name, 'user_create', 'users', info.lastInsertRowid, null, { username, role });
    res.json({ id: info.lastInsertRowid });
  } catch(e) {
    const isDup = e.message?.includes('UNIQUE');
    res.status(isDup ? 409 : 500).json({ error: isDup ? 'اسم المستخدم مستخدم بالفعل' : 'خطأ في إنشاء المستخدم' });
  }
});

// PUT /api/auth/users/:id
router.put('/users/:id', auth, requireRole('admin','owner'), (req, res) => {
  try {
    const { name, role, active, password, permissions } = req.body;
    const old = queryOne('SELECT * FROM users WHERE id=?', [req.params.id]);
    if (!old) return res.status(404).json({ error: 'المستخدم غير موجود' });
    // Only owner can modify owner accounts
    if (old.role === 'owner' && req.user.role !== 'owner')
      return res.status(403).json({ error: 'لا يمكن تعديل حساب المالك' });
    const perms = permissions ? JSON.stringify(permissions)
      : old.permissions || JSON.stringify(DEFAULT_PERMS[role] || DEFAULT_PERMS.cashier);
    if (password) {
      const hash = bcrypt.hashSync(password, 8);
      run('UPDATE users SET name=?,role=?,active=?,password=?,permissions=? WHERE id=?',
        [name||old.name, role||old.role, active??1, hash, perms, req.params.id]);
    } else {
      run('UPDATE users SET name=?,role=?,active=?,permissions=? WHERE id=?',
        [name||old.name, role||old.role, active??1, perms, req.params.id]);
    }
    saveDb();
    auditLog(req.user.id, req.user.name, 'user_edit', 'users', req.params.id, old, req.body);
    res.json({ success: true });
  } catch(e) {
    res.status(500).json({ error: 'خطأ في تعديل المستخدم' });
  }
});

// DELETE /api/auth/users/:id (deactivate)
router.delete('/users/:id', auth, requireRole('admin','owner'), (req, res) => {
  try {
    if (parseInt(req.params.id) === req.user.id)
      return res.status(400).json({ error: 'لا يمكنك تعطيل حسابك الخاص' });
    const target = queryOne('SELECT role FROM users WHERE id=?', [req.params.id]);
    if (target?.role === 'owner' && req.user.role !== 'owner')
      return res.status(403).json({ error: 'لا يمكن تعطيل حساب المالك' });
    run('UPDATE users SET active=0 WHERE id=?', [req.params.id]);
    saveDb();
    auditLog(req.user.id, req.user.name, 'user_deactivate', 'users', req.params.id);
    res.json({ success: true });
  } catch(e) {
    res.status(500).json({ error: 'خطأ في تعطيل المستخدم' });
  }
});

// GET /api/auth/permissions/defaults
router.get('/permissions/defaults', auth, (req, res) => {
  res.json(DEFAULT_PERMS);
});

module.exports = router;
