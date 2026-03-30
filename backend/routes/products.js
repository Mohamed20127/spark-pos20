if (process.env.NODE_PATH) require('module').globalPaths.push(process.env.NODE_PATH);
const router = require('express').Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const XLSX = require('xlsx');
const { query, queryOne, run, saveDb } = require('../db');
const { auth } = require('../middleware/auth');

const uploadDir = process.env.UPLOADS_PATH || path.join(__dirname,'../../uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir,{recursive:true});
const upload = multer({ dest: uploadDir, limits: { fileSize: 5*1024*1024 } });

router.get('/', auth, (req, res) => {
  const products = query("SELECT * FROM products WHERE active=1 ORDER BY sort_order,category,name");
  const sizes = query("SELECT * FROM sizes");
  res.json(products.map(p => ({ ...p, sizes: sizes.filter(s => s.product_id === p.product_id) })));
});

router.get('/all', auth, (req, res) => {
  const products = query("SELECT * FROM products ORDER BY sort_order,category,name");
  const sizes = query("SELECT * FROM sizes");
  res.json(products.map(p => ({ ...p, sizes: sizes.filter(s => s.product_id === p.product_id) })));
});

router.post('/', auth, (req, res) => {
  const { name, category, kitchen_section, description, sizes: sizeList } = req.body;
  if (!name) return res.status(400).json({ error: 'اسم المنتج مطلوب' });
  const pid = `P${Date.now()}`;
  const info = run('INSERT INTO products(product_id,name,category,kitchen_section,description) VALUES(?,?,?,?,?)',
    [pid, name, category||'عام', kitchen_section||'main', description||'']);
  if (sizeList?.length) {
    for (const s of sizeList) run('INSERT INTO sizes(product_id,size_name,price) VALUES(?,?,?)', [pid, s.size_name, s.price||0]);
  }
  saveDb();
  res.json({ id: info.lastInsertRowid, product_id: pid });
});

router.put('/:id', auth, (req, res) => {
  const { name, category, kitchen_section, description, active, sizes: sizeList } = req.body;
  const prod = queryOne('SELECT product_id FROM products WHERE id=?', [req.params.id]);
  if (!prod) return res.status(404).json({ error: 'منتج غير موجود' });
  run('UPDATE products SET name=?,category=?,kitchen_section=?,description=?,active=? WHERE id=?',
    [name, category, kitchen_section, description, active??1, req.params.id]);
  if (sizeList) {
    run('DELETE FROM sizes WHERE product_id=?', [prod.product_id]);
    for (const s of sizeList) run('INSERT INTO sizes(product_id,size_name,price) VALUES(?,?,?)', [prod.product_id, s.size_name, s.price||0]);
  }
  saveDb();
  res.json({ success: true });
});

router.delete('/:id', auth, (req, res) => {
  run('UPDATE products SET active=0 WHERE id=?', [req.params.id]);
  saveDb();
  res.json({ success: true });
});

// ── Sizes ─────────────────────────────────────────────────────────────────────
router.post('/sizes', auth, (req, res) => {
  const { product_id, size_name, price } = req.body;
  const info = run('INSERT INTO sizes(product_id,size_name,price) VALUES(?,?,?)', [product_id, size_name, price||0]);
  saveDb();
  res.json({ id: info.lastInsertRowid });
});

router.put('/sizes/:id', auth, (req, res) => {
  run('UPDATE sizes SET size_name=?,price=? WHERE id=?', [req.body.size_name, req.body.price, req.params.id]);
  saveDb();
  res.json({ success: true });
});

router.delete('/sizes/:id', auth, (req, res) => {
  run('DELETE FROM sizes WHERE id=?', [req.params.id]);
  saveDb();
  res.json({ success: true });
});

// ── Excel Import ──────────────────────────────────────────────────────────────
router.post('/import', auth, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'لم يتم رفع ملف' });
  const report = { imported: 0, skipped: 0, errors: [] };
  try {
    const wb = XLSX.readFile(req.file.path);
    const prodSheet = wb.Sheets['Products'] || wb.Sheets[wb.SheetNames[0]];
    if (prodSheet) {
      for (const row of XLSX.utils.sheet_to_json(prodSheet)) {
        const name = String(row['الاسم'] || row['name'] || '').trim();
        const active = row['نشط'] ?? row['active'] ?? 1;
        if (!name || parseInt(active) === 0) { report.skipped++; continue; }
        const pid = String(row['product_id'] || `P${Date.now()}${Math.random().toString(36).slice(2,5)}`);
        try {
          if (queryOne('SELECT id FROM products WHERE product_id=?',[pid])) { report.skipped++; continue; }
          run('INSERT INTO products(product_id,name,category,kitchen_section,description,active) VALUES(?,?,?,?,?,1)',
            [pid, name, String(row['menu_category']||row['category']||'عام').trim(),
             String(row['kitchen_section']||'main').trim(), String(row['الوصف']||'').trim()]);
          report.imported++;
        } catch(e) { report.errors.push(`${name}: ${e.message}`); }
      }
    }
    const sizesSheet = wb.Sheets[wb.SheetNames.find(n=>n.toLowerCase().includes('size'))||''];
    if (sizesSheet) {
      for (const row of XLSX.utils.sheet_to_json(sizesSheet)) {
        const pid = String(row['product_id']||'');
        if (!pid) { report.errors.push('Row missing product_id'); continue; }
        try {
          run('INSERT INTO sizes(product_id,size_name,price) VALUES(?,?,?)',
            [pid, String(row['الحجم']||row['size']||'عادي').trim(), parseFloat(row['السعر']||row['price']||0)]);
          report.imported++;
        } catch(e) { report.errors.push(`Size ${pid}: ${e.message}`); }
      }
    }
    saveDb();
    fs.unlinkSync(req.file.path);
    res.json(report);
  } catch(e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
