# عقد تطبيق ممثل المديرية — الإصدار 1 (2026-12-16)

هذا تحديث محدود للمنصة التجريبية، لا يغير Firebase أو روابط Apps Script أو DriveSync أو الصلاحيات السابقة. لا يستخدم مع بيانات حقيقية لأن قواعد RTDB الحالية مفتوحة. رمز الجلسة يعطي نطاقًا للجسر وليس حمايةً لقاعدة البيانات نفسها.

## التفعيل
مكتب الجمعيات يبرمج الجمعية ويعين ممثلاً معتمداً. يُولّد رمز 32 حرفاً hex عشوائياً، ويحفظ SHA-256 فقط في `associatech_dz_clubs/{assocId}/dossiers` في `repSession`. يُرسل للممثل رمز الجلسة مع معرف الجمعية والملف والولاية والدورة، وليس رمز حسابه. زر «إرسال / تجديد رمز جلسة الممثل» يعالج الملفات المبرمجة سابقاً، ويُلغي الاعتماد السابق عند تجديد الرمز أو تعديل الموعد. رمز صالح حتى يومين بعد تاريخ الجلسة (على الأقل 24 ساعة بعد الإصدار)، وجهاز واحد لكل رمز.

جميع الطلبات التالية POST JSON UTF-8 `Content-Type: text/plain;charset=utf-8` إلى **staticBridgeUrl في js/config.js** (نفس /exec). المعرف العام للتجربة من config.js. لا تستعمله كرمز حساب أو تفويض جلسة.

```json
{"action":"repMobile","operation":"activateSession","demoKey":"ATDZ-PAGES-DEMO-V1","wilaya":"04","assocId":"<actual-id>","dossierId":"<actual-id>","repId":"<actual-id>","repCode":"<existing-rep-account-code>","sessionCode":"<32 uppercase hex characters>","deviceId":"<stable-installation-id>"}
```

الجواب `{ok:true, grant, expiresAt, bundle}`. الحزمة: contractVersion=1، rulesVersion=ATDZ-2026-12-16-Q2، sessionId، dossierId، assocId، wilaya، repId، repName، assocName، type، convocationRound، heldAt، time، place، status، members (id/name/position/category/paid)، agenda (id/title)، approvedCandidates (id/name/position)، ageAppealLocked، rules، expiresAt، isDemo:false. معرف العضو M-1 حسب لقطة ترتيب قائمة الأعضاء، لا تتغير أثناء الجلسة. لا تتضمن الحزمة الصور أو NIN أو البريد أو بيانات الحساب. يحفظ التطبيق grant بشكل خاص (Keystore) وdeviceId، ويعيد استخدامهما. إذا تغيرت القواعد أو القائمة أو الموعد أو التكليف أو سُحب الرمز، يُرفض الإرسال وتُراجع المسودة. الاتصال مطلوب أول مرة. في الوضع registered تبقى المسارات القديمة دون تغيير؛ المسار الجديد معطل.

## الملفات الدائمة في جلسة تجريبية مبرمجة
كل طلب تالٍ يحمل `action:"repMobile",demoKey,grant,deviceId,operation`.
- uploadRepAttachment : fileId محلي ثابت (ASCII)، fileName، mimeType (PDF/JPEG/PNG/TXT)، dataBase64 (حد 700KiB). النتيجة ok/fileId/driveId/url/mailSent:false. fileId النهائي من الخادم، مختلف عن المحلي، ويحفظ في associatech_dz_files. الملفات في AssociaTech-DZ-Files. لا تُرسل رسائل بريد من عملية الرفع للممثل. أعد نفس معرف الملف والمحتوى عند إعادة المحاولة.
- retrieveRepAttachment : fileId النهائي. الجواب ok/id/name/mime/data/url. لا يمكن طلب معرف Drive عشوائي. الجسر العام القديم لا يتغير.
- submitFieldReport : report object. حقوله: sessionId، rulesVersion، convocationRound، documentKind (PV أو NO_QUORUM)، summary، reason عند نقص النصاب، attendanceSheet [{memberId,signed,arrivedAt,lateArrival}]، voteItems [{yes,no,abstain}] بترتيب جدول الأعمال، attachmentRefs [{fileId,driveId}]، startTime/endTime، openingNote/votingMethod/subscriptionFee/presidentName. لا ترفق صور الوجه أو البطاقة أو NIN. الخادم يعيد احتساب النصاب من الحضور المؤهل قبل المتأخرين؛ الدعوة الأولى 2/3 حسب إعدادات المركز (حد أدنى 1 عند صفر مؤهل)، الثانية 1. يعيد إنشاء تقرير ميداني غير معتمد في associatech_dz_field_reports/PV-{sessionId}. الجواب ok/reportId/reportStatus:"RECEIVED"/mailSent:false. نفس report بنفس ترتيب الحقول يعيد duplicate:true؛ اختلافه يرفض. لا يكتب التطبيق ملف النادي أو الأرشيف مباشرة. المفتشية تعتمد وترسل PDF كالسابق. تقرير متأخر لا يغير الدورة النشطة؛ إذا تعارضت الحالة يجب مراجعتها. لا تُحذف نتائج غير معتمدة بعد استلامها الدائم تلقائيًا.

## Admin التجريبي غير الدائم
يحتاج grant صالحاً لجلسة اختبار مبرمجة؛ ليس دور مسؤول نظام.
- listDemoScenarios : ست حالات اصطناعية (عادية/استثنائية/انتخابية/ثانية/طعن/نصاب ناقص).
- getDemoScenario : scenarioId؛ جواب ok/bundle مع isDemo:true. التطبيق يختار صراحة.
- validateDemoDelivery : runId يبدأ TEST-، report JSON اصطناعي (≤24000 حرف)، fileId/fileName/mimeType/dataBase64. يكتب تقرير JSON في عقدة مؤقتة associatech_dz/rep_test_runs، ينقل الملف إلى مجلد AssociaTech-DZ-Rep-Tests، يقرأهما ويقارن محتواهما، ثم يحذف السجل المؤقت وينقل الملف لسلة Drive؛ الجواب ok/runId/reportReceived/fileVerified/temporary. لا يكتب الملفات أو التقارير في الأرشيف الدائم ولا يرسل البريد. لا تستخدم submitFieldReport أو uploadRepAttachment في Admin.
- قبل تفعيل الاختبار المؤقت: **المالك يشغل installRepTestCleanup مرة واحدة من محرر Apps Script** (يشغّل cleanupRepTests تلقائياً كل ساعة). لا تُعطّل هذه الحماية؛ عند غيابها يرجع REP_TEST_CLEANUP_REQUIRED. التنظيف يقتصر على العقدة والمجلد المخصصين، وعلى الاعتمادات المنتهية. الملفات في سلة المهملات قابلة للاسترجاع وفق سياسة Drive. لا تمس الوثائق القديمة.

## الأخطاء
REP_CODE_INVALID، REP_DEVICE_BOUND، REP_ASSIGNMENT_UNAVAILABLE، REP_SESSION_CHANGED، REP_APPEAL_LOCKED، REP_NOT_APPROVED، REP_GRANT_REQUIRED/EXPIRED: وقف العملية وأظهر السبب، دون تبديل الأدوار.
REP_QUORUM_INVALID / REP_VOTES_INVALID / REP_FILE_INVALID / REP_ATTACHMENT_INVALID: مراجعة البيانات محلياً.
REP_FILE_CONFLICT / REP_REPORT_CONFLICT: لا تعاود بمعرف جديد؛ مراجعة.
REP_TEST_CLEANUP_REQUIRED: يحتاج تشغيل المالك.
DEMO_DAILY_LIMIT: انتظر الحصة؛ REP_FIREBASE_*: افحص الاتصال/التعارض. استعمل طابور WorkManager وفق البرومبت.
REP_DEMO_ONLY: لا تحاول تجاوز الوضع المسجل.

## النطاق والاختبارات
- node tests/demo-bridge.cjs; node tests/demo-client.cjs; node tests/rep-sync.cjs
- الاختبارات المحلية تحاكي Firebase وDrive وMailApp، ولا تدل على نشر أو اختبار حي.
- التفعيل والتخزين والمزامنة دون مصادقة قوية يقتصر على بيانات اصطناعية. التحقق الحيوي في Android محلي؛ يبقى تسجيل الممثل السابق كما هو. لا تغيّر قواعد RTDB الحالية.
- لا يوجد endpoint منفصل لأحداث الحضور/التصويت أو التسجيل في هذا الإصدار؛ يخزن Android الأحداث في Room ويرسل المحضر النهائي دفعة واحدة، ويحافظ على مسار التسجيل السابق. النتائج الانتخابية التفصيلية والتصويت على المناصب يجب مواءمتها مع التطبيق عند فحصه؛ تجميع نعم/لا/امتناع الحالي لا يحل محل نظام نتائج انتخابية كامل.
