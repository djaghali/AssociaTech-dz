# نقطة استعادة ما قبل تعديلات المسار الأول (AssociaTech-DZ)

- **الفرع الاحتياطي المحلي**: `restore-2027-01-02-426edb2`
- **الالتزام المرجعي (Commit SHA)**: `426edb2ad26c11aa671436fa628d42902d1b1166`
- **رسالة الالتزام المرجعي**: `Keep queued operations and acknowledge file metadata in resumable RTDB batches`
- **حالة الاختبارات قبل التعديل**: `28 / 28 PASS` (`for test in tests/*.cjs; do node "$test" || exit 1; done`)

## نطاق تعديلات المسار الأول
1. حذف الأصول غير المستخدمة في `assets/`:
   - `assets/tricolor-logo.png` (1,002 KB)
   - `assets/logo.jpg` (477 KB)
   - `assets/logo-associatech-dz.jpg` (217 KB)
2. تنظيف روابط المعاينة والتنزيل المؤقتة (`URL.revokeObjectURL`) في `js/email-bridge.js`.
3. إصلاح تضارب السمة `hidden` مع عرض `.at-identity` في `index.html` و`css/styles.css` (مع الحفاظ على إخفائها في الطباعة والوضع الاحتياطي).
4. إضافة نافذة تأكيد مخصصة `UI.confirmModal` في `js/ui-core.js` واستخدامها في `js/health.js` بدل `window.confirm` (مع إبقاء التوافق مع اختبارات الوحدة).
5. إضافة فحص توافق إصدار الواجهة مع جسر Apps Script (`expectedBridgeBuild: "ATDZ-health-1"`) في `js/config.js` و`js/health.js`.
6. إضافة خطوة تشغيل اختبارات `tests/*.cjs` في `.github/workflows/pages.yml` قبل النشر إلى GitHub Pages.

> لا تشمل هذه التعديلات `apps-script/Code.gs` أو `database.rules.json` أو بنية المزامنة في Firebase، ولا تُفعّل PWA.

## كيفية الاستعادة في حال فشل التعديلات

### 1) باستخدام سكربت الاستعادة المرفق (الأسهل والأأمن)
```bash
# معاينة التغييرات مقارنة بنقطة الاستعادة فقط
./restore-track1.sh --check

# استعادة جميع الملفات (بما فيها الصور المحذوفة) دون حذف تاريخ Git
./restore-track1.sh

# أو إعادة ضبط كاملة للفرع الحالي إلى الالتزام الأصلي (يتطلب كتابة RESTORE)
./restore-track1.sh --hard
```

### 2) يدوياً عبر Git
```bash
# استعادة كل الملفات المتتبعة من نقطة الاستعادة
git checkout restore-2027-01-02-426edb2 -- .

# أو استعادة ملف واحد فقط، مثلاً:
git checkout restore-2027-01-02-426edb2 -- assets/tricolor-logo.png
```

### 3) التحقق بعد الاستعادة
```bash
git status
for test in tests/*.cjs; do node "$test" || exit 1; done
```

> **تنبيه**: الفرع الاحتياطي محلي فقط في هذا المستودع. إذا أردت حفظه على GitHub يمكنك رفعه لاحقاً يدوياً عبر `git push origin restore-2027-01-02-426edb2`.
