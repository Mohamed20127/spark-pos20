if (process.env.NODE_PATH) require('module').globalPaths.push(process.env.NODE_PATH);
const router = require('express').Router();
const { query, queryOne, run, saveDb } = require('../db');
const { auth, requireRole } = require('../middleware/auth');

// ── List ──────────────────────────────────────────────────────────────────────
router.get('/', auth, (req, res) => {
  const offers = query('SELECT * FROM offers ORDER BY active DESC, created_at DESC');
  const items  = query('SELECT * FROM offer_items');
  res.json(offers.map(o => ({ ...o, items: items.filter(i => i.offer_id === o.id) })));
});

router.get('/active', auth, (req, res) => {
  const today = new Date().toISOString().slice(0,10);
  const offers = query(`
    SELECT * FROM offers WHERE active=1
    AND (start_date IS NULL OR start_date <= ?)
    AND (end_date   IS NULL OR end_date   >= ?)
    ORDER BY name`, [today, today]);
  const items = query('SELECT * FROM offer_items');
  res.json(offers.map(o => ({ ...o, items: items.filter(i => i.offer_id === o.id) })));
});

// ── Create ────────────────────────────────────────────────────────────────────
router.post('/', auth, requireRole('admin','manager'), (req, res) => {
  const { name, description, offer_type, discount_type, discount_value,
    final_price, min_order, start_date, end_date, for_vip_only, usage_limit, items } = req.body;
  if (!name) return res.status(400).json({ error: 'اسم العرض مطلوب' });

  const info = run(`INSERT INTO offers
    (name,description,offer_type,discount_type,discount_value,final_price,min_order,start_date,end_date,for_vip_only,usage_limit)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
    [name, description||null, offer_type||'bundle', discount_type||'fixed',
     discount_value||0, final_price||null, min_order||0,
     start_date||null, end_date||null, for_vip_only?1:0, usage_limit||0]);

  const offerId = info.lastInsertRowid;
  if (items?.length) {
    for (const item of items) {
      run('INSERT INTO offer_items(offer_id,product_id,product_name,size_name,quantity,unit_price) VALUES(?,?,?,?,?,?)',
        [offerId, item.product_id||null, item.product_name||'', item.size_name||'', item.quantity||1, item.unit_price||0]);
    }
  }
  saveDb();
  const offer = queryOne('SELECT * FROM offers WHERE id=?', [offerId]);
  offer.items = query('SELECT * FROM offer_items WHERE offer_id=?', [offerId]);
  res.json(offer);
});

// ── Update ────────────────────────────────────────────────────────────────────
router.put('/:id', auth, requireRole('admin','manager'), (req, res) => {
  const { name, description, offer_type, discount_type, discount_value,
    final_price, min_order, start_date, end_date, for_vip_only, usage_limit, active, items } = req.body;

  run(`UPDATE offers SET name=?,description=?,offer_type=?,discount_type=?,discount_value=?,
    final_price=?,min_order=?,start_date=?,end_date=?,for_vip_only=?,usage_limit=?,active=? WHERE id=?`,
    [name, description||null, offer_type||'bundle', discount_type||'fixed',
     discount_value||0, final_price||null, min_order||0,
     start_date||null, end_date||null, for_vip_only?1:0, usage_limit||0, active??1, req.params.id]);

  if (items) {
    run('DELETE FROM offer_items WHERE offer_id=?', [req.params.id]);
    for (const item of items) {
      run('INSERT INTO offer_items(offer_id,product_id,product_name,size_name,quantity,unit_price) VALUES(?,?,?,?,?,?)',
        [req.params.id, item.product_id||null, item.product_name||'', item.size_name||'', item.quantity||1, item.unit_price||0]);
    }
  }
  saveDb();
  res.json({ success: true });
});

router.delete('/:id', auth, requireRole('admin','manager'), (req, res) => {
  run('DELETE FROM offer_items WHERE offer_id=?', [req.params.id]);
  run('DELETE FROM offers WHERE id=?', [req.params.id]);
  saveDb();
  res.json({ success: true });
});

router.patch('/:id/toggle', auth, requireRole('admin','manager'), (req, res) => {
  const o = queryOne('SELECT active FROM offers WHERE id=?', [req.params.id]);
  if (!o) return res.status(404).json({ error: 'عرض غير موجود' });
  run('UPDATE offers SET active=? WHERE id=?', [o.active?0:1, req.params.id]);
  saveDb();
  res.json({ active: !o.active });
});

module.exports = router;
