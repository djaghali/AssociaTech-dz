/* ===================== الإعدادات والثوابت الأساسية ===================== */
window.AT_CONFIG = {
  ownerEmail: "djaghalifateh@gmail.com",
  github: {
    owner: "djaghali1",
    repo: "AssociaTech-dz"
  },
  firebase: {
    projectId: "associatech-dz-djf",
    authDomain: "associatech-dz-djf.firebaseapp.com",
    databaseURL: "https://associatech-dz-djf-default-rtdb.europe-west1.firebasedatabase.app/"
  },
  bridgeUrl: "https://script.google.com/macros/s/AKfycbyMnFR1g_TSOXB1C759yKZNjnfK11pOAlbzcGZhHyx8jjtw_8bVl9riTd9Tg9JmJ9gK/exec",
  bridgeDeploymentId: "AKfycbyMnFR1g_TSOXB1C759yKZNjnfK11pOAlbzcGZhHyx8jjtw_8bVl9riTd9Tg9JmJ9gK",
  bridgeKey: "ATDZ-2026-SECRET",
  driveSync: {
    folderName: "AssociaTech_DZ_Sync",
    stateFileName: "associatech_state.json",
    auditFileName: "associatech_audit.json"
  },
  centralEmail: "djaghalifateh@gmail.com",
  testMailRouting: {
    enabled: true,
    central: "djaghalifateh@gmail.com",
    representative: "billallouaar81@gmail.com",
    association: "champdetirainmlila@gmail.com",
    members: "popip0001000@gmail.com"
  },
  statePath: "associatech_dz/portal_state",
  collections: {
    clubs: "associatech_dz_clubs",
    dossiers: "associatech_dz_dossiers",
    governance: "associatech_dz_governance",
    files: "associatech_dz_files",
    archive: "associatech_dz_archive",
    audit: "associatech_dz_audit",
    fieldReports: "associatech_dz_field_reports"
  },
  branding: {
    appName: "AssociaTech-DZ",
    headerSubtitle: "البوابة الرقمية الموحدة للتسيير والرقابة",
    loginTagline: "منصة تجريبية محلية لرقمنة وتسيير الجمعيات الرياضية — نسخة اختبار وبحث",
    footerText: "البوابة الرقمية الموحدة AssociaTech-DZ — إدارة الجمعيات الرياضية"
  },
  schemaVersion: 3,
  localKey: "associatech_dz_v20_modular",
  sessionKey: "associatech_session_v20",
  deviceKey: "associatech_device_id",
  themeKey: "associatech_theme"
};

window.AT_CONST = {
  ROLES: {
    "ADMIN-ALL": { label: "مسؤول النظام", scope: "NATIONAL", readOnly: false },
    "MJS-MINISTER": { label: "وزير الرياضة", scope: "NATIONAL", readOnly: true },
    "MJS-ADMIN": { label: "الإدارة المركزية لوزارة الرياضة", scope: "NATIONAL", readOnly: false },
    "DJS-DIRECTOR": { label: "مدير الشباب والرياضة", scope: "WILAYA", readOnly: false },
    "DJS-BUREAU": { label: "مكتب الجمعيات", scope: "WILAYA", readOnly: false },
    "INSPECTION": { label: "المفتشية", scope: "WILAYA", readOnly: false }
  },
  ENTITY_TYPES: {
    DIRECTORATE: { label: "مدير الشباب والرياضة", role: "DJS-DIRECTOR", prefix: "DIR" },
    BUREAU: { label: "مكتب الجمعيات", role: "DJS-BUREAU", prefix: "DJS" },
    INSPECTION: { label: "المفتشية", role: "INSPECTION", prefix: "INS" }
  },
  NATIONAL_ROLES: ["ADMIN-ALL", "MJS-MINISTER", "MJS-ADMIN"],
  WILAYA_ROLES: ["DJS-DIRECTOR", "DJS-BUREAU", "INSPECTION", "REP"],
  DZ_WILAYAS_58: [
    "01 أدرار","02 الشلف","03 الأغواط","04 أم البواقي","05 باتنة","06 بجاية","07 بسكرة","08 بشار",
    "09 البليدة","10 البويرة","11 تمنراست","12 تبسة","13 تلمسان","14 تيارت","15 تيزي وزو","16 الجزائر",
    "17 الجلفة","18 جيجل","19 سطيف","20 سعيدة","21 سكيكدة","22 سيدي بلعباس","23 عنابة","24 قالمة",
    "25 قسنطينة","26 المدية","27 مستغانم","28 المسيلة","29 معسكر","30 ورقلة","31 وهران","32 البيض",
    "33 إليزي","34 برج بوعريريج","35 بومرداس","36 الطارف","37 تندوف","38 تيسمسيلت","39 الوادي","40 خنشلة",
    "41 سوق أهراس","42 تيبازة","43 ميلة","44 عين الدفلى","45 النعامة","46 عين تموشنت","47 غرداية","48 غليزان",
    "49 تيميمون","50 برج باجي مختار","51 أولاد جلال","52 بني عباس","53 عين صالح","54 عين قزام","55 تقرت",
    "56 جانت","57 المغير","58 المنيعة"
  ],
  DZ_WILAYAS_EXTENDED: [
    "59 أفلو","60 بريكة","61 قصر الشلالة","62 مسعد","63 عين وسارة","64 بوسعادة","65 القنطرة",
    "66 بئر العاتر","67 قصر البخاري","68 العريشة","69 الأبيض سيدي الشيخ"
  ],
  PILOT_WILAYAS: [
    ["04", "أم البواقي"], ["16", "الجزائر"], ["25", "قسنطينة"], ["31", "وهران"], ["19", "سطيف"],
    ["23", "عنابة"], ["05", "باتنة"], ["06", "بجاية"], ["13", "تلمسان"], ["30", "ورقلة"]
  ],
  EXEC_TITLES: ["رئيس الجمعية", "نائب الرئيس", "الأمين العام", "أمين المال", "نائب الأمين العام"],
  MEMBER_CATEGORIES: {
    EXECUTIVE: { label: "مكتب تنفيذي", voting: true, badgeClass: "info" },
    GENERAL: { label: "جمعية عامة", voting: true, badgeClass: "ok" },
    NON_VOTING: { label: "حاضر دون تصويت (مدرب / طبيب / ممثل الأنصار)", voting: false, badgeClass: "gray" }
  },
  NON_VOTING_TITLES: ["مدرب", "طبيب", "ممثل الأنصار", "مدير فني", "حاضر دون تصويت"],
  FILE_CATS: ["طلب جمعية عامة", "محضر", "ملف ترشح", "طعن", "وثيقة إدارية", "صورة", "أخرى"],
  MANDATORY_SIX_DOCS: [
    { key: "authorization", label: "1. ترخيص انعقاد الجمعية العامة" },
    { key: "financialReport", label: "2. التقرير المالي لمحافظ الحسابات" },
    { key: "moralReport", label: "3. التقرير الأدبي" },
    { key: "subscriptionReceipt", label: "4. وصل تسديد الاشتراكات" },
    { key: "announcement", label: "5. الإعلان الرسمي للجمعية العامة" },
    { key: "invitationsReceipt", label: "6. الاستدعاءات ومحضر استلامها" }
  ],
  MANDATORY_AGENDA_DEFAULTS: {
    AGO: ["المصادقة على التقرير الأدبي", "المصادقة على التقرير المالي لمحافظ الحسابات", "الميزانية التقديرية والبرنامج السنوي", "تحديد مبلغ الاشتراك السنوي"],
    AGEx: ["دراسة النقطة الاستثنائية المدرجة", "تعديل القانون الأساسي / معالجة الوضعية الطارئة"],
    AGE: ["حصيلة العهدة المنتهية (التقرير الأدبي والمالي)", "تنصيب لجنة الترشيحات والطعون", "انتخاب رئيس وأعضاء المكتب التنفيذي للعهدة الجديدة"]
  },
  SENSITIVE_ACTIONS: [
    "شطب عضو",
    "حذف جمعية",
    "رفض ترشح",
    "تأجيل جمعية عامة",
    "تعديل موعد جمعية عامة",
    "تغيير حالة جمعية",
    "تعديل الصلاحيات",
    "تعديل الإعدادات"
  ]
};