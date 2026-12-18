# عقد تطبيق ممثل المديرية — الإصدار 2 (2026-12-16) — عقد Q3

هذا تحديث محدود للمنصة التجريبية، لا يغير Firebase أو روابط Apps Script أو DriveSync أو الصلاحيات السابقة. لا يستخدم مع بيانات حقيقية لأن قواعد RTDB الحالية مفتوحة. رمز الجلسة يعطي نطاقًا للجسر وليس حمايةً لقاعدة البيانات نفسها.

## التفعيل
مكتب الجمعيات يبرمج الجمعية ويعين ممثلاً معتمداً. يُولّد رمز 32 حرفاً hex عشوائياً، ويحفظ SHA-256 فقط في `associatech_dz_clubs/{assocId}/dossiers` في `repSession`. يُرسل للممثل رمز الجلسة مع معرف الجمعية والملف والولاية والدورة، وليس رمز حسابه. زر «إرسال / تجديد رمز جلسة الممثل» يعالج الملفات المبرمجة سابقاً، ويُلغي الاعتماد السابق عند تجديد الرمز أو تعديل الموعد. رمز صالح حتى يومين بعد تاريخ الجلسة (على الأقل 24 ساعة بعد الإصدار)، وجهاز واحد لكل رمز.

جميع الطلبات التالية POST JSON UTF-8 `Content-Type: text/plain;charset=utf-8` إلى **staticBridgeUrl في js/config.js** (نفس /exec). المعرف العام للتجربة من config.js. لا تستعمله كرمز حساب أو تفويض جلسة.

```json
{"action":"repMobile","operation":"activateSession","demoKey":"ATDZ-PAGES-DEMO-V1","wilaya":"04","assocId":"<actual-id>","dossierId":"<actual-id>","repId":"<actual-id>","repCode":"<existing-rep-account-code>","sessionCode":"<32 uppercase hex characters>","deviceId":"<stable-installation-id>"}
```

الجواب `{ok:true, grant, expiresAt, bundle}`. الحزمة: contractVersion=2، rulesVersion=ATDZ-2026-12-16-Q3، sessionId، dossierId، assocId، wilaya، repId، repName، assocName، type، convocationRound، heldAt، time، place، status، members (id/name/position/category/paid)، agenda (id/title/kind/executiveAllowed/candidates/seats)، approvedCandidates (id/name/candidateGroup)، ageAppealLocked، rules، expiresAt، isDemo:false. معرف العضو M-1 حسب لقطة ترتيب قائمة الأعضاء، لا تتغير أثناء الجلسة. لا تتضمن الحزمة الصور أو NIN أو البريد أو بيانات الحساب. يحفظ التطبيق grant بشكل خاص (Keystore) وdeviceId، ويعيد استخدامهما. إذا تغيرت القواعد أو القائمة أو الموعد أو التكليف أو سُحب الرمز، يُرفض الإرسال وتُراجع المسودة. الاتصال مطلوب أول مرة. في الوضع registered تبقى المسارات القديمة دون تغيير؛ المسار الجديد معطل.

## الملفات الدائمة في جلسة تجريبية مبرمجة
كل طلب تالٍ يحمل `action:"repMobile",demoKey,grant,deviceId,operation`.
- uploadRepAttachment : fileId محلي ثابت (ASCII)، fileName، mimeType (PDF/JPEG/PNG/TXT)، dataBase64 (حد 700KiB). النتيجة ok/fileId/driveId/url/mailSent:false. fileId النهائي من الخادم، مختلف عن المحلي، ويحفظ في associatech_dz_files. الملفات في AssociaTech-DZ-Files. لا تُرسل رسائل بريد من عملية الرفع للممثل. أعد نفس معرف الملف والمحتوى عند إعادة المحاولة.
- retrieveRepAttachment : fileId النهائي. الجواب ok/id/name/mime/data/url. لا يمكن طلب معرف Drive عشوائي. الجسر العام القديم لا يتغير.
- submitFieldReport : report object. حقوله: sessionId، rulesVersion، convocationRound، documentKind (PV أو NO_QUORUM)، summary، reason عند نقص النصاب، attendanceSheet [{memberId,signed,arrivedAt,lateArrival}]، voteItems [{yes,no,abstain}] بترتيب البنود YES_NO_ABSTAIN فقط، electionResults [{ballotId,rounds:[{ballotsCast,blank,candidateVotes:[{candidateId,votes}]}]}]، attachmentRefs [{fileId,driveId}]، startTime/endTime، openingNote/votingMethod/subscriptionFee/presidentName. لا ترفق صور الوجه أو البطاقة أو NIN. الخادم يعيد احتساب النصاب من الحضور المؤهل قبل المتأخرين؛ الدعوة الأولى 2/3 حسب إعدادات المركز (حد أدنى 1 عند صفر مؤهل)، الثانية 1. يعيد إنشاء تقرير ميداني غير معتمد في associatech_dz_field_reports/PV-{sessionId}. الجواب ok/reportId/reportStatus:"RECEIVED"/mailSent:false. نفس report بنفس ترتيب الحقول يعيد duplicate:true؛ اختلافه يرفض. لا يكتب التطبيق ملف النادي أو الأرشيف مباشرة. المفتشية تعتمد وترسل PDF كالسابق. تقرير متأخر لا يغير الدورة النشطة؛ إذا تعارضت الحالة يجب مراجعتها. لا تُحذف نتائج غير معتمدة بعد استلامها الدائم تلقائيًا.

## Admin التجريبي غير الدائم
يحتاج grant صالحاً لجلسة اختبار مبرمجة؛ ليس دور مسؤول نظام.
- listDemoScenarios : 18 حالة اصطناعية: الست السابقة بالمعرفات DEMO-1..6، إضافة إلى تعادل الرئاسة والمكتب، محافظ الحسابات، صفر مسدد، أهلية المكتب، الحضور المتأخر، التدقيق، انقطاع الشبكة، ربط الجهاز، الدورة الكاملة، اكتمال النصاب، والحضور دون تصويت. قائمة ديناميكية؛ testCase وtestInstruction للتوجيه ولا يمثلان نتائج اختبار.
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
- لا يوجد endpoint منفصل لأحداث الحضور/التصويت أو التسجيل في هذا الإصدار؛ يخزن Android الأحداث في Room ويرسل المحضر النهائي دفعة واحدة، ويحافظ على مسار التسجيل السابق. لا تربط هوية المصوت باختياره؛ التطبيق يفرض عدد الاختيارات ويحفظ نتائج مجمعة. تمثيل الاقتراع المفصل في Q3 أدناه؛ لا يعمل على Q2 المنشور.

## Q3 — أنواع الاقتراع
- الجمعية تقرر executiveSeats (1..100، حد تقني) في طلب AGE؛ الرئيس مقعد مستقل؛ candidateGroup = PRESIDENT أو EXECUTIVE دون منصب فردي. المرشحون المقبولون فقط؛ executiveSeats لا يُستنتج من ملفات قديمة.
- AGO/AGEx: executiveVotePolicy في إعدادات المركز؛ defaultAllowed=false لكل نوع، allowTitles وdenyTitles لاستثناءات عناوين البنود. deny أولى عند التعارض. لا يتغير النصاب. تُرسل executiveAllowed لكل بند.
- agenda.kind إما YES_NO_ABSTAIN أو AUDITOR أو PRESIDENT أو EXECUTIVE. كل بند له id، title، kind، executiveAllowed، candidates [{id,name}]، seats. AUDITOR يقتضي 3 أسماء مختلفة على الأقل في auditorCandidates من الجمعية، اختيار واحد فقط.
- لكل جولة: ballotsCast عدد أوراق الاقتراع؛ blank البيضاء/غير المحتسبة؛ كل candidateId في مجموعة الجولة له votes عدد صحيح. عدد الاختيارات في ورقة صحيحة من 1 إلى المقاعد المتبقية. مجموع الأصوات لا يجاوز (ballotsCast-blank)*remainingSeats. مجموع الأوراق لا يتجاوز الحاضرين المؤهلين للبند؛ التطبيق وحده يتحقق كذلك من أهلية كل فرد وقت الجولة.
- الفائزون فوق حد آخر مقعد يثبتون؛ التعادل عند آخر مقعد يُحسم بجولة إضافية على المتعادلين فقط للمقاعد الباقية. لا قرعة ولا ترتيب تلقائي. إذا نقص عدد ذوي الأصوات الموجبة تبقى المقاعد شاغرة حتى جولة إضافية. حد 20 جولة تقنيًا. لا إرسال PV انتخابي غير محسوم. REP_BALLOT_INVALID، REP_BALLOT_RUNOFF_REQUIRED، REP_EXECUTIVE_SEATS_REQUIRED، REP_ELECTION_CANDIDATES_REQUIRED، REP_AUDITOR_CANDIDATES_REQUIRED تحتاج مراجعة.
- NO_QUORUM: voteItems=[] و electionResults=[]؛ لا تعدل الحضور المتأخر نصاب الافتتاح. إغلاق يدوي؛ المتأخر يصوت في البنود/الجولات المفتوحة فقط.
- ينشئ الجسر electionResults المعيارية مع الأسماء والأصوات والفائزين والجولات. لا يكتب التطبيق النتائج الرسمية في الأرشيف. تعتمد المفتشية المحضر وتصدر PDF يحمل الجهة المصدرة كما سابقًا.
- لا تغيّر Firebase وDrive وDriveSync والربط بالجهاز. رفع المستندات والاسترجاع دون تغيير؛ أي تحديث للقواعد أو خطة الاقتراع يبطل لقطة الجلسة، يلزم مراجعة/تجديد الرمز على الجهاز نفسه. يجب التحقق من الإصدار Q3 المنشور عند تفعيل التطبيق.


## النماذج التجريبية الموسعة
الويب: 13 نموذجًا تشمل 21 حالة و4 أحجام جغرافية (1، 10، 30، 69 ولاية). أم البواقي دائمًا ضمن النطاق، مع تنويع شرق/غرب/شمال/جنوب وولايات حديثة في النطاق الأوسع. لا يتم تبديل البيانات الحية تلقائيًا عند النشر؛ اختيار نموذج من لوحة الإعدادات أو شاشة الدخول هو إعادة تهيئة صريحة للبيئة التجريبية. لا تستعمله مع بيانات حقيقية. الإعدادات والصلاحيات محفوظة في عملية التهيئة.
تطبيق الممثل: لا تثبت عدد الحالات في UI أو ترتبها بحسب الرقم وحده؛ استدع listDemoScenarios ثم getDemoScenario بالمعرف. تبقى wilaya وrepId محدودتين بالتكليف؛ لا يُمنح ممثل ولاية وصولًا إلى ولاية أخرى. استخدم testInstruction لتوجيه الملء التلقائي الاختياري للأعضاء الافتراضيين. لا تتجاوز التحقق الفعلي للوجه والبطاقة وNFC. testCase توجيه للحالة وليس نتيجة. لا تحفظ نتيجة تجريبية دائمة؛ validateDemoDelivery مؤقت.

## ملحق 2026-12-17 — إيصال واحد للورقة كاملة

التحقق البيومتري عند الحضور فقط. مطابقة الوجه عند التصويت تستعمل الصورة المحفوظة مؤقتًا للجلسة. ورقة واحدة لجميع البنود المتاحة للعضو. يرسل التطبيق إيصالًا بدل إشعار التصويت فقط. لا ترسل الصورة ولا البريد ولا تفاصيل الاقتراع في طلب الإيصال. امسح الصور عند الإغلاق النهائي للتصويت، ثم بقية بيانات الجلسة من الهاتف عند إتمام تسليمها. لا تحذف محضرًا غير مسلّم ولا تمنع التصويت بسبب البريد.

يتضمن رد التفعيل receiptVersion=1 وreceiptMode. في وضع التجربة استخدم غلاف repMobile الحالي. يضيف تطبيق الممثل الحقول التالية عند تأكيد الورقة مرة واحدة. المثال يوضح الحقول الإضافية فقط.

    {"operation":"sendVoteReceipt","sessionId":"RS-…","mode":"demo","memberId":"M-1","voteCode":"VT-1A2B-3C4D-5E6F-7890"}

ولّد الرمز عشوائيًا من 8 بايتات مستقلة. لا تستعمل رمز المثال أو رمز التفعيل. أعد الطلب بنفس الرمز عند الفشل العابر. النجاح ok=true وmailSent=true يعني قبول خدمة البريد للرسالة. لا يثبت التسليم في الوارد. لا تعِد التصويت ولا ترسل إشعارًا ثانيًا. يحفظ الجسر علامات منع التكرار منفصلة حتى انتهاء الصلاحية. يحمل الإيصال رمزًا يمكن لمن يملك الرسالة والملحق استعماله لمعرفة اختيارات الورقة.

في تقرير PV أضف الحقل الاختياري التالي دون معرّف العضو أو وقت التصويت. يعتمد A-1 وA-2 على مُعرّفات الخطة الفعلية. للبنود الانتخابية ألحق رقم الجولة بالمفتاح فقط. تبقى جولات التعادل تحت رمز الورقة نفسه.

    {"voteCodesSheet":[{"voteCode":"VT-1A2B-3C4D-5E6F-7890","choices":{"A-1":"yes","A-2":"abstain","A-3-R1":["E1","E2"],"A-3-R2":["E2"]}}]}

يطابق الجسر الورقة مع مجاميع البنود والأدوار ويعيد REP_VOTE_SHEET_INVALID عند التعارض أو REP_VOTE_SHEET_REQUIRED عند فقدان رمز أُرسل. تبقى التقارير القديمة دون إيصالات مقبولة. لا تُنشئ ورقة وهمية عند فشل الإرسال.

يظل المفتاح العام محصورًا في التجريب. يستخدم demo بريد الأعضاء المضبوط. يتطلب تفعيل الإيصال في registered اعتماد portalAuth قائمًا من نوع REP مع mail ومطابقة entityId والولاية والجمعية، في التفعيل والإرسال معًا. لا يغيّر الملحق قيود رفع التقارير والمرفقات التجريبية. لا ترسل إلى عنوان بديل عند REP_RECEIPT_ADDRESS أو REP_RECEIPT_SHARED_ADDRESS أو REP_RECEIPT_SCOPE. لا تُفعّل بريدًا في سيناريوهات Admin المحلية.

### المكوّن المرجعي لتطبيق الممثل
الملف `tests/BallotReceipts.java` واختباره `tests/TestReceipts.java` مرجع مستقل لدمج Kotlin. لا تُنسخ شيفرة الاختبار إلى التطبيق. يحفظ المثال الحالة في الذاكرة فقط. عند الدمج استخدم مستودع التطبيق الحالي لحفظ الورقة والرمز وطابور الإرسال معاً واستعادتها بعد إعادة التشغيل دون إعادة توليد الرمز. لا تحفظ الصورة في طابور الإرسال. يجب ربط دوال المسح بمخازن الجلسة الحقيقية في التطبيق. لا ترفع مفاتيح أو ملفات Android شخصية إلى المستودع.

## حقول المحضر والحضور المضافة في 18 ديسمبر 2026

هذه الحقول إضافية إلى العقد الحالي. تبقى حالات الملفات وطرق التفعيل وربط الجهاز ووجهات النقل كما هي.

- يضع تطبيق الجمعية في الطلب `fiscalYear` كسنة من أربع خانات و`fiscalPeriod` بقيمة `YEAR` أو `H1` أو `H2`. تاريخ الانعقاد مستقل. يُحفظ `assemblyNumber` عند أول ترقيم للطلب، وتعرضه حزمة الممثل.
- يرسل تطبيق الجمعية للحاضر بصفة خاصة `category=NON_VOTING` والاسم `name` ورقم التعريف `nin` والصفة `position` ومرجع `proofFileId`. يرتبط المرجع بمرفق الطلب `attachments` ذي الفئة `إثبات الصفة`. لا يرسل التطبيق بيانات البطاقة أو الوجه إلى تقرير الحضور. تُحفظ وثيقة الصفة في مسار ملفات الطلب.
- يقرأ تطبيق الممثل `allowUnpaidAttendance` و`members[].attendanceAllowed`. عند القيمة false يمتنع تسجيل الحضور. غياب الحقل الأخير يعني السماح ما لم تمنع القاعدة العامة حضور عضو غير مسدد. لا يتغير ترتيب القائمة أو معرّفات أعضائها. يرفض الجسر الحضور الممنوع بخطأ `REP_ATTENDANCE_FORBIDDEN`.
- يرسل التطبيق عند الاختتام `reportCode` كما ورد في الحزمة، ويحتفظ به عند إعادة الإرسال. ينشئه الجسر من الجلسة للتوافق مع الإصدارات القديمة. يسجل `carriedDocs` أسماء الوثائق الورقية المستلمة، وتبقى `attachmentRefs` للملفات المرفوعة.
- في بند تحديد قيمة الاشتراك يرسل `voteItems[i].proposedFee` بالدينار، مع دعم `subscriptionFee` القديم عند وجود مقترح واحد. يُحفظ المبلغ المقترح ضمن البند حتى إذا رُفض. يُملأ المبلغ المعتمد فقط عند تفوّق نعم على لا.
- يتابع تطبيق الجمعية حالة الطلب في نفس المسار. عند الاعتماد يضاف `approvedArchiveId` و`approvedReportId` و`inspectionVisa`. يستمر وصول PDF للجمعية بالبريد. لا تمنح هذه المراجع إذنًا لعرض ملاحق الأرشيف داخل التطبيق.

يكتب الممثل اسم وصفة من افتتح الجلسة في حقل `openedBy` ضمن `report` عند إرسال `submitFieldReport`. يبقى اسم فاتح الجلسة مستقلًا عن الرئيس المنتخب، ولا يُستخدم عند عدم اكتمال النصاب.
