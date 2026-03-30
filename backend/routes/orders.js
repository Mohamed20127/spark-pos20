if (process.env.NODE_PATH) require('module').globalPaths.push(process.env.NODE_PATH);
const router = require('express').Router();
const { query, queryOne, run, getSetting, saveDb, generateOrderNumber } = require('../db');
const { auth } = require('../middleware/auth');

router.get('/', auth, (req, res) => {
  const { date, shift_id, status, limit: lim=100 } = req.query;
  let sql = 'SELECT * FROM orders';
  const params = [], where = [];
  if (date)     { where.push("date(created_at)=?"); params.push(date); }
  if (shift_id) { where.push('shift_id=?'); params.push(shift_id); }
  if (status)   { where.push('status=?'); params.push(status); }
  if (where.length) sql += ' WHERE ' + where.join(' AND ');
  sql += ' ORDER BY created_at DESC LIMIT ?';
  params.push(parseInt(lim));
  res.json(query(sql, params));
});

router.get('/active', auth, (req, res) => {
  res.json(query("SELECT * FROM orders WHERE status IN ('pending','preparing','ready') ORDER BY created_at ASC"));
});

router.get('/:id', auth, (req, res) => {
  const order = queryOne('SELECT * FROM orders WHERE id=?', [req.params.id]);
  if (!order) return res.status(404).json({ error: 'طلب غير موجود' });
  order.items = query('SELECT * FROM order_items WHERE order_id=?', [order.id]);
  res.json(order);
});

router.post('/', auth, (req, res) => {
  const {
    order_type, items, customer_name, customer_phone, customer_address,
    driver_name, table_number, notes, discount=0, discount_type='value',
    payment_method='cash', paid_amount, offer_id, offer_name
  } = req.body;

  if (!items?.length) return res.status(400).json({ error: 'لا توجد عناصر' });

  const shift = queryOne("SELECT * FROM shifts WHERE status='open' ORDER BY id DESC LIMIT 1");
  const taxRate = parseFloat(getSetting('tax_rate')||'0') / 100;
  const subtotal = items.reduce((s,i) => s + (i.price * i.quantity), 0);
  const discountVal = discount_type==='percent'
    ? subtotal * parseFloat(discount)/100 : parseFloat(discount);
  const taxBase = subtotal - discountVal;
  const tax = taxBase * taxRate;
  const total = taxBase + tax;
  const paidAmt = parseFloat(paid_amount || total);
  const change = Math.max(0, paidAmt - total);

  // ── Customer ──────────────────────────────────────────────────────────────
  let customerId = null;
  if (customer_phone) {
    let cust = queryOne('SELECT * FROM customers WHERE phone=?', [customer_phone]);
    if (!cust) {
      const info = run('INSERT INTO customers(name,phone,address) VALUES(?,?,?)',
        [customer_name||'', customer_phone, customer_address||'']);
      customerId = info.lastInsertRowid;
    } else {
      customerId = cust.id;
      run('UPDATE customers SET name=?,address=?,total_orders=total_orders+1,total_spent=total_spent+? WHERE id=?',
        [customer_name||cust.name, customer_address||cust.address, total, cust.id]);
    }
    // Loyalty points
    const loyaltyEnabled = getSetting('loyalty_enabled') === '1';
    if (loyaltyEnabled && customerId) {
      const rate = parseFloat(getSetting('loyalty_rate')||'10');
      const pointsEarned = Math.floor(total / rate);
      if (pointsEarned > 0) {
        const c = queryOne('SELECT loyalty_points FROM customers WHERE id=?', [customerId]);
        const newPts = (c?.loyalty_points || 0) + pointsEarned;
        const vipMinSpent  = parseFloat(getSetting('vip_min_spent')  || '500');
        const vipMinOrders = parseInt(getSetting('vip_min_orders')   || '20');
        const cFull = queryOne('SELECT * FROM customers WHERE id=?', [customerId]);
        const tier = (cFull?.total_spent >= vipMinSpent || cFull?.total_orders >= vipMinOrders) ? 'vip' : 'regular';
        run('UPDATE customers SET loyalty_points=?,loyalty_tier=? WHERE id=?', [newPts, tier, customerId]);
      }
    }
  }

  // ── Offer usage ───────────────────────────────────────────────────────────
  if (offer_id) {
    run('UPDATE offers SET usage_count=usage_count+1 WHERE id=?', [offer_id]);
  }

  const orderNum = generateOrderNumber();
  const info = run(`INSERT INTO orders
    (order_number,order_type,subtotal,tax,discount,discount_type,offer_id,offer_name,total,
    payment_method,paid_amount,change_amount,customer_id,customer_name,customer_phone,customer_address,
    driver_name,table_number,cashier_id,cashier_name,shift_id,notes)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [orderNum, order_type, subtotal, tax, discountVal, discount_type, offer_id||null, offer_name||null, total,
     payment_method, paidAmt, change, customerId, customer_name||null, customer_phone||null,
     customer_address||null, driver_name||null, table_number||null,
     req.user?.id||null, req.user?.name||null, shift?.id||null, notes||null]);

  const orderId = info.lastInsertRowid;
  for (const item of items) {
    run('INSERT INTO order_items(order_id,product_id,product_name,size_name,price,quantity,kitchen_section,notes) VALUES(?,?,?,?,?,?,?,?)',
      [orderId, item.product_id||null, item.product_name||item.name||'',
       item.size_name||item.size||'', item.price||0, item.quantity||1,
       item.kitchen_section||'main', item.notes||null]);
  }

  // Log transaction for customer
  if (customerId) {
    run('INSERT INTO customer_transactions(customer_id,order_id,order_number,amount,type) VALUES(?,?,?,?,?)',
      [customerId, orderId, orderNum, total, 'purchase']);
  }

  saveDb();
  const order = queryOne('SELECT * FROM orders WHERE id=?', [orderId]);
  order.items = query('SELECT * FROM order_items WHERE order_id=?', [orderId]);
  res.json(order);
});

router.put('/:id/status', auth, (req, res) => {
  const valid = ['pending','preparing','ready','completed','cancelled'];
  if (!valid.includes(req.body.status)) return res.status(400).json({ error: 'حالة غير صحيحة' });
  run('UPDATE orders SET status=? WHERE id=?', [req.body.status, req.params.id]);
  saveDb();
  res.json({ success: true });
});

router.put('/:id/print', auth, (req, res) => {
  run('UPDATE orders SET printed=1 WHERE id=?', [req.params.id]);
  saveDb();
  res.json({ success: true });
});

router.delete('/:id', auth, (req, res) => {
  run("UPDATE orders SET status='cancelled' WHERE id=?", [req.params.id]);
  saveDb();
  res.json({ success: true });
});

module.exports = router;
