/* ===================== محرك الصلاحيات والإعدادات القابل للتخصيص ===================== */
window.AT_PERMS = (() => {
  const DEFAULT_FB_PROJECT_ID = "associatech-dz-djf";
  const DEFAULT_FB_AUTH_DOMAIN = "associatech-dz-djf.firebaseapp.com";
  const DEFAULT_FB_DB_URL = "https://associatech-dz-djf-default-rtdb.europe-west1.firebasedatabase.app/";
  const DEFAULT_CENTRAL_EMAIL = "djaghalifateh@gmail.com";

  const PERMISSION_CATALOG = [
    { key: "assoc.create", group: "الجمعيات", label: "إنشاء حساب جمعية وتوليد الرمز" },
    { key: "assoc.status", group: "الجمعيات", label: "تغيير حالة الجمعية (تعليل إجباري)" },
    { key: "assoc.regen", group: "الجمعيات", label: "تجديد رمز الدخول السري للجمعية" },
    { key: "assoc.delete", group: "الجمعيات", label: "حذف جمعية نهائياً (تعليل إجباري)" },

    { key: "members.import", group: "الأعضاء", label: "استيراد قوائم الأعضاء (CSV / JSON)" },
    { key: "members.add", group: "الأعضاء", label: "إضافة عضو وتحديد صفته (تعليل إجباري)" },
    { key: "members.remove", group: "الأعضاء", label: "شطب عضو من القائمة (تعليل إجباري)" },
    { key: "members.paid", group: "الأعضاء", label: "ضبط حالة تسديد الاشتراكات" },

    { key: "ga.request", group: "الجمعيات العامة", label: "إيداع طلب جمعية عامة" },
    { key: "ga.approve", group: "الجمعيات العامة", label: "قبول طلب الجمعية وتعيين الممثل" },
    { key: "ga.reject", group: "الجمعيات العامة", label: "تأجيل جمعية عامة (تعليل إجباري)" },
    { key: "ga.cancel", group: "الجمعيات العامة", label: "إلغاء طلب جمعية عامة مع حفظ التعليل والسجل" },
    { key: "ga.reschedule", group: "الجمعيات العامة", label: "تعديل موعد الجمعية العامة عبر التقويم" },
    { key: "ga.agenda", group: "الجمعيات العامة", label: "إضافة نقاط إلزامية لجدول الأعمال" },
    { key: "ga.invites", group: "الجمعيات العامة", label: "إرسال الاستدعاءات والتذكيرات المالية" },
    { key: "ga.complete", group: "الجمعيات العامة", label: "تجهيز المحضر وإكمال الجلسة" },

    { key: "cand.submit", group: "الترشحات والطعون", label: "استقبال / تسجيل ملف ترشح" },
    { key: "cand.decide", group: "الترشحات والطعون", label: "التأشير على الترشح بالقبول أو الرفض" },
    { key: "cand.refer_appeal", group: "الترشحات والطعون", label: "إحالة الترشحات المرفوضة كطعون للمدير" },
    { key: "appeal.register", group: "الترشحات والطعون", label: "تسجيل طعن وإحالته لمدير الشباب والرياضة" },
    { key: "appeal.decide", group: "الترشحات والطعون", label: "البت الحصري في الطعون (تعليل إجباري)" },

    { key: "pv.accredit", group: "المفتشية والأرشيف", label: "تدقيق المحاضر واعتمادها" },
    { key: "archive.view", group: "المفتشية والأرشيف", label: "الاطلاع على الأرشيف الدائم وطباعة المحاضر" },

    { key: "files.upload", group: "الملفات والبريد", label: "رفع ملف وإرساله عبر البريد" },
    { key: "files.sync_inbox", group: "الملفات والبريد", label: "مزامنة البريد الوارد ([CAND]/[APPEAL])" },
    { key: "files.manage", group: "الملفات والبريد", label: "إسناد الملفات وحذفها من البوابة" },
    { key: "notices.send", group: "الملفات والبريد", label: "إرسال إشعارات جماعية" },
    { key: "rep.register", group: "الممثلون والجهات", label: "تسجيل ممثل مديرية وتوليد رمزه" },
    { key: "entities.manage", group: "الممثلون والجهات", label: "إنشاء وإدارة المديريات الولائية والحسابات" },

    { key: "conflicts.view", group: "الرقابة العليا", label: "كشف تعدد العهدات (NIN)" },
    { key: "reports.view", group: "الرقابة العليا", label: "التقارير ولوحة القيادة" },
    { key: "logs.view", group: "الرقابة العليا", label: "الاطلاع على السجل الرقمي للتدقيق" },
    { key: "logs.sensitive", group: "الرقابة العليا", label: "تصفية ومراقبة العمليات الحساسة" },
    { key: "settings.manage", group: "الرقابة العليا", label: "تعديل الإعدادات ومصفوفة الصلاحيات" }
  ];

  const DEFAULT_PERMISSIONS = {
    "assoc.create": ["ADMIN-ALL", "DJS-BUREAU", "MJS-ADMIN"],
    "assoc.status": ["ADMIN-ALL", "DJS-BUREAU"],
    "assoc.regen": ["ADMIN-ALL", "DJS-BUREAU"],
    "assoc.delete": ["ADMIN-ALL", "DJS-BUREAU"],

    "members.import": ["ADMIN-ALL", "DJS-BUREAU"],
    "members.add": ["ADMIN-ALL", "DJS-BUREAU"],
    "members.remove": ["ADMIN-ALL", "DJS-BUREAU"],
    "members.paid": ["DJS-BUREAU"],

    "ga.request": ["ADMIN-ALL", "DJS-BUREAU"],
    "ga.approve": ["ADMIN-ALL", "DJS-BUREAU"],
    "ga.reject": ["ADMIN-ALL", "DJS-BUREAU"],
    "ga.cancel": ["ADMIN-ALL", "DJS-BUREAU", "MJS-ADMIN"],
    "ga.reschedule": ["ADMIN-ALL", "DJS-BUREAU"],
    "ga.agenda": ["ADMIN-ALL", "DJS-BUREAU"],
    "ga.invites": ["ADMIN-ALL", "DJS-BUREAU"],
    "ga.complete": ["ADMIN-ALL", "DJS-BUREAU"],

    "cand.submit": ["ADMIN-ALL", "DJS-BUREAU"],
    "cand.decide": ["ADMIN-ALL", "DJS-BUREAU"],
    "cand.refer_appeal": ["ADMIN-ALL", "DJS-BUREAU", "CLUB"],
    "appeal.register": ["ADMIN-ALL", "DJS-BUREAU", "CLUB"],
    "appeal.decide": ["ADMIN-ALL", "DJS-DIRECTOR"],

    "pv.accredit": ["ADMIN-ALL", "INSPECTION"],
    "archive.view": ["ADMIN-ALL", "MJS-MINISTER", "MJS-ADMIN", "DJS-DIRECTOR", "DJS-BUREAU", "INSPECTION"],

    "files.upload": ["ADMIN-ALL", "MJS-ADMIN", "DJS-BUREAU"],
    "files.sync_inbox": ["ADMIN-ALL", "MJS-ADMIN", "DJS-BUREAU"],
    "files.manage": ["ADMIN-ALL", "MJS-ADMIN"],
    "notices.send": ["ADMIN-ALL", "MJS-ADMIN", "MJS-MINISTER", "DJS-DIRECTOR", "DJS-BUREAU", "INSPECTION"],
    "rep.register": ["ADMIN-ALL", "DJS-BUREAU"],
    "entities.manage": ["ADMIN-ALL", "MJS-ADMIN"],

    "conflicts.view": ["ADMIN-ALL", "MJS-MINISTER", "MJS-ADMIN"],
    "reports.view": ["ADMIN-ALL", "MJS-MINISTER", "MJS-ADMIN", "DJS-DIRECTOR"],
    "logs.view": ["ADMIN-ALL", "MJS-MINISTER", "MJS-ADMIN", "DJS-DIRECTOR", "DJS-BUREAU", "INSPECTION"],
    "logs.sensitive": ["ADMIN-ALL", "MJS-MINISTER", "MJS-ADMIN", "DJS-DIRECTOR"],
    "settings.manage": ["ADMIN-ALL", "MJS-ADMIN"]
  };

  const DEFAULT_SETTINGS = {
    mailMode: "central",           // central | perEntity
    syncMode: "realtime",          // realtime | session
    executiveVotePolicy: { AGO: { defaultAllowed: false, allowTitles: [], denyTitles: [] }, AGEx: { defaultAllowed: false, allowTitles: [], denyTitles: [] } },
    allowProxies: false,
    proxyLimit: 1,
    proxyVoteTypes: [],
    allowExecutiveProxyVote: false,
    allowUnpaidAttendance: true,
    quorumNumerator: 2,
    quorumDenominator: 3,
    minVisaLength: 3,
    maxFileKB: 700,
    enforceReasonRequired: true,
    enforceAgeAppealLock: true,
    enableExtendedWilayas: true,
    driveSyncUrl: window.AT_CONFIG?.driveSyncUrl || "",
    centralEmail: window.AT_CONFIG?.centralEmail || DEFAULT_CENTRAL_EMAIL,
    firebaseProjectId: window.AT_CONFIG?.firebase?.projectId || DEFAULT_FB_PROJECT_ID,
    firebaseAuthDomain: window.AT_CONFIG?.firebase?.authDomain || DEFAULT_FB_AUTH_DOMAIN,
    firebaseDatabaseURL: window.AT_CONFIG?.firebase?.databaseURL || DEFAULT_FB_DB_URL
  };

  function withoutBridgeSecrets(saved = {}) {
    const copy = { ...saved };
    delete copy.bridgeUrl;
    delete copy.bridgeKey;
    return copy;
  }

  function getSettings(saved = window.state?.settings || {}) {
    const settings = {
      ...DEFAULT_SETTINGS,
      ...withoutBridgeSecrets(saved),
      centralEmail: saved.centralEmail || DEFAULT_SETTINGS.centralEmail,
      firebaseProjectId: saved.firebaseProjectId || DEFAULT_SETTINGS.firebaseProjectId,
      firebaseAuthDomain: saved.firebaseAuthDomain || DEFAULT_SETTINGS.firebaseAuthDomain,
      firebaseDatabaseURL: saved.firebaseDatabaseURL || DEFAULT_SETTINGS.firebaseDatabaseURL
    };
    const previousIntegrations = {
      driveSyncUrl: "",
      centralEmail: "billallouaar81@gmail.com",
      firebaseProjectId: "associatech-web",
      firebaseAuthDomain: "associatech-web.firebaseapp.com",
      firebaseDatabaseURL: "https://associatech-web-default-rtdb.europe-west1.firebasedatabase.app/"
    };
    Object.entries(previousIntegrations).forEach(([key, oldValue]) => {
      if (settings[key] === oldValue) settings[key] = DEFAULT_SETTINGS[key];
    });
    return settings;
  }

  function getPermissionsMatrix() {
    const custom = window.state?.permissions || {};
    const merged = {};
    PERMISSION_CATALOG.forEach(p => {
      merged[p.key] = Array.isArray(custom[p.key]) ? [...custom[p.key]] : [...(DEFAULT_PERMISSIONS[p.key] || [])];
    });
    // صلاحيات مطلوبة صراحةً في مسارات الإشعارات وتجربة تسجيل الجمعيات، حتى للحالات المحلية ذات مصفوفة محفوظة قديمة.
    ["MJS-ADMIN"].forEach(role => { if (!merged["assoc.create"].includes(role)) merged["assoc.create"].push(role); });
    ["MJS-MINISTER", "DJS-DIRECTOR", "INSPECTION"].forEach(role => { if (!merged["notices.send"].includes(role)) merged["notices.send"].push(role); });
    merged["members.paid"] = ["DJS-BUREAU"];
    return merged;
  }

  function hasPerm(permKey, roleOverride) {
    const r = roleOverride || window.App?.role?.() || "";
    if (!r) return false;
    const roleMeta = window.AT_CONST?.ROLES?.[r];
    // الوزير صلاحيته رقابية بحتة للقراءة فقط — حماية بنيوية
    if (roleMeta?.readOnly && !permKey.endsWith(".view") && permKey !== "logs.sensitive" && !(r === "MJS-MINISTER" && permKey === "notices.send")) {
      return false;
    }
    const matrix = getPermissionsMatrix();
    return Array.isArray(matrix[permKey]) && matrix[permKey].includes(r);
  }

  function cloneDefaults() {
    const out = {};
    Object.keys(DEFAULT_PERMISSIONS).forEach(k => {
      out[k] = [...DEFAULT_PERMISSIONS[k]];
    });
    return out;
  }

  return {
    PERMISSION_CATALOG,
    DEFAULT_PERMISSIONS,
    DEFAULT_SETTINGS,
    getSettings,
    withoutBridgeSecrets,
    getPermissionsMatrix,
    hasPerm,
    cloneDefaults
  };
})();