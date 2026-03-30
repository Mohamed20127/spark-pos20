if (process.env.NODE_PATH) require('module').globalPaths.push(process.env.NODE_PATH);
const router = require('express').Router();
const { query, queryOne, run, getSetting, saveDb, auditLog } = require('../db');
const { auth, requireRole } = require('../middleware/auth');

// ── Variable Expenses ──────────────────────────────────────────────────────────
router.get('/', auth, (req, res) => {
  try {
    const { shift_id, date, limit: lim = 200 } = req.query;
    let sql = 'SELECT * FROM expenses';
    const params = [], w = [];
    if (shift_id) { w.push('shift_id=?'); params.push(shift_id); }
    if (date)     { w.push("date(created_at)=?"); params.push(date); }
    if (w.length) sql += ' WHERE ' + w.join(' AND ');
    sql += ' ORDER BY created_at DESC LIMIT ?';
    params.push(parseInt(lim));
    res.json(query(sql, params));
  } catch(e) { res.status(500).json({ error: e.message }); }
});

router.get('/summary', auth, (req, res) => {
  try {
    const { shift_id, date } = req.query;
    let sql = 'SELECT category, expense_type, SUM(amount) as total, COUNT(*) as count FROM expenses';
    const params = [], w = [];
    if (shift_id) { w.push('shift_id=?'); params.push(shift_id); }
    if (date)     { w.push("date(created_at)=?"); params.push(date); }
    if (w.length) sql += ' WHERE ' + w.join(' AND ');
    sql += ' GROUP BY category ORDER BY total DESC';
    const rows  = query(sql, params);
    const total = rows.reduce((s,r) => s + (r.total || 0), 0);
    res.json({ categories: rows, total });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

router.post('/', auth, (req, res) => {
  try {
    const { amount, category, expense_type, description, reference, paid_by, shift_id } = req.body;
    if (!amount || !category) return res.status(400).json({ error: 'المبلغ والفئة مطلوبان' });
    const shift = shift_id || queryOne("SELECT id FROM shifts WHERE status='open' ORDER BY id DESC LIMIT 1")?.id;
    const info  = run(
      'INSERT INTO expenses(amount,category,expense_type,description,reference,paid_by,shift_id,user_id,user_name) VALUES(?,?,?,?,?,?,?,?,?)',
      [parseFloat(amount), category, expense_type||'variable', description||null, reference||null,
       paid_by||null, shift||null, req.user?.id||null, req.user?.name||null]
    );
    if (shift) run('UPDATE shifts SET total_expenses=COALESCE(total_expenses,0)+? WHERE id=?', [parseFloat(amount), shift]);
    auditLog(req.user?.id, req.user?.name, 'expense_add', 'expenses', info.lastInsertRowid, null, { amount, category });
    saveDb();
    res.json({ id: info.lastInsertRowid });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

router.put('/:id', auth, requireRole('admin','manager','owner'), (req, res) => {
  try {
    const old = queryOne('SELECT * FROM expenses WHERE id=?', [req.params.id]);
    if (!old) return res.status(404).json({ error: 'مصروف غير موجود' });
    const { amount, category, expense_type, description, reference, paid_by } = req.body;
    run('UPDATE expenses SET amount=?,category=?,expense_type=?,description=?,reference=?,paid_by=? WHERE id=?',
      [parseFloat(amount), category, expense_type||old.expense_type||'variable',
       description||null, reference||null, paid_by||null, req.params.id]);
    if (old?.shift_id) {
      const diff = parseFloat(amount) - (old?.amount||0);
      if (diff !== 0) run('UPDATE shifts SET total_expenses=COALESCE(total_expenses,0)+? WHERE id=?', [diff, old.shift_id]);
    }
    auditLog(req.user?.id, req.user?.name, 'expense_edit', 'expenses', req.params.id, old, req.body);
    saveDb();
    res.json({ success: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

router.delete('/:id', auth, requireRole('admin','manager','owner'), (req, res) => {
  try {
    const old = queryOne('SELECT * FROM expenses WHERE id=?', [req.params.id]);
    if (!old) return res.status(404).json({ error: 'مصروف غير موجود' });
    run('DELETE FROM expenses WHERE id=?', [req.params.id]);
    if (old.shift_id) run('UPDATE shifts SET total_expenses=MAX(0,COALESCE(total_expenses,0)-?) WHERE id=?', [old.amount||0, old.shift_id]);
    auditLog(req.user?.id, req.user?.name, 'expense_delete', 'expenses', req.params.id, old, null);
    saveDb();
    res.json({ success: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// ── Fixed Expenses ─────────────────────────────────────────────────────────────
router.get('/fixed', auth, (req, res) => {
  try { res.json(query('SELECT * FROM fixed_expenses ORDER BY category,name')); }
  catch(e) { res.status(500).json({ error: e.message }); }
});

router.post('/fixed', auth, requireRole('admin','manager','owner'), (req, res) => {
  try {
    const { name, amount, category, frequency, notes } = req.body;
    if (!name || !amount) return res.status(400).json({ error: 'الاسم والمبلغ مطلوبان' });
    const info = run('INSERT INTO fixed_expenses(name,amount,category,frequency,notes) VALUES(?,?,?,?,?)',
      [name, parseFloat(amount), category||'ثابت', frequency||'monthly', notes||null]);
    saveDb();
    res.json({ id: info.lastInsertRowid });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

router.put('/fixed/:id', auth, requireRole('admin','manager','owner'), (req, res) => {
  try {
    const { name, amount, category, frequency, active, notes } = req.body;
    run('UPDATE fixed_expenses SET name=?,amount=?,category=?,frequency=?,active=?,notes=? WHERE id=?',
      [name, parseFloat(amount), category||'ثابت', frequency||'monthly', active??1, notes||null, req.params.id]);
    saveDb();
    res.json({ success: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

router.delete('/fixed/:id', auth, requireRole('admin','owner'), (req, res) => {
  try {
    run('DELETE FROM fixed_expenses WHERE id=?', [req.params.id]);
    saveDb();
    res.json({ success: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// ── Forecast (monthly projection) ─────────────────────────────────────────────
router.get('/forecast', auth, (req, res) => {
  try {
    const now   = new Date();
    const month = now.toISOString().slice(0,7); // YYYY-MM
    // Fixed expenses total
    const fixed = query("SELECT * FROM fixed_expenses WHERE active=1");
    const fixedTotal = fixed.reduce((s,f) => {
      if (f.frequency === 'monthly') return s + f.amount;
      if (f.frequency === 'yearly')  return s + f.amount / 12;
      if (f.frequency === 'weekly')  return s + f.amount * 4.33;
      if (f.frequency === 'daily')   return s + f.amount * 30;
      return s + f.amount;
    }, 0);
    // Variable expenses this month (actual)
    const varThisMonth = queryOne(
      "SELECT COALESCE(SUM(amount),0) as total FROM expenses WHERE strftime('%Y-%m',created_at)=? AND expense_type='variable'",
      [month]) || { total: 0 };
    // Average variable (last 3 months)
    const varAvg3 = query(
      "SELECT strftime('%Y-%m',created_at) as m, SUM(amount) as total FROM expenses WHERE expense_type='variable' AND created_at>=date('now','-3 months') GROUP BY m"
    );
    const avgVar = varAvg3.length ? varAvg3.reduce((s,r)=>s+r.total,0)/varAvg3.length : varThisMonth.total;
    // Sales this month
    const salesMonth = queryOne(
      "SELECT COALESCE(SUM(total),0) as total FROM orders WHERE strftime('%Y-%m',created_at)=? AND status!='cancelled'",
      [month]) || { total: 0 };
    res.json({
      fixed_monthly: fixedTotal,
      fixed_items:   fixed,
      variable_actual: varThisMonth.total,
      variable_avg3:   avgVar,
      variable_forecast: avgVar,
      total_forecast: fixedTotal + avgVar,
      sales_month:    salesMonth.total,
      net_forecast:   salesMonth.total - fixedTotal - avgVar,
    });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
