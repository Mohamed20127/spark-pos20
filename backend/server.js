if (process.env.NODE_PATH) require('module').globalPaths.push(process.env.NODE_PATH);

const express  = require('express');
const cors     = require('cors');
const path     = require('path');
const fs       = require('fs');
const { initDb, autoBackup } = require('./db');

const PORT         = parseInt(process.env.PORT || '3715');
const UPLOADS_PATH = process.env.UPLOADS_PATH || path.join(__dirname,'../uploads');
const LOGS_PATH    = process.env.LOGS_PATH    || path.join(__dirname,'../logs');

// Ensure dirs
[UPLOADS_PATH, LOGS_PATH].forEach(d => { try { if(!fs.existsSync(d)) fs.mkdirSync(d,{recursive:true}); } catch(e){} });

function createApp() {
  const app = express();
  app.disable('x-powered-by');

  app.use(cors({
    origin(origin, cb) {
      // Allow file:// (packaged Electron), localhost, 127.0.0.1
      if (!origin || origin==='null' || /^https?:\/\/(127\.0\.0\.1|localhost)/.test(origin) || origin.startsWith('file://'))
        return cb(null, true);
      cb(null, false);
    },
    credentials: true,
  }));

  app.use(express.json({ limit:'10mb', strict:false }));
  app.use(express.urlencoded({ extended:true }));
  app.use('/uploads', express.static(UPLOADS_PATH));

  // Request logging
  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      const ms = Date.now() - start;
      if (res.statusCode >= 400)
        console.error(`[API] ${req.method} ${req.path} ${res.statusCode} ${ms}ms`);
    });
    next();
  });

  // Routes
  app.use('/api/auth',      require('./routes/auth'));
  app.use('/api/products',  require('./routes/products'));
  app.use('/api/orders',    require('./routes/orders'));
  app.use('/api/shifts',    require('./routes/shifts'));
  app.use('/api/customers', require('./routes/customers'));
  app.use('/api/offers',    require('./routes/offers'));
  app.use('/api/expenses',  require('./routes/expenses'));
  app.use('/api/analytics', require('./routes/analytics'));
  app.use('/api/settings',  require('./routes/settings'));

  app.get('/api/health', (req, res) => res.json({ ok:true, version:'2.1.0', ts:Date.now() }));

  // Global error handler — always return JSON, never crash
  app.use((err, req, res, next) => {
    console.error('[API Error]', err.stack || err.message);
    res.status(err.status||500).json({ error: err.message || 'خطأ داخلي في الخادم' });
  });

  return app;
}

async function start() {
  await initDb();
  const app = createApp();
  app.listen(PORT, '127.0.0.1', () => {
    console.log(`SPARK_READY on port ${PORT}`);
  });

  // Scheduled daily backup at midnight
  setInterval(() => {
    const now = new Date();
    if (now.getHours() === 0 && now.getMinutes() === 0) {
      try { autoBackup('daily'); } catch(e) {}
    }
  }, 60 * 1000); // check every minute
}

start().catch(err => {
  console.error('SPARK_FATAL:', err.stack || err.message);
  process.exit(1);
});
