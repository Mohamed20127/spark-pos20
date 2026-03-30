# ⚡ Spark POS v2.0

## الجديد في v2.0
- ✅ نظام تسجيل دخول (Admin/Manager/Cashier)
- ✅ Order Line Bar - شريط الطلبات النشطة في الأعلى
- ✅ داشبورد مع إحصائيات ورسوم بيانية
- ✅ إدارة كاملة للمنتجات (إضافة/تعديل/حذف)
- ✅ خصم بالقيمة أو النسبة
- ✅ دعم طرق دفع متعددة (كاش/كارت/مختلط)
- ✅ حساب الفكة التلقائي
- ✅ إدارة المستخدمين والصلاحيات
- ✅ Light/Dark mode
- ✅ Performance Mode (للأجهزة الضعيفة)
- ✅ نسخ احتياطي تلقائي
- ✅ إعادة ضبط البيانات (انتقائي)
- ✅ Backend مقسّم على routes/controllers
- ✅ JWT Authentication
- ✅ تحديث أوتوماتيكي لشريط الطلبات

## بيانات الدخول الافتراضية
- **المستخدم:** admin
- **كلمة المرور:** admin123

## البناء
1. تثبيت Node.js من nodejs.org
2. دوبل كليك على BUILD.bat
3. الملف في dist\

## الهيكل
```
spark-pos-v2/
├── electron/        # Electron main process
├── backend/
│   ├── routes/      # API routes
│   ├── middleware/  # Auth middleware
│   ├── db.js        # SQLite (sql.js)
│   └── server.js    # Express server
├── renderer/        # Frontend (single HTML)
├── config/          # App config
└── assets/          # Icons
```
