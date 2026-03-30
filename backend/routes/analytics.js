if (process.env.NODE_PATH) require('module').globalPaths.push(process.env.NODE_PATH);
const router = require('express').Router();
const { query, queryOne, getSetting } = require('../db');
const { auth, requireRole } = require('../middleware/auth');

function safeNum(v) { return parseFloat(v) || 0; }

// ── Dashboard ──────────────────────────────────────────────────────────────────
router.get('/dashboard', auth, (req, res) => {
  try {
    const today = new Date().toISOString().slice(0,10);
    const month = new Date().toISOString().slice(0,7);
    const cur   = getSetting('currency_symbol') || 'ج.م';

    const todayOrders   = queryOne("SELECT COUNT(*) as cnt, COALESCE(SUM(total),0) as sales FROM orders WHERE date(created_at)=? AND status!='cancelled'",[today]) || {cnt:0,sales:0};
    const todayExpenses = queryOne("SELECT COALESCE(SUM(amount),0) as total FROM expenses WHERE date(created_at)=?",[today]) || {total:0};
    const monthSales    = queryOne("SELECT COALESCE(SUM(total),0) as total FROM orders WHERE strftime('%Y-%m',created_at)=? AND status!='cancelled'",[month]) || {total:0};
    const monthExpenses = queryOne("SELECT COALESCE(SUM(amount),0) as total FROM expenses WHERE strftime('%Y-%m',created_at)=?",[month]) || {total:0};
    const topProducts   = query("SELECT product_name, SUM(quantity) as qty, SUM(price*quantity) as rev FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE date(o.created_at)=? AND o.status!='cancelled' GROUP BY product_name ORDER BY qty DESC LIMIT 6",[today]);
    const hourly        = query("SELECT strftime('%H',created_at) as hr, COUNT(*) as cnt, COALESCE(SUM(total),0) as sales FROM orders WHERE date(created_at)=? AND status!='cancelled' GROUP BY hr ORDER BY hr",[today]);
    const weekSales     = query("SELECT date(created_at) as d, COALESCE(SUM(total),0) as s FROM orders WHERE date(created_at)>=date('now','-6 days') AND status!='cancelled' GROUP BY d ORDER BY d");
    const payBreakdown  = query("SELECT payment_method, COUNT(*) as cnt, SUM(total) as total FROM orders WHERE date(created_at)=? AND status!='cancelled' GROUP BY payment_method",[today]);
    const topCustomers  = query("SELECT name, phone, total_orders, total_spent FROM customers ORDER BY total_spent DESC LIMIT 5");
    const activeShift   = queryOne("SELECT * FROM shifts WHERE status='open' ORDER BY id DESC LIMIT 1");
    const newCusts      = queryOne("SELECT COUNT(*) as cnt FROM customers WHERE date(created_at)=?",[today]) || {cnt:0};

    res.json({
      today: {
        orders:   todayOrders.cnt,
        sales:    safeNum(todayOrders.sales),
        expenses: safeNum(todayExpenses.total),
        net:      safeNum(todayOrders.sales) - safeNum(todayExpenses.total),
      },
      month: {
        sales:    safeNum(monthSales.total),
        expenses: safeNum(monthExpenses.total),
        net:      safeNum(monthSales.total) - safeNum(monthExpenses.total),
      },
      topProducts, hourly, weekSales, payBreakdown,
      topCustomers, activeShift,
      newCustomers: newCusts.cnt,
      currency: cur,
    });
  } catch(e) {
    console.error('Dashboard error:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ── Owner Dashboard ────────────────────────────────────────────────────────────
router.get('/owner', auth, requireRole('owner','admin'), (req, res) => {
  try {
    const today = new Date().toISOString().slice(0,10);
    const month = new Date().toISOString().slice(0,7);
    const cur   = getSetting('currency_symbol') || 'ج.م';

    // Financial summary
    const todayFin  = queryOne("SELECT COALESCE(SUM(total),0) as sales, COUNT(*) as orders FROM orders WHERE date(created_at)=? AND status!='cancelled'",[today]) || {sales:0,orders:0};
    const todayExp  = queryOne("SELECT COALESCE(SUM(amount),0) as total FROM expenses WHERE date(created_at)=?",[today]) || {total:0};
    const monthFin  = queryOne("SELECT COALESCE(SUM(total),0) as sales, COUNT(*) as orders FROM orders WHERE strftime('%Y-%m',created_at)=? AND status!='cancelled'",[month]) || {sales:0,orders:0};
    const monthExp  = queryOne("SELECT COALESCE(SUM(amount),0) as total FROM expenses WHERE strftime('%Y-%m',created_at)=?",[month]) || {total:0};
    const fixedExp  = queryOne("SELECT COALESCE(SUM(amount),0) as total FROM fixed_expenses WHERE active=1 AND frequency='monthly'") || {total:0};
    const allTime   = queryOne("SELECT COALESCE(SUM(total),0) as sales, COUNT(*) as orders FROM orders WHERE status!='cancelled'") || {sales:0,orders:0};
    const allExp    = queryOne("SELECT COALESCE(SUM(amount),0) as total FROM expenses") || {total:0};

    // Top products all time
    const topProd = query("SELECT product_name, SUM(quantity) as qty, SUM(price*quantity) as rev FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE o.status!='cancelled' GROUP BY product_name ORDER BY rev DESC LIMIT 8");

    // Sales last 30 days
    const sales30 = query("SELECT date(created_at) as d, COALESCE(SUM(total),0) as s, COUNT(*) as cnt FROM orders WHERE date(created_at)>=date('now','-29 days') AND status!='cancelled' GROUP BY d ORDER BY d");

    // Expense breakdown (month)
    const expBreak = query("SELECT category, SUM(amount) as total FROM expenses WHERE strftime('%Y-%m',created_at)=? GROUP BY category ORDER BY total DESC",[month]);

    // Offers performance
    const offersPerf = query("SELECT o.name, o.usage_count, o.discount_value, o.offer_type FROM offers o ORDER BY o.usage_count DESC LIMIT 5");

    // Top customers
    const topCust = query("SELECT name, phone, total_orders, total_spent, loyalty_points, is_vip FROM customers ORDER BY total_spent DESC LIMIT 8");

    // Shift history (last 10)
    const shifts = query("SELECT * FROM shifts ORDER BY id DESC LIMIT 10");

    res.json({
      today: { sales:safeNum(todayFin.sales), orders:todayFin.orders, expenses:safeNum(todayExp.total), net:safeNum(todayFin.sales)-safeNum(todayExp.total) },
      month: { sales:safeNum(monthFin.sales), orders:monthFin.orders, expenses:safeNum(monthExp.total), fixed:safeNum(fixedExp.total), net:safeNum(monthFin.sales)-safeNum(monthExp.total)-safeNum(fixedExp.total) },
      allTime: { sales:safeNum(allTime.sales), orders:allTime.orders, expenses:safeNum(allExp.total), net:safeNum(allTime.sales)-safeNum(allExp.total) },
      topProducts: topProd, sales30, expBreakdown: expBreak,
      offersPerformance: offersPerf, topCustomers: topCust,
      shifts, currency: cur,
    });
  } catch(e) {
    console.error('Owner dashboard error:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ── Brain Mode ─────────────────────────────────────────────────────────────────
router.get('/brain', auth, (req, res) => {
  try {
    const today = new Date().toISOString().slice(0,10);
    const cur   = getSetting('currency_symbol') || 'ج.م';
    const insights = [];

    // Profit margin today
    const fin = queryOne("SELECT COALESCE(SUM(o.total),0) as sales FROM orders o WHERE date(o.created_at)=? AND o.status!='cancelled'",[today]) || {sales:0};
    const exp = queryOne("SELECT COALESCE(SUM(amount),0) as total FROM expenses WHERE date(created_at)=?",[today]) || {total:0};
    const margin = safeNum(fin.sales) > 0 ? ((safeNum(fin.sales)-safeNum(exp.total))/safeNum(fin.sales)*100) : null;
    if (margin !== null) {
      if (margin < 15) insights.push({type:'danger',icon:'🚨',title:'هامش ربح منخفض جداً',body:`هامش الربح اليوم ${margin.toFixed(1)}% فقط — راجع المصروفات أو اضبط الأسعار فوراً.`});
      else if (margin < 25) insights.push({type:'warning',icon:'⚠️',title:'هامش ربح متوسط',body:`هامش الربح ${margin.toFixed(1)}% — يمكن تحسينه بتقليل المصروفات المتغيرة.`});
      else insights.push({type:'success',icon:'✅',title:'هامش ربح ممتاز',body:`هامش الربح ${margin.toFixed(1)}% — استمر على هذا المستوى!`});
    }

    // Peak hour
    const bestHour = queryOne("SELECT strftime('%H',created_at) as hr, SUM(total) as s FROM orders WHERE date(created_at)=? AND status!='cancelled' GROUP BY hr ORDER BY s DESC LIMIT 1",[today]);
    if (bestHour) insights.push({type:'info',icon:'⏰',title:'ذروة المبيعات',body:`أعلى ساعة اليوم هي الساعة ${bestHour.hr}:00 بمبيعات ${safeNum(bestHour.s).toFixed(2)} ${cur}. ركّز على الخدمة في هذا الوقت.`});

    // Top product today
    const topProd = queryOne("SELECT product_name, SUM(quantity) as qty FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE date(o.created_at)=? AND o.status!='cancelled' GROUP BY product_name ORDER BY qty DESC LIMIT 1",[today]);
    if (topProd) insights.push({type:'info',icon:'🔥',title:'النجم اليوم',body:`"${topProd.product_name}" بلغ ${topProd.qty} وحدة — ابرزه في العروض وتأكد من توافره.`});

    // Slow products (last 7 days, ordered but less than 3)
    const slowProd = query("SELECT product_name, SUM(quantity) as qty FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE date(o.created_at)>=date('now','-7 days') AND o.status!='cancelled' GROUP BY product_name HAVING qty<3 ORDER BY qty LIMIT 3");
    if (slowProd.length) insights.push({type:'warning',icon:'🐢',title:'منتجات بطيئة المبيعات',body:`هذه المنتجات تحتاج تفعيل: ${slowProd.map(p=>p.product_name).join('، ')} — فكّر في عروض أو تخفيض سعر.`});

    // Unused offers
    const unusedOffers = query("SELECT name FROM offers WHERE active=1 AND usage_count=0 LIMIT 3");
    if (unusedOffers.length) insights.push({type:'warning',icon:'🎁',title:'عروض غير مستخدمة',body:`"${unusedOffers.map(o=>o.name).join('، ')}" — روّج لها أو عدّل شروطها.`});

    // VIP customers not ordering recently
    const vipInactive = query("SELECT name FROM customers WHERE is_vip=1 AND id NOT IN (SELECT DISTINCT customer_id FROM orders WHERE created_at>=date('now','-14 days') AND customer_id IS NOT NULL) LIMIT 3");
    if (vipInactive.length) insights.push({type:'warning',icon:'⭐',title:'VIP لم يزوروك مؤخراً',body:`${vipInactive.map(c=>c.name).join('، ')} لم يطلبوا منذ أسبوعين — أرسل لهم عرضاً خاصاً.`});

    // Week trend
    const weekAvg = queryOne("SELECT AVG(daily) as avg FROM (SELECT date(created_at) as d, SUM(total) as daily FROM orders WHERE date(created_at)>=date('now','-6 days') AND status!='cancelled' GROUP BY d)") || {avg:0};
    if (safeNum(fin.sales) > safeNum(weekAvg.avg)*1.3 && safeNum(fin.sales) > 0)
      insights.push({type:'success',icon:'📈',title:'يوم استثنائي!',body:`مبيعاتك اليوم أعلى بـ ${((safeNum(fin.sales)/safeNum(weekAvg.avg)-1)*100).toFixed(0)}% من معدل الأسبوع.`});
    else if (safeNum(fin.sales) < safeNum(weekAvg.avg)*0.5 && safeNum(fin.sales) > 0)
      insights.push({type:'warning',icon:'📉',title:'مبيعات أقل من المعتاد',body:`اليوم ${((1-safeNum(fin.sales)/safeNum(weekAvg.avg))*100).toFixed(0)}% أقل من المعدل. تحقق من السبب.`});

    // High expenses today
    if (safeNum(exp.total) > safeNum(fin.sales)*0.4 && safeNum(fin.sales) > 0)
      insights.push({type:'danger',icon:'💸',title:'مصروفات مرتفعة',body:`المصروفات اليوم ${(safeNum(exp.total)/safeNum(fin.sales)*100).toFixed(0)}% من المبيعات — راجعها.`});

    if (!insights.length) insights.push({type:'info',icon:'😴',title:'لا توجد بيانات كافية اليوم',body:'ابدأ تسجيل الطلبات والمصروفات لتظهر التحليلات الذكية.'});

    res.json({ insights, generated_at: new Date().toISOString(), currency: cur });
  } catch(e) {
    console.error('Brain error:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ── Audit Log ──────────────────────────────────────────────────────────────────
router.get('/audit', auth, requireRole('admin','manager','owner'), (req, res) => {
  try {
    const { limit: lim=100, user_id, action } = req.query;
    let sql = 'SELECT * FROM audit_log';
    const p = [], w = [];
    if (user_id) { w.push('user_id=?'); p.push(user_id); }
    if (action)  { w.push('action LIKE ?'); p.push(`%${action}%`); }
    if (w.length) sql += ' WHERE ' + w.join(' AND ');
    sql += ' ORDER BY created_at DESC LIMIT ?';
    p.push(parseInt(lim));
    res.json(query(sql, p));
  } catch(e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
