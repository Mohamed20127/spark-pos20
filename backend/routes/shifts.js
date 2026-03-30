if (process.env.NODE_PATH) require('module').globalPaths.push(process.env.NODE_PATH);
const router = require('express').Router();
const { query, queryOne, run, saveDb, auditLog, autoBackup } = require('../db');
const { auth, requireRole } = require('../middleware/auth');

router.get('/current', auth, (req, res) => {
  try { res.json(queryOne("SELECT * FROM shifts WHERE status='open' ORDER BY id DESC LIMIT 1") || null); }
  catch(e) { res.status(500).json({ error: e.message }); }
});

router.get('/list', auth, requireRole('admin','manager','owner'), (req, res) => {
  try { res.json(query("SELECT * FROM shifts ORDER BY id DESC LIMIT 50")); }
  catch(e) { res.status(500).json({ error: e.message }); }
});

router.post('/open', auth, (req, res) => {
  try {
    const existing = queryOne("SELECT id FROM shifts WHERE status='open'");
    if (existing) return res.status(400).json({ error: 'توجد وردية مفتوحة — أغلقها أولاً' });
    const info = run('INSERT INTO shifts(user_id,opening_cash,status) VALUES(?,?,?)',
      [req.user.id, parseFloat(req.body.opening_cash)||0, 'open']);
    auditLog(req.user.id, req.user.name, 'shift_open', 'shifts', info.lastInsertRowid, null, { opening_cash: req.body.opening_cash });
    saveDb();
    res.json({ id: info.lastInsertRowid });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// STRICT: manual only, requires confirmed:true, manager/owner only
router.post('/close', auth, requireRole('manager','admin','owner'), (req, res) => {
  try {
    if (!req.body.confirmed)
      return res.status(400).json({ error: 'يجب تأكيد إغلاق الوردية صراحةً' });
    const shift = queryOne("SELECT * FROM shifts WHERE status='open' ORDER BY id DESC LIMIT 1");
    if (!shift) return res.status(400).json({ error: 'لا توجد وردية مفتوحة' });

    const stats = queryOne("SELECT COUNT(*) as cnt, COALESCE(SUM(total),0) as total FROM orders WHERE shift_id=? AND status!='cancelled'",[shift.id]) || {cnt:0,total:0};
    const expTotal = queryOne("SELECT COALESCE(SUM(amount),0) as total FROM expenses WHERE shift_id=?",[shift.id]) || {total:0};
    const closingCash = parseFloat(req.body.closing_cash||0);

    run("UPDATE shifts SET status='closed',closed_at=datetime('now'),total_sales=?,orders_count=?,closing_cash=?,total_expenses=? WHERE id=?",
      [stats.total, stats.cnt, closingCash, expTotal.total, shift.id]);

    auditLog(req.user.id, req.user.name, 'shift_close', 'shifts', shift.id, shift, { total_sales:stats.total, closing_cash:closingCash });
    saveDb();

    // Auto backup on shift close
    try { autoBackup('shift_close'); } catch(e) {}

    res.json(queryOne('SELECT * FROM shifts WHERE id=?', [shift.id]));
  } catch(e) { res.status(500).json({ error: e.message }); }
});

router.get('/:id/report', auth, (req, res) => {
  try {
    const shift    = queryOne('SELECT * FROM shifts WHERE id=?', [req.params.id]);
    if (!shift) return res.status(404).json({ error: 'الوردية غير موجودة' });
    const orders   = query("SELECT * FROM orders WHERE shift_id=? AND status!='cancelled' ORDER BY created_at",[shift.id]);
    const expenses = query('SELECT * FROM expenses WHERE shift_id=? ORDER BY created_at',[shift.id]);
    const expTotal = expenses.reduce((s,e)=>s+(e.amount||0),0);
    const salesTotal = orders.reduce((s,o)=>s+(o.total||0),0);
    const byType={}, byPay={}, expByCat={};
    orders.forEach(o => { byType[o.order_type]=(byType[o.order_type]||0)+o.total; byPay[o.payment_method]=(byPay[o.payment_method]||0)+o.total; });
    expenses.forEach(e => { expByCat[e.category]=(expByCat[e.category]||0)+e.amount; });
    res.json({ shift, orders, expenses, byType, byPayment:byPay, expByCategory:expByCat,
      total_sales:salesTotal, total_expenses:expTotal, net_profit:salesTotal-expTotal, orders_count:orders.length });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
