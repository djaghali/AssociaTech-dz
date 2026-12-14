# AssociaTech-DZ — البوابة الرقمية الموحدة (النسخة المهيكلة والقابلة للتخصيص)

منصة رقمية لتسيير ومراقبة الجمعيات الرياضية والجمعيات العامة (`AGO`, `AGEx`, `AGE`) وفق مبدأ **الفصل بين المهام (Separation of Duties)**.

## هيكل المشروع
- `index.html`: الهيكل الدلالي وتحميل الوحدات وتهيئة Firebase Realtime Database.
- `css/styles.css`: منظومة التصميم المتجاوب ودعم الطباعة والتقويم.
- `js/config.js`: الثوابت الوطنية، الوثائق الست، وأنواع العضوية وإعدادات Firebase Realtime Database (`associatech-dz-djf`).
- `js/permissions.js`: **محرك الصلاحيات والإعدادات الديناميكي** (قابل للتعديل من واجهة الإدارة المركزية وحفظه في Realtime Database).
- `js/seed.js`: بيانات تجريبية أولية لاختبار كل الأدوار والحالات (بما فيها قفل الطعن الانتخابي ورصد تعدد العهدات).
- `js/state.js`: حساب النصاب القانوني (`⌈2/3⌉` باستثناء الحاضرين دون تصويت)، قفل الجمعية الانتخابية، ورصد تعدد العهدات (`NIN`).
- `js/firebase-sync.js`: المزامنة اللحظية (`onValue`) والعمل الهجين (`LocalStorage`) والأرشفة والتنظيف باستخدام Firebase Realtime Database.
- `js/email-bridge.js`: جسر البريد ثنائي الاتجاه (دعم `[CAND:رقم_الملف]` و`[APPEAL:رقم_الملف]` وحد 700 كيلوبايت للملف).
- `js/ui-core.js`, `js/workflows.js`, `js/pages.js`, `js/admin-pages.js`, `js/app.js`: مسارات العمل والواجهات.
- `database.rules.json`: قواعد الأمان والفهارس (`.indexOn`) الخاصة بقاعدة البيانات اللحظية Firebase Realtime Database.
- `apps-script/Code.gs`: كود جسر البريد الإلكتروني وGoogle Drive جاهز للنشر في Google Apps Script.
- `apps-script/DriveSync.gs`: واجهة نسخ احتياطي منفصلة إلى Google Drive، محمية بحساب المالك ولا تستبدل بيانات Firebase تلقائياً.

## رموز الدخول التجريبية
- `ADMIN-2026` — اختبار شامل (Admin)
- `MIN-2026-9999` — وزير الرياضة (رقابة عليا للقراءة فقط)
- `MJS-2026-1111` — الإدارة المركزية لوزارة الرياضة
- `DIR-04-7777` — مدير الشباب والرياضة لولاية أم البواقي
- `DJS-04-8821` — مكتب الجمعيات لولاية أم البواقي
- `INS-04-5555` — المفتشية لولاية أم البواقي

## النشر على GitHub Pages وFirebase
1. ارفع محتويات المشروع إلى مستودع GitHub الخاص بك وفعّل **GitHub Pages** من إعدادات المستودع (Settings -> Pages -> Main branch).
2. في Firebase Console → Realtime Database → Rules، أضف فهرس `wilaya` إلى قواعد `associatech_dz_clubs` الحالية، مع الحفاظ على قواعد القراءة والكتابة القائمة. يتضمن `database.rules.json` في المستودع الفهرس المطلوب. Firestore غير مستخدم حالياً.
3. انشر `apps-script/Code.gs` كـ **Web App** في Google Apps Script ثم ضع الرابط في تبويب الإعدادات والربط داخل المنصة (أو في `js/config.js`). يستخدم توجيه الاختبار بريداً منفصلاً لكل فئة، بينما تصل الإشعارات المركزية إلى `djaghalifateh@gmail.com`.
4. أنشئ مشروع Apps Script منفصلاً للنسخ الاحتياطي، وانسخ إليه `apps-script/DriveSync.gs`. انشره كتطبيق ويب مع **Execute as: User accessing the web app** و **Who has access: Only myself**، وامنحه أذونات Google Drive. أضف رابط `/exec` الناتج في حقل النسخ الاحتياطي داخل إعدادات الربط. تتيح المنصة إنشاء نسخة Drive وتنزيلها فقط؛ لا تستعيدها تلقائياً إلى Firebase.

> **ملاحظة أمنية للإنتاج الفعلي:** التحقق الحالي برمز الدخول يتم في المتصفح ومناسب لبيانات الاختبار والتظاهر على GitHub. قبل التشغيل الفعلي ببيانات رسمية، يمكن ربط المصادقة بـ **Firebase Authentication** وتقييد قواعد `database.rules.json` بـ `auth != null`.