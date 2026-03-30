// Fix module resolution in Electron asar.unpacked
if (process.env.NODE_PATH) {
  require('module').globalPaths.push(process.env.NODE_PATH);
}

const path = require('path');
const fs   = require('fs');
const initSqlJs = require('sql.js');

const DB_PATH    = process.env.DB_PATH    || path.join(__dirname, '..', 'spark_v2.db');
const LOGS_PATH  = process.env.LOGS_PATH  || path.join(__dirname, '..', 'logs');
const BACKUP_DIR = process.env.BACKUPS_PATH || path.join(path.dirname(DB_PATH), 'backups');

let db = null, dirty = false, saveTimer = null;

// ── Logging ────────────────────────────────────────────────────────────────────
function ensureDir(d) { try { if(!fs.existsSync(d)) fs.mkdirSync(d,{recursive:true}); } catch(e){} }
function writeLog(file, msg) {
  ensureDir(LOGS_PATH);
  try { fs.appendFileSync(path.join(LOGS_PATH, file), `[${new Date().toISOString()}] ${msg}\n`); } catch(e){}
}
function logInfo(m)  { console.log('[DB]', m);  writeLog('app.log',   m); }
function logError(m) { console.error('[DB ERR]', m); writeLog('error.log', m); }

// ── Persistence ───────────────────────────────────────────────────────────────
function saveDb() {
  if (!db || !dirty) return;
  try {
    const data = db.export();
    fs.writeFileSync(DB_PATH, Buffer.from(data));
    dirty = false;
  } catch(e) { logError('saveDb: ' + e.message); }
}
function markDirty() { dirty = true; }
function startAutoSave(ms = 3000) {
  if (saveTimer) return;
  saveTimer = setInterval(() => { try { saveDb(); } catch(e){} }, ms);
  if (saveTimer.unref) saveTimer.unref();
}

// ── Auto backup ───────────────────────────────────────────────────────────────
function autoBackup(label = 'auto') {
  try {
    saveDb();
    ensureDir(BACKUP_DIR);
    const stamp = new Date().toISOString().replace(/[:.]/g,'-').slice(0,19);
    const dest  = path.join(BACKUP_DIR, `spark_${label}_${stamp}.db`);
    if (fs.existsSync(DB_PATH)) {
      fs.copyFileSync(DB_PATH, dest);
      logInfo(`Backup created: ${dest}`);
      // Keep last 30
      const files = fs.readdirSync(BACKUP_DIR)
        .filter(f => f.startsWith('spark_') && f.endsWith('.db'))
        .sort().reverse();
      files.slice(30).forEach(f => { try { fs.unlinkSync(path.join(BACKUP_DIR, f)); } catch(e){} });
    }
    return dest;
  } catch(e) { logError('autoBackup: ' + e.message); return null; }
}

// ── Query helpers ──────────────────────────────────────────────────────────────
function query(sql, params = []) {
  try {
    const s = db.prepare(sql);
    s.bind(params);
    const rows = [];
    while (s.step()) rows.push(s.getAsObject());
    s.free();
    return rows;
  } catch(e) { logError(`query(${sql.slice(0,60)}): ${e.message}`); throw e; }
}
function queryOne(sql, p = []) { return query(sql, p)[0] || null; }
function run(sql, params = []) {
  try {
    db.run(sql, params);
    markDirty();
    return { lastInsertRowid: queryOne('SELECT last_insert_rowid() as id')?.id || null };
  } catch(e) { logError(`run(${sql.slice(0,60)}): ${e.message}`); throw e; }
}
function getSetting(k)   { return queryOne('SELECT value FROM settings WHERE key=?',[k])?.value ?? null; }
function setSetting(k,v) { run('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)',[k,String(v??'')]); }

// ── Schema ─────────────────────────────────────────────────────────────────────
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);

  CREATE TABLE IF NOT EXISTS branches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL, address TEXT, phone TEXT,
    active INTEGER DEFAULT 1, created_at TEXT DEFAULT(datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    name TEXT NOT NULL,
    role TEXT DEFAULT 'cashier',
    permissions TEXT DEFAULT '{}',
    avatar TEXT, active INTEGER DEFAULT 1,
    branch_id INTEGER DEFAULT 1,
    created_at TEXT DEFAULT(datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id TEXT UNIQUE,
    name TEXT NOT NULL,
    category TEXT,
    kitchen_section TEXT DEFAULT 'main',
    active INTEGER DEFAULT 1,
    description TEXT, image TEXT,
    sort_order INTEGER DEFAULT 0,
    created_at TEXT DEFAULT(datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS sizes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id TEXT,
    size_name TEXT NOT NULL,
    price REAL NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL, phone TEXT UNIQUE,
    address TEXT, notes TEXT,
    total_orders INTEGER DEFAULT 0,
    total_spent REAL DEFAULT 0,
    loyalty_points INTEGER DEFAULT 0,
    loyalty_tier TEXT DEFAULT 'regular',
    is_vip INTEGER DEFAULT 0,
    special_discount REAL DEFAULT 0,
    special_discount_type TEXT DEFAULT 'value',
    created_at TEXT DEFAULT(datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS customer_transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_id INTEGER, order_id INTEGER,
    order_number TEXT, amount REAL DEFAULT 0,
    points_earned INTEGER DEFAULT 0,
    points_used INTEGER DEFAULT 0,
    type TEXT DEFAULT 'purchase', notes TEXT,
    created_at TEXT DEFAULT(datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS offers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL, description TEXT,
    offer_type TEXT DEFAULT 'bundle',
    discount_type TEXT DEFAULT 'fixed',
    discount_value REAL DEFAULT 0,
    final_price REAL, min_order REAL DEFAULT 0,
    active INTEGER DEFAULT 1,
    start_date TEXT, end_date TEXT,
    for_vip_only INTEGER DEFAULT 0,
    usage_limit INTEGER DEFAULT 0,
    usage_count INTEGER DEFAULT 0,
    created_at TEXT DEFAULT(datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS offer_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    offer_id INTEGER, product_id TEXT,
    product_name TEXT, size_name TEXT,
    quantity INTEGER DEFAULT 1, unit_price REAL DEFAULT 0,
    FOREIGN KEY(offer_id) REFERENCES offers(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    amount REAL NOT NULL,
    category TEXT NOT NULL,
    expense_type TEXT DEFAULT 'variable',
    description TEXT, reference TEXT,
    paid_by TEXT, shift_id INTEGER,
    user_id INTEGER, user_name TEXT,
    created_at TEXT DEFAULT(datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS fixed_expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    amount REAL NOT NULL,
    category TEXT DEFAULT 'ثابت',
    frequency TEXT DEFAULT 'monthly',
    active INTEGER DEFAULT 1,
    notes TEXT,
    created_at TEXT DEFAULT(datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS shifts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER, branch_id INTEGER DEFAULT 1,
    opened_at TEXT DEFAULT(datetime('now')),
    closed_at TEXT,
    opening_cash REAL DEFAULT 0,
    closing_cash REAL DEFAULT 0,
    total_sales REAL DEFAULT 0,
    total_expenses REAL DEFAULT 0,
    orders_count INTEGER DEFAULT 0,
    status TEXT DEFAULT 'open'
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_number TEXT UNIQUE,
    order_type TEXT DEFAULT 'dine_in',
    status TEXT DEFAULT 'pending',
    subtotal REAL DEFAULT 0, tax REAL DEFAULT 0,
    discount REAL DEFAULT 0, discount_type TEXT DEFAULT 'value',
    offer_id INTEGER, offer_name TEXT,
    total REAL DEFAULT 0,
    payment_method TEXT DEFAULT 'cash',
    paid_amount REAL DEFAULT 0, change_amount REAL DEFAULT 0,
    customer_id INTEGER, customer_name TEXT,
    customer_phone TEXT, customer_address TEXT,
    driver_name TEXT, table_number TEXT,
    cashier_id INTEGER, cashier_name TEXT,
    shift_id INTEGER, branch_id INTEGER DEFAULT 1,
    notes TEXT, printed INTEGER DEFAULT 0,
    created_at TEXT DEFAULT(datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER, product_id TEXT,
    product_name TEXT, size_name TEXT,
    price REAL, quantity INTEGER DEFAULT 1,
    kitchen_section TEXT, notes TEXT
  );

  CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER, user_name TEXT,
    action TEXT NOT NULL, entity TEXT,
    entity_id TEXT, before_val TEXT, after_val TEXT,
    created_at TEXT DEFAULT(datetime('now'))
  );
`;

// Safe migrations
const MIGRATIONS = [
  "ALTER TABLE users      ADD COLUMN permissions TEXT DEFAULT '{}'",
  "ALTER TABLE customers  ADD COLUMN total_spent REAL DEFAULT 0",
  "ALTER TABLE customers  ADD COLUMN loyalty_points INTEGER DEFAULT 0",
  "ALTER TABLE customers  ADD COLUMN loyalty_tier TEXT DEFAULT 'regular'",
  "ALTER TABLE customers  ADD COLUMN is_vip INTEGER DEFAULT 0",
  "ALTER TABLE customers  ADD COLUMN special_discount REAL DEFAULT 0",
  "ALTER TABLE customers  ADD COLUMN special_discount_type TEXT DEFAULT 'value'",
  "ALTER TABLE orders     ADD COLUMN offer_id INTEGER",
  "ALTER TABLE orders     ADD COLUMN offer_name TEXT",
  "ALTER TABLE shifts     ADD COLUMN total_expenses REAL DEFAULT 0",
  "ALTER TABLE expenses   ADD COLUMN expense_type TEXT DEFAULT 'variable'",
];

// Default settings
const DEFAULTS = {
  brand_name:'Spark Restaurant', owner_name:'', phone:'', phone2:'',
  address:'', tax_number:'', tax_rate:'0',
  receipt_footer_1:'شكراً لزيارتكم ❤️', receipt_footer_2:'نسعد بخدمتكم دائماً',
  receipt_footer:'شكراً لزيارتكم ❤️\nنسعد بخدمتكم دائماً',
  logo_enabled:'0', logo_path:'', logo_position:'center', logo_size:'medium',
  qr_enabled:'0', qr_content:'order_id', qr_url:'',
  order_prefix:'A', order_counter:'0', daily_reset:'1', last_reset_date:'',
  printer_width:'80', printer_name:'', auto_print:'0',
  cash_drawer:'0', cash_drawer_auto:'0',
  currency:'EGP', currency_symbol:'ج.م',
  lang:'ar', theme:'dark', performance_mode:'0',
  tax_inclusive:'0', require_shift:'0',
  allow_discount:'1', max_discount:'100',
  backup_enabled:'1', backup_frequency:'daily',
  loyalty_enabled:'1', loyalty_rate:'10',
  loyalty_min_redeem:'100', loyalty_redeem_value:'1',
  vip_min_spent:'500', vip_min_orders:'20',
  tables_data:'[]', kitchen_print:'1',
  branding_enabled:'1', sound_enabled:'1',
  shift_close_pin:'',
  expense_categories:'إيجار,رواتب,مواد خام,كهرباء,غاز,مياه,صيانة,تسويق,نقل,أخرى',
};

async function initDb() {
  ensureDir(path.dirname(DB_PATH));
  const SQL = await initSqlJs();
  db = fs.existsSync(DB_PATH)
    ? new SQL.Database(fs.readFileSync(DB_PATH))
    : new SQL.Database();
  db.run('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  for (const m of MIGRATIONS) { try { db.run(m); } catch(e){} }

  // Seed branch
  if (!queryOne("SELECT id FROM branches WHERE id=1"))
    run("INSERT INTO branches(id,name) VALUES(1,'الفرع الرئيسي')");

  // Seed owner + admin (Owner role = unrestricted)
  const bcrypt = require('bcryptjs');
  const OWNER_PERMS = JSON.stringify({ all: true, owner: true });
  const ADMIN_PERMS = JSON.stringify({ all: true });

  if (!queryOne("SELECT id FROM users WHERE username='owner'"))
    run("INSERT INTO users(username,password,name,role,permissions) VALUES(?,?,?,?,?)",
      [bcrypt.hashSync('owner123',8), 'صاحب المطعم', 'owner', OWNER_PERMS]);

  if (!queryOne("SELECT id FROM users WHERE username='admin'"))
    run("INSERT INTO users(username,password,name,role,permissions) VALUES(?,?,?,?,?)",
      [bcrypt.hashSync('admin123',8), 'المدير', 'admin', ADMIN_PERMS]);

  // Default settings
  for (const [k,v] of Object.entries(DEFAULTS))
    db.run('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)',[k,v]);

  saveDb();
  startAutoSave();
  logInfo(`Ready: ${DB_PATH}`);
}

// ── Order number ───────────────────────────────────────────────────────────────
function generateOrderNumber() {
  const prefix = getSetting('order_prefix') || 'A';
  const today  = new Date().toISOString().slice(0,10);
  let counter  = parseInt(getSetting('order_counter') || '0');
  if (getSetting('daily_reset') === '1' && getSetting('last_reset_date') !== today) {
    counter = 0; setSetting('last_reset_date', today);
  }
  setSetting('order_counter', ++counter);
  saveDb();
  return `${prefix}-${String(counter).padStart(3,'0')}`;
}

// ── Audit log ──────────────────────────────────────────────────────────────────
function auditLog(userId, userName, action, entity='', entityId='', before=null, after=null) {
  try {
    run('INSERT INTO audit_log(user_id,user_name,action,entity,entity_id,before_val,after_val) VALUES(?,?,?,?,?,?,?)',
      [userId||null, userName||null, action, entity, String(entityId||''),
       before ? JSON.stringify(before) : null,
       after  ? JSON.stringify(after)  : null]);
  } catch(e) {}
}

process.on('SIGTERM', () => { saveDb(); process.exit(0); });
process.on('SIGINT',  () => { saveDb(); process.exit(0); });
process.on('exit',    () => { try { saveDb(); } catch(e){} });

module.exports = {
  initDb, query, queryOne, run,
  getSetting, setSetting, saveDb, markDirty,
  generateOrderNumber, auditLog, autoBackup,
};
