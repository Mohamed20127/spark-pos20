if (process.env.NODE_PATH) require('module').globalPaths.push(process.env.NODE_PATH);
const router = require('express').Router();
const { query, queryOne, run, saveDb, getSetting } = require('../db');
const { auth, requireRole } = require('../middleware/auth');

// ── Search / List ─────────────────────────────────────────────────────────────
router.get('/', auth, (req, res) => {
  const { phone, name, q } = req.query;
  if (phone) {
    const c = queryOne('SELECT * FROM customers WHERE phone=?', [phone]);
    return res.json(c || null);
  }
  if (name || q) {
    const term = `%${name||q}%`;
    return res.json(query(
      "SELECT id,name,phone,loyalty_tier,is_vip,total_orders,loyalty_points FROM customers WHERE name LIKE ? OR phone LIKE ? ORDER BY name LIMIT 20",
      [term, term]
    ));
  }
  res.json(query('SELECT * FROM customers ORDER BY is_vip DESC, total_orders DESC, name'));
});

router.get('/:id', auth, (req, res) => {
  const c = queryOne('SELECT * FROM customers WHERE id=?', [req.params.id]);
  if (!c) return res.status(404).json({ error: 'عميل غير موجود' });
  c.transactions = query(
    'SELECT * FROM customer_transactions WHERE customer_id=? ORDER BY created_at DESC LIMIT 50',
    [c.id]
  );
  c.orders = query(
    "SELECT id,order_number,total,status,created_at FROM orders WHERE customer_id=? ORDER BY created_at DESC LIMIT 30",
    [c.id]
  );
  res.json(c);
});

// ── Create / Update ───────────────────────────────────────────────────────────
router.post('/', auth, (req, res) => {
  const { name, phone, address, notes, is_vip, special_discount, special_discount_type } = req.body;
  if (!name) return res.status(400).json({ error: 'الاسم مطلوب' });
  try {
    const info = run(
      'INSERT OR REPLACE INTO customers(name,phone,address,notes,is_vip,special_discount,special_discount_type) VALUES(?,?,?,?,?,?,?)',
      [name, phone||null, address||null, notes||null, is_vip?1:0, special_discount||0, special_discount_type||'value']
    );
    saveDb();
    res.json({ id: info.lastInsertRowid });
  } catch(e) { res.status(400).json({ error: e.message }); }
});

router.put('/:id', auth, (req, res) => {
  const { name, phone, address, notes, is_vip, special_discount, special_discount_type } = req.body;
  run('UPDATE customers SET name=?,phone=?,address=?,notes=?,is_vip=?,special_discount=?,special_discount_type=? WHERE id=?',
    [name, phone||null, address||null, notes||null, is_vip?1:0, special_discount||0, special_discount_type||'value', req.params.id]);
  saveDb();
  res.json({ success: true });
});

// ── Loyalty ───────────────────────────────────────────────────────────────────
router.post('/:id/points', auth, (req, res) => {
  const { points, type, notes, order_id, order_number, amount } = req.body;
  const c = queryOne('SELECT * FROM customers WHERE id=?', [req.params.id]);
  if (!c) return res.status(404).json({ error: 'عميل غير موجود' });

  const pts = parseInt(points) || 0;
  const newPoints = Math.max(0, (c.loyalty_points || 0) + pts);

  // Determine tier
  const vipMinSpent  = parseFloat(getSetting('vip_min_spent')  || '500');
  const vipMinOrders = parseInt(getSetting('vip_min_orders')   || '20');
  const tier = (c.total_spent >= vipMinSpent || c.total_orders >= vipMinOrders) ? 'vip' : 'regular';

  run('UPDATE customers SET loyalty_points=?,loyalty_tier=? WHERE id=?', [newPoints, tier, c.id]);
  run('INSERT INTO customer_transactions(customer_id,order_id,order_number,amount,points_earned,points_used,type,notes) VALUES(?,?,?,?,?,?,?,?)',
    [c.id, order_id||null, order_number||null, amount||0, pts>0?pts:0, pts<0?Math.abs(pts):0, type||'manual', notes||null]);
  saveDb();
  res.json({ success:true, loyalty_points: newPoints, loyalty_tier: tier });
});

router.delete('/:id', auth, requireRole('admin','manager'), (req, res) => {
  run('DELETE FROM customers WHERE id=?', [req.params.id]);
  saveDb();
  res.json({ success: true });
});

module.exports = router;
