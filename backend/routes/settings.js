if (process.env.NODE_PATH) require('module').globalPaths.push(process.env.NODE_PATH);
const router  = require('express').Router();
const multer  = require('multer');
const path    = require('path');
const fs      = require('fs');
const QRCode  = require('qrcode');
const { query, queryOne, run, getSetting, setSetting, saveDb, auditLog } = require('../db');
const { auth, requireRole } = require('../middleware/auth');

const uploadDir = process.env.UPLOADS_PATH || path.join(__dirname,'../../uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
const upload = multer({ dest: uploadDir, limits: { fileSize: 5*1024*1024 } });

router.get('/', auth, (req, res) => {
  const rows = query('SELECT key,value FROM settings');
  const obj = {};
  rows.forEach(r => obj[r.key] = r.value);
  res.json(obj);
});

router.post('/', auth, (req, res) => {
  for (const [k,v] of Object.entries(req.body)) setSetting(k, v);
  saveDb();
  res.json({ success: true });
});

router.post('/logo', auth, upload.single('logo'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'لم يتم رفع صورة' });
  const ext  = path.extname(req.file.originalname) || '.png';
  const dest = path.join(uploadDir, `logo${ext}`);
  fs.renameSync(req.file.path, dest);
  setSetting('logo_path', `/uploads/logo${ext}`);
  saveDb();
  res.json({ path: `/uploads/logo${ext}` });
});

router.get('/qr', async (req, res) => {
  try {
    const qr = await QRCode.toDataURL(req.query.text || 'Spark POS', { width: 150, margin: 1 });
    res.json({ dataUrl: qr });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

router.get('/stats/today', auth, (req, res) => {
  const today = new Date().toISOString().slice(0,10);
  const stats = queryOne("SELECT COUNT(*) as orders, COALESCE(SUM(total),0) as sales FROM orders WHERE date(created_at)=? AND status!='cancelled'", [today]);
  res.json(stats);
});

router.get('/stats/dashboard', auth, (req, res) => {
  const today = new Date().toISOString().slice(0,10);
  const todayStats = queryOne("SELECT COUNT(*) as orders, COALESCE(SUM(total),0) as sales FROM orders WHERE date(created_at)=? AND status!='cancelled'",[today]);
  const topProducts = query(`SELECT product_name, SUM(quantity) as total_qty, SUM(price*quantity) as revenue FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE date(o.created_at)=? AND o.status!='cancelled' GROUP BY product_name ORDER BY total_qty DESC LIMIT 5`,[today]);
  const hourly = query(`SELECT strftime('%H',created_at) as hour, COUNT(*) as orders, COALESCE(SUM(total),0) as sales FROM orders WHERE date(created_at)=? AND status!='cancelled' GROUP BY hour ORDER BY hour`,[today]);
  res.json({ today: todayStats, topProducts, hourly });
});

router.post('/reset', auth, requireRole('admin'), (req, res) => {
  const { what } = req.body;
  const targets = Array.isArray(what) ? what : ['orders'];
  if (targets.includes('all') || targets.includes('orders')) {
    run('DELETE FROM order_items'); run('DELETE FROM orders'); setSetting('order_counter','0');
  }
  if (targets.includes('all') || targets.includes('products')) { run('DELETE FROM sizes'); run('DELETE FROM products'); }
  if (targets.includes('all') || targets.includes('customers')) run('DELETE FROM customers');
  if (targets.includes('all') || targets.includes('expenses')) run('DELETE FROM expenses');
  auditLog(req.user?.id, req.user?.name, 'data_reset', 'system', null, null, { what: targets });
  saveDb();
  res.json({ success: true, reset: targets });
});

router.post('/backup', auth, requireRole('admin','manager'), (req, res) => {
  saveDb();
  const dbPath    = process.env.DB_PATH;
  const backupDir = process.env.BACKUPS_PATH || path.join(path.dirname(dbPath),'backups');
  if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g,'-').slice(0,19);
  const dest  = path.join(backupDir, `spark_backup_${stamp}.db`);
  fs.copyFileSync(dbPath, dest);
  auditLog(req.user?.id, req.user?.name, 'backup', 'system', null, null, { file: dest });
  res.json({ success: true, path: dest, filename: path.basename(dest) });
});

module.exports = router;
