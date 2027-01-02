/* ===================== إدارة الحالة، مخزن Pub/Sub، الترحيل، والمنطق الحسابي ===================== */
window.state = null;
window.currentUser = null;

window.AT_UTILS = (() => {
  const DEFAULT_FB_PROJECT_ID = window.AT_CONFIG?.firebase?.projectId || "";
  const DEFAULT_FB_AUTH_DOMAIN = window.AT_CONFIG?.firebase?.authDomain || "";
  const DEFAULT_FB_DB_URL = window.AT_CONFIG?.firebase?.databaseURL || "";
  const DEFAULT_DEVICE_KEY = "ATDZ_DEVICE_ID_V2";

  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const maskNin = value => {
    const raw = String(value ?? "").trim();
    return /^\d{7,}$/.test(raw) ? `${raw.slice(0, 3)}${"x".repeat(raw.length - 6)}${raw.slice(-3)}` : (raw || "—");
  };
  const maskSensitiveText = value => String(value ?? "").replace(/\d{7,}/g, digits => maskNin(digits));
  const uid = p => `${p}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`.toUpperCase();
  const genCode = p => `${p}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  const wCode = raw => { const m = String(raw || "").match(/^(\d{2})/); return m ? m[1] : String(raw || "").trim(); };

  function getWilayasList() {
    const w58 = Array.isArray(window.AT_CONST?.DZ_WILAYAS_58) ? window.AT_CONST.DZ_WILAYAS_58 : [];
    const wExt = Array.isArray(window.AT_CONST?.DZ_WILAYAS_EXTENDED) ? window.AT_CONST.DZ_WILAYAS_EXTENDED : [];
    const ext = window.AT_PERMS?.getSettings ? window.AT_PERMS.getSettings().enableExtendedWilayas !== false : true;
    return ext ? [...w58, ...wExt] : [...w58];
  }

  const wName = c => {
    const padded = String(c || "").padStart(2, "0");
    const w58 = Array.isArray(window.AT_CONST?.DZ_WILAYAS_58) ? window.AT_CONST.DZ_WILAYAS_58 : [];
    const wExt = Array.isArray(window.AT_CONST?.DZ_WILAYAS_EXTENDED) ? window.AT_CONST.DZ_WILAYAS_EXTENDED : [];
    const all = [...w58, ...wExt];
    return all.find(w => w.startsWith(padded)) || c || "—";
  };

  const roleLabel = (role, wilaya) => {
    const base = window.AT_CONST?.ROLES?.[role]?.label || role || "";
    return ["DJS-DIRECTOR", "DJS-BUREAU", "INSPECTION"].includes(role) && wilaya && wilaya !== "00"
      ? `${base} لولاية ${wName(wilaya)}`
      : base;
  };
  const entityLabel = (type, wilaya) => roleLabel(window.AT_CONST?.ENTITY_TYPES?.[type]?.role, wilaya)
    || window.AT_CONST?.ENTITY_TYPES?.[type]?.label
    || type
    || "";

  const today = () => new Date().toISOString().slice(0, 10);
  const nowStr = () => new Date().toLocaleString("fr-DZ");
  const fmtSize = b => b > 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round((b || 0) / 1024)) + " KB";
  const badge = (txt, cls) => `<span class="badge b-${cls}">${esc(txt)}</span>`;
  const gaType = t => t === "AGE" ? "انتخابية (AGE)" : t === "AGEx" ? "استثنائية (AGEx)" : "عادية (AGO)";

  const gaStatus = s => {
    if (s === "ARCHIVED") return ["مؤرشفة ومعتمدة", "ok"];
    if (s === "ACCREDITED") return ["معتمدة من المفتشية", "ok"];
    if (s === "HELD") return ["منعقدة (بانتظار التدقيق)", "purple"];
    if (s === "APPROVED") return ["مقبولة ومبرمجة", "info"];
    if (s === "POSTPONED") return ["مؤجلة", "danger"];
    return ["قيد الدراسة", "warn"];
  };

  const decStatus = s => (s === "APPROVED" || s === "ACCEPTED") ? ["مقبول", "ok"] : s === "REJECTED" ? ["مرفوض", "danger"] : ["قيد الانتظار", "warn"];
  const assocStatus = s => s === "متوقفة" ? ["متوقفة", "warn"] : s === "معاقبة" ? ["معاقبة", "danger"] : ["نشطة", "ok"];

  function getDeviceId() {
    const key = window.AT_CONFIG?.deviceKey || DEFAULT_DEVICE_KEY;
    let id = "";
    try { id = localStorage.getItem(key) || ""; } catch {}
    if (!id) {
      id = uid("DEV");
      try { localStorage.setItem(key, id); } catch {}
    }
    return id;
  }

// Minutes formatting shared with the PDF renderer. Only the public report fields are used.
function periodText(r) {
  const year = String(r.fiscalYear || String(r.heldAt || r.submittedAt || "").slice(0,4));
  const label = r.fiscalPeriod==="H1" ? "للسداسي الأول" : r.fiscalPeriod==="H2" ? "للسداسي الثاني" : "";
  return (label ? label + " " : "") + "لسنة " + year;
}
function feeItem(title) {
  return /(?:مبلغ|قيمة|تحديد|تعديل|تثبيت|رفع|تخفيض|تسعيرة).{0,25}الاشتراك|^الاشتراك السنوي/u.test(String(title||""));
}
function feeValue(value) {
  const amount = String(value ?? "").trim().replace(",",".");
  return /^\d{1,9}(?:\.\d{1,2})?$/.test(amount) ? amount : "";
}
function sharedExclusion(r) {
  const votes=Object.values(r.voteItems||{}).concat(Object.values(r.electionResults||{}));
  const excluded=votes.filter(v=>v.executiveAllowed===false);
  if(r.documentKind==="NO_QUORUM" || !Number(r.execPresentCount) || !excluded.length)return "";
  const scope=excluded.length===votes.length ? "جميع البنود" : excluded.map(v=>"«"+v.title+"»").join("، ");
  const cap=excluded[0].eligibleVoterCount;
  return "استُثني " + r.execPresentCount + " من أعضاء المكتب التنفيذي الحاضرين المسددين من التصويت على " + scope +
    (Number.isInteger(cap)&&excluded.every(v=>v.eligibleVoterCount===cap) ? "، وبلغ عدد المخوّلين بالتصويت " + cap : "") + ".";
}
function voteSentence(v,r) {
  const y=Number(v.yes||0), n=Number(v.no||0), a=Number(v.abstain||0);
  const cap=Number(v.eligibleVoterCount ?? y+n+a);
  const unanimous=y>0 && n===0 && !a && y===cap;
  const outcome=unanimous ? "تمت المصادقة بالإجماع" : y>n ? "تمت المصادقة بالأغلبية"
    : n>y ? "رُفض المقترح بالأغلبية" : "لم تتحقق الأغلبية المطلوبة";
  const amount=feeItem(v.title) && feeValue(v.proposedFee || r.subscriptionFee);
  const subject = "«" + String(v.title||"").replace(/^المصادقة على\s+/u,"") + "»" + (amount ? " بمبلغ مقترح قدره " + amount + " دج" : "");
  if (unanimous) return "تمت المصادقة بالإجماع على " + subject + " (موافقون " + y + ").";
  return "بعد مناقشة " + subject + "، " + outcome + " (" + y + " نعم، " + n + " لا، " + a + " امتناع).";
}
function meetingDay(date) {
  const value=String(date||"").slice(0,10);
  const day=new Date(value+"T00:00:00Z");
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0,10)!==value) return String(date||"—");
  const weekday=["الأحد","الاثنين","الثلاثاء","الأربعاء","الخميس","الجمعة","السبت"][day.getUTCDay()];
  return weekday+" الموافق "+value.split("-").reverse().join("/");
}
function proxyBreakdown(r = {}) {
  const proxies = Array.isArray(r.proxies) ? r.proxies : Object.values(r.proxies || {});
  const activeProxies = proxies.filter(p => p && p.status === "ACTIVE");
  const cancelledProxies = proxies.filter(p => p && p.status === "CANCELLED_PERSONAL");
  const presentPaid = Number(r.presentCount ?? r.openingPresentCount) || 0;
  const represented = r.representedCount != null ? Number(r.representedCount) || 0 : activeProxies.length;
  const personal = Math.max(0, presentPaid - represented);
  const cancelled = r.cancelledProxyCount != null ? Number(r.cancelledProxyCount) || 0 : cancelledProxies.length;
  return { proxies, activeProxies, cancelledProxies, presentPaid, personal, represented, cancelled };
}
function memberAttendance(r) {
  const members=Object.values(r.attendanceSheet||{}).filter(m=>m.category && m.category!=="NON_VOTING");
  const paid=Number(r.totalVotingCount ?? members.filter(m=>m.paid===true).length);
  const unpaid=members.filter(m=>m.paid===false).length;
  const total=Number(r.totalMemberCount ?? (members.length && members.length===paid+unpaid ? members.length : 0));
  const { presentPaid, personal, represented, cancelled } = proxyBreakdown(r);
  const proxyDetail = (represented > 0 || cancelled > 0)
    ? ` (منهم ${personal} حضورًا شخصيًا و${represented} بالوكالة${cancelled > 0 ? `، كما أُلغيت ${cancelled} وكالة لحضور الموكِّل شخصيًا` : ""})`
    : "";
  if (!total || total<paid || presentPaid>total) return `وذلك بحضور ${presentPaid} عضوًا مسددًا${proxyDetail}.`;
  return `وذلك بحضور ${presentPaid} عضوًا مسددًا${proxyDetail} من أصل ${paid} مسددًا (${total} إجمالًا في الجمعية العامة` +
    (total>paid ? `، منهم ${total-paid} غير مسددين لا يُحتسبون في النصاب).` : "، جميعهم مسددون للاشتراك السنوي).");
}
function quorumSentence(r) {
  const present=Number(r.presentCount ?? r.openingPresentCount) || 0;
  const paid=Number(r.totalVotingCount ?? Object.values(r.attendanceSheet||{}).filter(m=>m.paid && m.category!=="NON_VOTING").length);
  const ratio=paid || r.totalVotingCount===0 ? " ("+present+" من أصل "+paid+" عضوًا مسددًا)" : "";
  if(r.documentKind==="NO_QUORUM" || r.quorumMet===false)
    return "لم يكتمل النصاب"+ratio+(r.quorumRequired ? "، إذ يتطلب انعقاد الجلسة حضور "+r.quorumRequired+" أعضاء على الأقل." : ".");
  const by=String(r.openedBy||"").trim();
  const legacy=String(r.openingNote||"").trim();
  const phrase=by ? "افتُتحت الجلسة من طرف "+by+"." : (/^افت[ُ]?تحت/.test(legacy)?legacy:"افتُتحت الجلسة.");
  return "وعند اكتمال النصاب"+ratio+"، "+phrase;
}
function eligibleGuest(m,d) {
  if (m.category!=="NON_VOTING") return true;
  if (d.source==="MODEL" && d.modelCase && !d.guestProofRequired && /^(عضو|ممثل الأنصار)\//.test(m.name)) return true;
  if(m.guestOnly && m.identityBox && m.labelBox && m.ninTag && !d.guestProofRequired)return true;
  return !!(m.name && ((m.nin && m.nin!=="—") || (m.identityBox && m.labelBox && m.ninTag)) && m.position && m.position!=="عضو جمعية عامة" &&
    m.position!=="حاضر دون تصويت" && m.proofFileId &&
    Object.values(d.attachments||{}).some(f=>(f.id||f.fileId)===m.proofFileId && f.category==="إثبات الصفة"));
}
function isRosterGuest(m) {
  return m.category==="NON_VOTING" || m.guestOnly===true ||
    /^(مدرب|طبيب|ممثل الأنصار|مدير فني|حاضر دون تصويت|ممثل الرياضيين|طالب انخراط|طالب الانخراط|مدعو|ضيف|محضر قضائي|المحضر القضائي|مسؤول الأمن)$/.test(String(m.position||"").trim());
}
function canAttend(m,d,settings) {
  if (isRosterGuest(m)) return eligibleGuest({...m,category:"NON_VOTING"},d);
  return m.paid===true || (settings.allowUnpaidAttendance!==false && d.allowUnpaidAttendance!==false);
}
// End shared minutes formatting.

  const algeriaDate = () => new Intl.DateTimeFormat("sv-SE", {
    year:"numeric", month:"2-digit", day:"2-digit", timeZone:"Africa/Algiers"
  }).format(new Date());

  function nextSerial(kind, w, year) {
    const rows = kind === "pv" ? [...(window.state?.results || []), ...(window.state?.archive || [])] : window.state?.dossiers || [];
    let max = 0;
    for (const row of rows) {
      const parts = String(kind === "pv" ? row.inspectionVisa : row.assemblyNumber).split("/");
      const number = kind === "pv"
        ? (parts.length === 4 && parts[0] === "INS" && parts[1] === w && parts[2] === year
          ? parts[3] : parts.slice(1).join("/") === [year,w,"INS"].join("/") && parts[0])
        : (parts[0] === "AG" && parts[1] === w && parts[3] === year && parts[4]);
      if (/^\d{1,9}$/.test(number)) max = Math.max(max, Number(number));
    }
    return max + 1;
  }
  function generateAutoVisa(wilaya, accreditation, dateStr) {
    const w = String(wilaya || "00").padStart(2,"0"), year = (dateStr || algeriaDate()).slice(0,4);
    return ["INS",w,year,String(nextSerial("pv",w,year)).padStart(4,"0")].join("/");
  }

  // Independent counters, outside the existing snapshots. One reservation per request/report.
  async function reserveNumber(kind, row, club, date = algeriaDate()) {
    const w = String(row.wilaya).padStart(2,"0"), year = date.slice(0,4);
    const min = nextSerial(kind,w,year);
    const fb = window.FB;
    let serial = min;
    if (fb?.runTransaction) {
      const key = "R_" + Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(row.id))),
        b=>b.toString(16).padStart(2,"0")).join("");
      const ref = fb.ref(fb.db, ["associatech_dz/serials",kind,w,year].join("/"));
      const reservation = fb.runTransaction(ref, data => {
        const counter = data || {};
        if (counter[key]) return counter;
        const next = Math.max(Number(counter.last || 0)+1,min);
        return {...counter,last:next,[key]:next};
      }, {applyLocally:false});
      let timer;
      try {
        const result = await Promise.race([reservation, new Promise((_,reject)=>{
          timer=setTimeout(()=>reject(Error("SERIAL_TIMEOUT")),12000);
        })]);
        serial = result.snapshot.val()?.[key];
        if (!result.committed || !Number.isSafeInteger(serial) || serial < 1) throw Error("SERIAL_UNAVAILABLE");
      } finally { clearTimeout(timer); }
    }
    const n = String(serial).padStart(kind === "pv" ? 4 : 3,"0");
    const acc = String(club?.accreditation || "").match(/(\d+)\s*$/)?.[1] || row.assocId;
    return kind === "pv" ? ["INS",w,year,n].join("/") : ["AG",w,String(acc).padStart(4,"0"),year,n].join("/");
  }

  function buildPvQrText(r) {
    const wilayaLabel = wName(r.wilaya);
    const typeLabel = gaType(r.type);
    const heldDate = r.heldAt || r.submittedAt || "—";
    const visaDate = r.visaDate || r.accreditedAt || "—";
    return [
      "AssociaTech-DZ",
      `الجمعية: ${r.assocName || "—"}`,
      `الولاية: ${wilayaLabel}`,
      `نوع الجمعية: ${typeLabel}`,
      `المكان والتاريخ: ${r.place || "—"} | ${heldDate}`,
      `التأشيرة: ${r.inspectionVisa || "—"}`,
      `تاريخ التأشير: ${visaDate}`,
      `جهة اعتماد المحضر: ${roleLabel("INSPECTION", r.wilaya)}`
    ].join("\n");
  }

  function pvQrDataUrl(r) {
    if (!r?.inspectionVisa || typeof window.qrcode !== "function") return "";
    try {
      window.qrcode.stringToBytes = window.qrcode.stringToBytesFuncs["UTF-8"];
      const qr = window.qrcode(0, "M");
      qr.addData(buildPvQrText(r), "Byte");
      qr.make();
      return qr.createDataURL(4, 16);
    } catch (error) { return ""; }
  }

  function renderQrHtml(r) {
    if (!r || !r.inspectionVisa) return "";
    const text = buildPvQrText(r);
    try {
      if (typeof window.qrcode === "function") {
        window.qrcode.stringToBytes = window.qrcode.stringToBytesFuncs["UTF-8"];
        const qr = window.qrcode(0, "M");
        qr.addData(text, "Byte");
        qr.make();
        const svgTag = qr.createSvgTag({ cellSize: 3, margin: 12, scalable: true });
        return `<div class="pv-qr-box" title="${esc(text)}">${svgTag}<span dir="ltr">${esc(r.inspectionVisa)}</span></div>`;
      }
    } catch (e) {
      console.warn("QR fallback:", e);
    }
    const archived = /^data:image\/(gif|png);base64,[A-Za-z0-9+/]+=*$/.test(r.qrImage || "");
    return `<div class="pv-qr-box" title="${esc(text)}">${archived ? `<img src="${r.qrImage}" alt="QR">`:"تعذر عرض الرمز"}<span dir="ltr">${esc(r.inspectionVisa)}</span></div>`;
  }

  const MAX_ERRORS = 50;
  const errorLog = [];
  // Persist only bounded technical counters. Never persist exception text, addresses or record IDs.
  const diagKey="ATDZ_diag_v1_"+window.AT_CONFIG?.firebase?.projectId;
  const safeScope=x=>/^(state|mail|chat|app|delivery|sync)\.[a-zA-Z]{1,32}$/.test(x)?x:"app.other";
  const safePage=x=>/^[a-z-]{1,24}$/.test(x)?x:"startup";
  const errorGroups=new Map();
  try {
    for (const row of JSON.parse(localStorage.getItem(diagKey)||"[]").slice(0,50)) {
      if (safeScope(row.scope)!==row.scope || !Number.isSafeInteger(row.count) || !Number.isFinite(Date.parse(row.at))) continue;
      const page=safePage(row.page);
      errorGroups.set(row.scope+"|"+page,{scope:row.scope,page,at:new Date(row.at).toISOString(),count:row.count,resolved:row.resolved===true});
    }
  } catch {}
  const diagnostics=()=>Array.from(errorGroups.values()).reverse().map(x=>({...x}));
  function saveDiagnostics(){
    while(errorGroups.size>50)errorGroups.delete(errorGroups.keys().next().value);
    try {localStorage.setItem(diagKey,JSON.stringify([...errorGroups.values()]));} catch {}
  }
  function resolved(scope){
    let changed=false;
    for(const row of errorGroups.values())if(row.scope===scope&&!row.resolved){row.resolved=true;changed=true;}
    if(changed)saveDiagnostics();
  }
  function recordError(scope, err, code = "") {
    const raw = typeof err === "string" ? err : (err?.message || err?.name || "UNKNOWN_ERROR");
    const message = maskSensitiveText(String(raw)).replace(/https?:\/\/\S+/gi, "[URL]").slice(0, 160);
    const page=safePage(window.App?.currentPage?.()), key=safeScope(scope)+"|"+page;
    const count=(errorGroups.get(key)?.count||0)+1;
    errorGroups.delete(key);
    errorGroups.set(key,{scope:safeScope(scope),page,at:new Date().toISOString(),count,resolved:false});
    if(safeScope(scope)!=="app.other")saveDiagnostics();
    errorLog.unshift({
      at: new Date().toISOString(),
      scope: String(scope || "app").slice(0, 40),
      code: String(code || err?.name || "").slice(0, 40),
      message
    });
    if (errorLog.length > MAX_ERRORS) errorLog.length = MAX_ERRORS;
  }
  function getErrors() { return errorLog.map(x => ({ ...x })); }
  function clearErrors() { errorLog.length = 0; errorGroups.clear(); try{localStorage.removeItem(diagKey);}catch{} }

  return {
    $, esc, maskNin, maskSensitiveText, uid, genCode, wCode, wName, roleLabel, entityLabel, getWilayasList,
    periodText, feeItem, feeValue, voteSentence, sharedExclusion, meetingDay, proxyBreakdown, memberAttendance, quorumSentence, eligibleGuest, canAttend, isRosterGuest,
    today, nowStr, fmtSize, badge, gaType, gaStatus, decStatus, assocStatus,
    getDeviceId, generateAutoVisa, reserveNumber, algeriaDate, buildPvQrText, renderQrHtml, pvQrDataUrl,
    recordError, getErrors, clearErrors, diagnostics, resolved,
    DEFAULT_FB_PROJECT_ID, DEFAULT_FB_AUTH_DOMAIN, DEFAULT_FB_DB_URL
  };
})();

window.AT_STATE = (() => {
  const U = window.AT_UTILS;
  const SCHEMA_VERSION = Number(window.AT_CONFIG?.schemaVersion || 2);
  const LOCAL_KEY = window.AT_CONFIG?.localKey || "ATDZ_STATE_RTDB_V2";
  const listeners = new Map();
  let saveQueue = Promise.resolve();

  /* ------------ Pub/Sub Store ------------ */
  function subscribe(topic, fn) {
    if (typeof fn !== "function") return () => {};
    if (!listeners.has(topic)) listeners.set(topic, new Set());
    listeners.get(topic).add(fn);
    return () => listeners.get(topic)?.delete(fn);
  }

  function emit(topic, payload) {
    const subs = listeners.get(topic);
    if (!subs) return;
    subs.forEach(fn => {
      try { fn(payload); } catch (e) { console.warn("Store listener error:", e); }
    });
  }

  /* ------------ حل التعارضات LWW ------------ */
  function isNewerRecord(incomingUpdatedAt, existingUpdatedAt, incomingRev = 0, existingRev = 0) {
    if (!existingUpdatedAt) return true;
    if (!incomingUpdatedAt) return Number(incomingRev || 0) >= Number(existingRev || 0);
    const tIn = Date.parse(incomingUpdatedAt);
    const tEx = Date.parse(existingUpdatedAt);
    if (!Number.isNaN(tIn) && !Number.isNaN(tEx)) {
      if (tIn > tEx) return true;
      if (tIn < tEx) return false;
    }
    return Number(incomingRev || 0) >= Number(existingRev || 0);
  }

  function emptyDirty() {
    return {
      clubs: [],
      deletedClubs: [],
      dossiers: [],
      wilayas: [],
      files: false,
      fileIds: [],
      deletedFiles: [],
      archive: false,
      archiveIds: [],
      correctionIds: [],
      audit: false,
      governance: false,
      count: 0
    };
  }

  // Older demo seeds used booleans instead of the ID arrays in the dirty queue.
  function normalizeDirty(raw) {
    const d = { ...emptyDirty(), ...(raw && typeof raw === "object" ? raw : {}) };
    for (const key of ["clubs", "deletedClubs", "dossiers", "wilayas", "fileIds", "deletedFiles", "archiveIds", "correctionIds"]) {
      const list = Array.isArray(d[key]) ? d[key] : (d[key] && typeof d[key] === "object" ? Object.values(d[key]) : []);
      d[key] = [...new Set(list.filter(id => typeof id === "string" && id))];
    }
    d.count = Math.max(0, Number(d.count) || 0);
    return d;
  }

  /* ------------ الترحيل الآمن بين إصدارات البيانات ------------ */
  function migrate(s) {
    const ver = Number(s.meta?.schemaVersion || 1);
    if (ver < 2) {
      if (Array.isArray(s.files)) {
        s.files = s.files.map(f => {
          if (!f) return f;
          const clean = { ...f };
          if (clean.driveId && clean.dataBase64) delete clean.dataBase64;
          if (!clean.verificationStatus) clean.verificationStatus = "verified";
          if (!clean.updatedAt) clean.updatedAt = new Date().toISOString();
          return clean;
        });
      }
      if (Array.isArray(s.candidates)) {
        s.candidates = s.candidates.map(c => ({ verificationStatus: "verified", ...c }));
      }
      if (Array.isArray(s.appeals)) {
        s.appeals = s.appeals.map(a => ({ verificationStatus: "verified", ...a }));
      }
      s.pendingQueue = Array.isArray(s.pendingQueue) ? s.pendingQueue : [];
      s.meta = { ...(s.meta || {}), schemaVersion: SCHEMA_VERSION };
    }
    return s;
  }

  function normalize(s) {
    const base = window.AT_SEED.build();
    Object.keys(base).forEach(k => {
      if (s[k] === undefined || (Array.isArray(base[k]) && !Array.isArray(s[k]))) s[k] = base[k];
    });
    const defSettings = window.AT_PERMS?.DEFAULT_SETTINGS || base.settings || {};
    const defPerms = window.AT_PERMS?.cloneDefaults ? window.AT_PERMS.cloneDefaults() : (base.permissions || {});
    s.settings = {
      ...defSettings,
      ...(s.settings || {}),
      firebaseProjectId: s.settings?.firebaseProjectId || U.DEFAULT_FB_PROJECT_ID,
      firebaseAuthDomain: s.settings?.firebaseAuthDomain || U.DEFAULT_FB_AUTH_DOMAIN,
      firebaseDatabaseURL: s.settings?.firebaseDatabaseURL || U.DEFAULT_FB_DB_URL
    };
    s.settings = window.AT_PERMS.getSettings(s.settings);
    s.permissions = { ...defPerms, ...(s.permissions || {}) };
    s.meta = { ...base.meta, schemaVersion: SCHEMA_VERSION, ...(s.meta || {}) };
    // Old clients persisted only a boolean. Recover the previous write set and queued IDs.
    const legacyFiles = s.sessionDirty?.files && !Array.isArray(s.sessionDirty.fileIds);
    s.sessionDirty = normalizeDirty(s.sessionDirty);
    if (legacyFiles) {
      const pending = new Set((s.pendingQueue || []).filter(op => op.kind?.startsWith("FILE_")).map(op => op.targetId));
      s.sessionDirty.fileIds = s.files.filter((f,i) => i < 80 || pending.has(f.id)).map(f => f.id);
    }
    s.pendingQueue = Array.isArray(s.pendingQueue) ? s.pendingQueue : [];

    migrate(s);

    const w58 = Array.isArray(window.AT_CONST?.DZ_WILAYAS_58) ? window.AT_CONST.DZ_WILAYAS_58 : [];
    const wExt = Array.isArray(window.AT_CONST?.DZ_WILAYAS_EXTENDED) ? window.AT_CONST.DZ_WILAYAS_EXTENDED : [];
    const allW = [...w58, ...wExt];
    allW.forEach(label => {
      const code = label.slice(0, 2);
      const name = label.slice(3);
      let ent = s.entities.find(e => e.type === "INSPECTION" && e.wilaya === code);
      if (!ent) {
        ent = { id: `ENT-INS-${code}`, type: "INSPECTION", wilaya: code, name: `المفتشية لولاية ${name}`, email: `inspection.${code}@sports.gov.dz`, username: `INS-${code}`, code: `INS-${code}-5555`, active: true, createdAt: U.today() };
        s.entities.push(ent);
      }
      if (!s.accounts.some(a => a.role === "INSPECTION" && a.wilaya === code)) {
        s.accounts.push({ username: ent.username || `INS-${code}`, code: ent.code || `INS-${code}-5555`, role: "INSPECTION", wilaya: code, name: ent.name, entityId: ent.id });
      }
    });
    window.AT_SEED.cleanDemoNames?.(s);
    return s;
  }

  const IDB_STATE_DB = "atdz_state";
  const IDB_STATE_STORE = "snapshots";
  let idbFallbackActive = false;
  let quotaToastShown = false;
  let stateWriteSeq = 0, localSeq=0, baseSeq=0;
  let localStatus="unknown", mirrorOK=false, lastWrite=Promise.resolve(false);
  let loadedState=null,loadedDirty=null,loadedQueue=null;
  const seqOf=x=>Number.isSafeInteger(x?._localSeq)?x._localSeq:0;
  function storageFail(){
    idbFallbackActive=false;
    localStatus="failed";
    if(!quotaToastShown)window.UI?.toast?.("تعذّر تأكيد حفظ التعديلات على الجهاز. توقفت الاعتمادات الحساسة مؤقتًا. أبقِ الصفحة مفتوحة وحرّر مساحة.","err");
    quotaToastShown=true;
    return false;
  }

  function openStateDb() {
    if (typeof indexedDB === "undefined" || typeof indexedDB?.open !== "function") {
      return Promise.resolve(null);
    }
    return new Promise(resolve => {
      try {
        const req = indexedDB.open(IDB_STATE_DB, 1);
        let expired=false;
        const timeout=setTimeout(()=>{ expired=true; resolve(null); },4000);
        req.onblocked=()=>{expired=true;clearTimeout(timeout);resolve(null);};
        req.onupgradeneeded = () => {
          clearTimeout(timeout);
          const db = req.result;
          if(expired){db.close();return;}
          if (db?.objectStoreNames && !db.objectStoreNames.contains(IDB_STATE_STORE)) {
            db.createObjectStore(IDB_STATE_STORE);
          }
        };
        req.onsuccess = () => {
          clearTimeout(timeout);
          const db = req.result;
          if(expired){db.close();return;}
          if (!db?.objectStoreNames?.contains?.(IDB_STATE_STORE)) {
            try { db?.close?.(); } catch {}
            resolve(null);
            return;
          }
          resolve(db);
        };
        req.onerror = () => {
          clearTimeout(timeout); U.recordError?.("state.idbOpen", req.error);
          resolve(null);
        };
      } catch (err) {
        U.recordError?.("state.idbOpen", err);
        resolve(null);
      }
    });
  }

  function idbWriteState(json) {
    if (typeof indexedDB === "undefined") return Promise.resolve(false);
    const seq = ++stateWriteSeq;
    const projectId = window.AT_CONFIG?.firebase?.projectId || "";
    return openStateDb().then(db => {
      if (!db || seq !== stateWriteSeq) {
        try { db?.close?.(); } catch {}
        return false;
      }
      return new Promise(resolve => {
        try {
          const tx = db.transaction(IDB_STATE_STORE, "readwrite");
          tx.objectStore(IDB_STATE_STORE).put({ json, savedAt: new Date().toISOString(), projectId }, LOCAL_KEY);
          tx.oncomplete = () => { try { db.close(); } catch {} resolve(true); };
          tx.onabort = tx.onerror = () => {
            U.recordError?.("state.idbWrite", tx.error);
            try { db.close(); } catch {}
            resolve(false);
          };
        } catch (err) {
          U.recordError?.("state.idbWrite", err);
          try { db.close(); } catch {}
          resolve(false);
        }
      });
    });
  }

  async function restoreStateFromIdb() {
    const initial=window.state, writes=stateWriteSeq;
    const edits=initial?.sessionDirty, owner=window.currentUser;
    const db = await openStateDb();
    if (!db) return false;
    let record = null;
    try {
      record = await new Promise(resolve => {
        const tx = db.transaction(IDB_STATE_STORE, "readonly");
        tx.onabort=tx.onerror=()=>resolve(null);
        const req = tx.objectStore(IDB_STATE_STORE).get(LOCAL_KEY);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => {
          U.recordError?.("state.idbRead", req.error);
          resolve(null);
        };
      });
    } catch (err) {
      U.recordError?.("state.idbRead", err);
    } finally {
      try { db.close(); } catch {}
    }
    if (!record?.json) return false;
    try {
      const parsed = JSON.parse(record.json);
      const project = window.AT_CONFIG.firebase.projectId;
      if (!parsed || !Array.isArray(parsed.associations) || parsed.meta?.projectId !== project ||
          parsed.settings?.firebaseProjectId !== project ||
          parsed.pendingQueue?.some?.(op => op.kind === "FIRESTORE_BATCH")) {
        return false;
      }
      const current = window.state;
      const isFallback = !current || current.meta?.fallbackSeed === true;
      const noLocalEdits = !Number(current?.sessionDirty?.count || 0) && !(current?.pendingQueue?.length);
      const idbNewer = Number(parsed.meta?.rev || 0) > Number(current?.meta?.rev || 0);
      if(current!==initial || edits!==current?.sessionDirty || writes!==stateWriteSeq || owner!==window.currentUser)return false;
      const seq=seqOf(parsed);
      if(current===loadedState && seq && baseSeq===seq)mirrorOK=true;
      localSeq=Math.max(localSeq,seq);
      const sameModel=(parsed.meta?.demoModelId||parsed.meta?.demoModel||"")===(current?.meta?.demoModelId||current?.meta?.demoModel||"");
      const continuation=current===loadedState && current?.sessionDirty===loadedDirty && current?.pendingQueue===loadedQueue && parsed._localParent===baseSeq && seq>baseSeq && sameModel &&
        Number(parsed.meta?.rev||0)>=Number(current?.meta?.rev||0);
      const legacy=!seq&&!baseSeq&&idbNewer&&sameModel&&noLocalEdits;
      if ((isFallback && noLocalEdits) || continuation || legacy) {
        delete parsed._localSeq;
        delete parsed._localParent;
        mirrorOK=true;
        localStatus="indexedDB";idbFallbackActive=true;
        window.state = normalize(parsed);
        emit("state:changed", { source: "idb-restore" });
        return true;
      }
    } catch (err) {
      U.recordError?.("state.idbParse", err);
    }
    return false;
  }

  function getStorageStatus() {
    return {
      status:localStatus, mirrorOK, idbFallback: idbFallbackActive,
      idbSupported: typeof indexedDB !== "undefined" && typeof indexedDB?.open === "function"
    };
  }

  function loadLocal() {
    try {
      // Keep the other project's database and queue intact, even on a full device.
      const raw=localStorage.getItem(LOCAL_KEY);
      const r=JSON.parse(raw || localStorage.getItem("associatech_dz_v20_modular") || "null");
      const project=window.AT_CONFIG.firebase.projectId;
      if (r && Array.isArray(r.associations) && r.meta?.projectId===project &&
          r.settings?.firebaseProjectId===project &&
          !r.pendingQueue?.some?.(op=>op.kind==="FIRESTORE_BATCH")) {
        baseSeq=seqOf(r);localSeq=Math.max(localSeq,baseSeq);
        delete r._localSeq;delete r._localParent;
        localStatus="localStorage";
        loadedState=normalize(r);loadedDirty=loadedState.sessionDirty;loadedQueue=loadedState.pendingQueue;
        return loadedState;
      }
    } catch (err) {
      U.recordError?.("state.loadLocal", err);
    }
    const initial=normalize(window.AT_SEED.build());
    initial.meta.fallbackSeed=true;
    baseSeq=0; loadedState=null; return initial;
  }

  function clearLocalBackups(keepKey = "") {
    try {
      const prefixes = [`${LOCAL_KEY}_backup_`, `${LOCAL_KEY}_demo_backup_`];
      const toRemove = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k !== keepKey && prefixes.some(p => k.startsWith(p))) toRemove.push(k);
      }
      toRemove.forEach(k => { try { localStorage.removeItem(k); } catch {} });
    } catch (err) {
      U.recordError?.("state.clearBackups", err);
    }
  }

  function serializeStateForLocal(stateObj) {
    const src = stateObj || window.state;
    const settings = window.AT_PERMS?.withoutBridgeSecrets ? window.AT_PERMS.withoutBridgeSecrets(src?.settings) : src?.settings;
    return JSON.stringify({ ...src, settings }, function(k, v) { return k === "name" && this.labelBox ? "عضو" : v; });
  }

  function saveLocalBackup(stateObj, prefix = "backup") {
    const key = `${LOCAL_KEY}_${prefix}_${Date.now()}`;
    let json = "";
    try { json = serializeStateForLocal(stateObj); } catch (err) { U.recordError?.("state.serializeBackup", err); return { ok: false, key: "" }; }
    clearLocalBackups();
    try {
      localStorage.setItem(key, json);
      return { ok: true, key };
    } catch (err) {
      U.recordError?.("state.saveLocalBackup", err);
      if (prefix === "backup") {
        let prevLocal = null;
        try { prevLocal = localStorage.getItem(LOCAL_KEY); localStorage.removeItem(LOCAL_KEY); } catch {}
        try {
          localStorage.setItem(key, json);
          return { ok: true, key };
        } catch (retryErr) {
          U.recordError?.("state.saveLocalBackupRetry", retryErr);
          if (prevLocal !== null) { try { localStorage.setItem(LOCAL_KEY, prevLocal); } catch {} }
        }
      }
      return { ok: false, key: "" };
    }
  }

  // Local sequencing is independent of the server revision, never part of the synced state.
  function persistLocal() {
    const seq=localSeq=Math.max(localSeq+1,Date.now());
    let json;
    try { json=serializeStateForLocal({...window.state,_localSeq:seq,_localParent:baseSeq}); }
    catch(err){ U.recordError?.("state.serialize",err); return Promise.resolve(storageFail()); }
    let primary=false;
    try {
      localStorage.setItem(LOCAL_KEY,json);
      primary=true;baseSeq=seq;
      idbFallbackActive=false;localStatus="localStorage";quotaToastShown=false;
      U.resolved?.("state.localStorage");
    } catch(err) {
      localStatus="pending";idbFallbackActive=false;
      U.recordError?.("state.localStorage",err,err?.name||"QUOTA_EXCEEDED");
    }
    const mirror=idbWriteState(json).catch(err=>{U.recordError?.("state.idbWrite",err);return false;}).then(ok=>{
      if(seq!==localSeq)return lastWrite;
      mirrorOK=ok;
      if(ok)U.resolved?.("state.idbWrite");
      if(primary)return true;
      if(!ok)return storageFail();
      localStatus="indexedDB";idbFallbackActive=true;
      if(!quotaToastShown)window.UI?.toast?.("تم تأكيد الحفظ الاحتياطي على هذا الجهاز في IndexedDB.","warn");
      quotaToastShown=true;
      return true;
    });
    return lastWrite=primary?Promise.resolve(true):mirror;
  }

  function enqueueSyncOp(op) {
    if (!window.state || !op || !op.id) return;
    const q = Array.isArray(window.state.pendingQueue) ? [...window.state.pendingQueue] : [];
    const idx = q.findIndex(x => x.id === op.id);
    const nextItem = {
      id: op.id,
      kind: op.kind || "GENERIC",
      targetId: op.targetId || "",
      label: op.label || op.id,
      createdAt: idx >= 0 ? (q[idx].createdAt || q[idx].updatedAt) : new Date().toISOString(),
      retries: Number((idx >= 0 ? q[idx].retries : 0) || 0) + 1,
      lastError: op.lastError || "",
      updatedAt: new Date().toISOString(),
      payload: op.payload || null
    };
    if (idx >= 0) q[idx] = nextItem;
    else q.unshift(nextItem);
    // Never evict unacknowledged work. Entries already coalesce by operation ID.
    window.state.pendingQueue = q;
    persistLocal();
    emit("sync:queue", window.state.pendingQueue);
    window.AT_SYNC?.setCloud?.(Boolean(window.FB));
  }

  function dequeueSyncOp(opId) {
    if (!window.state || !Array.isArray(window.state.pendingQueue)) return;
    const prevLen = window.state.pendingQueue.length;
    window.state.pendingQueue = window.state.pendingQueue.filter(x => x.id !== opId);
    if (window.state.pendingQueue.length !== prevLen) {
      persistLocal();
      emit("sync:queue", window.state.pendingQueue);
      window.AT_SYNC?.setCloud?.(Boolean(window.FB));
    }
  }

  function getSyncQueue() {
    return Array.isArray(window.state?.pendingQueue) ? window.state.pendingQueue : [];
  }

  function markSessionDirty(opts = {}) {
    if(window.state.meta)delete window.state.meta.fallbackSeed;
    const d = normalizeDirty(window.state.sessionDirty);
    const nowIso = new Date().toISOString();
    if (opts.clubId) {
      if (!d.clubs.includes(opts.clubId)) d.clubs.push(opts.clubId);
      const club = window.state.associations?.find(a => a.id === opts.clubId);
      if (club) club.updatedAt = nowIso;
    }
    if (Array.isArray(opts.clubs)) {
      opts.clubs.forEach(cid => {
        if (cid && !d.clubs.includes(cid)) d.clubs.push(cid);
        const club = window.state.associations?.find(a => a.id === cid);
        if (club) club.updatedAt = nowIso;
      });
    }
    if (opts.deletedClubId && !d.deletedClubs.includes(opts.deletedClubId)) d.deletedClubs.push(opts.deletedClubId);
    if (opts.dossierId && !d.dossiers.includes(opts.dossierId)) d.dossiers.push(opts.dossierId);
    if (opts.wilaya && !d.wilayas.includes(opts.wilaya)) d.wilayas.push(opts.wilaya);
    if (opts.files || opts.fileIds?.length) d.files = true;
    if (opts.fileIds?.length) d.fileIds = [...new Set([...d.fileIds, ...opts.fileIds])];
    if (opts.deletedFileId) d.fileIds = d.fileIds.filter(id => id !== opts.deletedFileId);
    if (opts.deletedFileId && !d.deletedFiles.includes(opts.deletedFileId)) d.deletedFiles.push(opts.deletedFileId);
    if (opts.archive) d.archive = true;
    if (opts.archiveId && !d.archiveIds.includes(opts.archiveId)) d.archiveIds.push(opts.archiveId);
    if (opts.correctionId && !d.correctionIds.includes(opts.correctionId)) d.correctionIds.push(opts.correctionId);
    if (opts.audit) d.audit = true;
    if (opts.governance || (!opts.clubId && !opts.clubs?.length && !opts.deletedClubId && !opts.dossierId && !opts.files && !opts.archive && !opts.archiveId && !opts.correctionId)) {
      d.governance = true;
    }
    d.count = Number(d.count || 0) + 1;
    window.state.sessionDirty = d;
  }

  // Take a short-lived undo log just before an official decision (after modal input).
  // Keep record identity and untouched collections, including the pending delivery queue.
  let committing=false;
  function decision(...records) {
    if(committing)throw Error("DECISION_BUSY");
    const state=window.state, owner=window.currentUser;
    const permissions=state.permissions;
    const lists=["associations","representatives","dossiers","results","candidates","appeals","archive","files","notifications","auditLogs","accounts"];
    const before=lists.filter(k=>Array.isArray(state[k])).map(k=>[k,state[k].slice()]);
    const rows=[...new Set(records.filter(Boolean))].map(row=>[row,JSON.parse(JSON.stringify(row))]);
    return async opts=>{
      if(state!==window.state || owner!==window.currentUser)throw Error("SESSION_CHANGED");
      const delta=before.map(([k,old])=>{
        const existing=new Set(old), after=new Set(state[k]);
        return [k,new Set(state[k].filter(x=>!existing.has(x))),old.map((x,i)=>[x,i]).filter(([x])=>!after.has(x))];
      });
      function undo(){
        if(opts.permissionsChanged)state.permissions=permissions;
        for(const [row,prev] of rows){
          for(const k of Object.keys(row))if(!Object.hasOwn(prev,k))delete row[k];
          Object.assign(row,prev);
        }
        for(const [k,added,removed] of delta){
          if(added.size)state[k]=state[k].filter(x=>!added.has(x));
          for(const [x,i] of removed)if(!state[k].includes(x))state[k].splice(i,0,x);
        }
      }
      committing=true;
      try { return await window.AT_STATE.saveState({...opts,requireLocal:true,owner,state}); }
      catch(err){if(err.message==="LOCAL_SAVE_FAILED"||err.message==="SESSION_CHANGED")undo();throw err;}
      finally{committing=false;}
    };
  }

  async function saveState(clubIdOrOpts) {
    const opts = typeof clubIdOrOpts === "string"
      ? { clubId: clubIdOrOpts, audit: true }
      : (clubIdOrOpts || { governance: true, audit: true });

    if(clubRestricted())throw Error("CLUB_ACCESS_RESTRICTED");
    const runSave = async () => {
      const {requireLocal,owner,state,permissionsChanged,...fields}=opts;
      if(requireLocal && (owner!==window.currentUser||state!==window.state))throw Error("SESSION_CHANGED");
      const previous=window.state.sessionDirty;
      const modified=fields.clubId && window.state.associations.find(x=>x.id===fields.clubId);
      const priorDate=modified?.updatedAt;
      markSessionDirty(fields);
      const dirty=window.state.sessionDirty;
      const saved=persistLocal();
      if(requireLocal){
        if(!await saved){
          if(state.sessionDirty===dirty)state.sessionDirty=previous;
          if(modified){
            if(priorDate===undefined)delete modified.updatedAt;
            else modified.updatedAt=priorDate;
          }
          throw Error("LOCAL_SAVE_FAILED");
        }
        committing=false;
        if(owner!==window.currentUser||state!==window.state)throw Error("SESSION_SAVED");
      }
      emit("state:changed", { source: "local", opts:fields });

      const syncMode = window.AT_PERMS?.getSettings ? (window.AT_PERMS.getSettings().syncMode || "realtime") : "realtime";
      if (syncMode === "realtime" && window.FB && window.AT_SYNC) {
        await window.AT_SYNC.flushSessionChanges(false);
      } else if (window.AT_SYNC) {
        window.AT_SYNC.setCloud(Boolean(window.FB));
      }
    };

    saveQueue = saveQueue.then(runSave, runSave);
    return saveQueue;
  }

  /* حساب النصاب القانوني: استثناء الحاضرين دون تصويت وحساب ⌈2/3⌉ من المصوتين المسددين */
  // The club owns the permanent register. Legacy clubs may only have a dossier.
  // Never infer a new register from a meeting if a register already exists.
  const rosterRows = rows => Object.values(rows || {}).filter(Boolean);
  const isGuest = U.isRosterGuest;
  function registrationClosed(a) {
    return !!(a?.registrationConfirmedAt || a?.initialRegistrationConfirmedAt ||
      a?.initialRegistrationConfirmed===true || a?.registrationConfirmed===true ||
      a?.boardTransition || window.state.dossiers?.some(d=>d.assocId===a?.id && !d.deleted &&
      (d.appointmentConfirmed || d.repSession || ["HELD","ARCHIVED","ACCREDITED"].includes(d.status))));
  }
  function clubRestricted(){
    const u=window.currentUser;
    if(u?.role!=="CLUB")return false;
    const a=window.state.associations.find(c=>c.id===u.assocId);
    return !a || !u.code || u.code!==a.accessCode;
  }
  function canManageRegister(a){
    const u=window.currentUser;
    return !!a && !fieldLock(a.id) && (u?.role==="ADMIN-ALL" ||
      u?.role==="DJS-BUREAU" && a.wilaya===u.wilaya);
  }
  function canStrike(a){
    return canManageRegister(a) && window.currentUser.role==="DJS-BUREAU" && window.AT_PERMS.hasPerm("members.remove");
  }
  function memberExit(a,m,source,reason,reportId=""){
    if(!a||!m)return;
    a.membershipHistory=[...rosterRows(a.membershipHistory),{source,reason,reportId,
      memberKey:m.mailId||m.ninTag||"",position:m.position||"",date:new Date().toISOString()}];
  }
  function registeredMembers(a, state=window.state) {
    if(!a)return [];
    const source=a.members!=null || a.registerEstablished ? a.members :
      state.dossiers.filter(d=>d.assocId===a.id && d.members!=null).slice(-1)[0]?.members;
    return rosterRows(source).filter(m=>!isGuest(m));
  }
  function splitRoster(d) {
    const rows=rosterRows(d?.members);
    return {members:rows.filter(m=>!isGuest(m)),guests:rows.filter(isGuest)};
  }
  function meetingReport(d,state=window.state) {
    const same=r=>r.dossierId===d.id && r.assocId===d.assocId && !r.deleted &&
      (!r.wilaya || r.wilaya===d.wilaya) && (!d.repId || !r.repId || r.repId===d.repId) &&
      Number(r.convocationRound||1)===Number(d.convocationRound||1) &&
      (!r.sessionId || !d.repSession?.codeHash || r.sessionId==="RS-"+d.repSession.codeHash.slice(0,32));
    const records=[...rosterRows(state.results),...rosterRows(state.archive)].filter(same);
    return records.find(r=>r.attendanceSheet)||records[0]||null;
  }
  // Keep the administrative status independent of the assigned phone's state.
  const fieldLabels={
    RESERVED:"تحميل التكليف بانتظار تأكيد الاستلام",RECEIVED:"تم استلام التكليف",
    ATTENDANCE:"تسجيل الحضور",QUORUM:"تم حصر النصاب",OPEN:"افتُتحت الأشغال",
    AGENDA:"عرض جدول الأعمال",VOTING:"التصويت جارٍ",FINISHED:"بانتظار إرسال المحضر",
    PAUSED:"توقف مؤقت بطلب الممثل",EMERGENCY:"تعذّر إتمام المهمة — تدخل إداري مطلوب",
    NOT_HELD:"لم تنعقد — تدخل إداري مطلوب"
  };
  function fieldRecord(d,state=window.state){
    if(!d?.repSession?.codeHash || d.status!=="APPROVED")return null;
    const sid="RS-"+d.repSession.codeHash.slice(0,32);
    const record=(state.fieldReports||[]).find(r=>r?.sessionId===sid && !r.deleted &&
      r.assocId===d.assocId && r.dossierId===d.id && r.wilaya===d.wilaya && r.repId===d.repId &&
      ((r.id==="LIVE-"+sid && r.documentKind==="SESSION_PROGRESS" &&
        Number(r.convocationRound)===Number(d.convocationRound||1) && Object.hasOwn(fieldLabels,r.phase)) ||
        (r.id==="NH-"+sid && r.documentKind==="NOT_HELD")));
    if(!record)return null;
    const phase=record.documentKind==="NOT_HELD"?"NOT_HELD":record.phase;
    return {...record,phase,label:fieldLabels[phase],review:["NOT_HELD","EMERGENCY"].includes(phase)};
  }
  function activeAppointment(d,state=window.state){
    return d.status==="APPROVED" && !!d.submittedAt && !!d.time && !d.deleted && !fieldRecord(d,state)?.review;
  }
  function fieldLock(aid,state=window.state){
    for(const d of state.dossiers||[]){
      if(d.assocId!==aid || d.deleted)continue;
      const record=fieldRecord(d,state);
      if(record)return record;
    }
    return null;
  }
  function canAmendMeeting(d) {
    return !!d && !fieldLock(d.assocId) && ["PENDING","APPROVED"].includes(d.status) &&
      Number(d.convocationRound||1)===1 && !d.noQuorumReportId && !d.deleted &&
      !d.startedAt && !d.sessionStarted && !d.sessionStartedAt && !rosterRows(d.attendanceSheet).length &&
      !d.sessionClosed && !d.approvedReportId && !d.repSession?.cancelled && !d.repSession?.revoked &&
      !d.repSession?.canceled && !d.cancelledAt && !d.canceledAt &&
      !d.repSession?.started && !d.repSession?.startedAt && !d.repSession?.deviceId &&
      !d.repSession?.closed && !d.repSession?.paused && !meetingReport(d);
  }
  function draftRoster(d) {
    return d.status==="PENDING" && !d.appointmentConfirmed && !d.repSession && canAmendMeeting(d);
  }

  function calculateQuorum(dossierOrMembers) {
    const members = rosterRows(Array.isArray(dossierOrMembers) ? dossierOrMembers : dossierOrMembers?.members);
    const settings = window.AT_PERMS?.getSettings ? window.AT_PERMS.getSettings() : {};
    const num = Math.max(1, Number(settings.quorumNumerator || 2));
    const den = Math.max(1, Number(settings.quorumDenominator || 3));

    const votingMembers = members.filter(m => !isGuest(m));
    const nonVotingMembers = members.filter(isGuest);
    const paidVotingMembers = votingMembers.filter(m => m.paid);
    const unpaidVotingMembers = votingMembers.filter(m => !m.paid);
    const quorumRequired = dossierOrMembers && !Array.isArray(dossierOrMembers) && Number(dossierOrMembers.convocationRound || 1) >= 2
      ? 1
      : Math.max(1, Math.ceil((paidVotingMembers.length * num) / den));

    return {
      total: members.length,
      votingCount: votingMembers.length,
      nonVotingCount: nonVotingMembers.length,
      paidVotingCount: paidVotingMembers.length,
      unpaidVotingCount: unpaidVotingMembers.length,
      quorumRequired,
      ratioLabel: Number(dossierOrMembers?.convocationRound || 1) >= 2 ? "الدعوة الثانية — مصوّت مسدّد واحد على الأقل" : `${num}/${den}`
    };
  }

  // Per-type default and explicit title overrides. Quorum is deliberately independent.
  function agendaPolicyKey(value) {
    return String(value ?? "").normalize("NFKC").trim().replace(/^\[إلزامي\]\s*/u, "").replace(/\s+/gu, " ").trim();
  }

  function executiveVoteAllowed(type, title, settings = window.AT_PERMS?.getSettings?.() || {}) {
    if (!["AGO", "AGEx"].includes(type)) return true;
    const entry = settings.executiveVotePolicy?.[type] || {};
    const key = agendaPolicyKey(title);
    const keys = values => Object.values(values || {}).map(agendaPolicyKey).filter(Boolean);
    // Denial wins on malformed/contradictory imported or legacy settings.
    if (key && keys(entry.denyTitles).includes(key)) return false;
    if (key && keys(entry.allowTitles).includes(key)) return true;
    return entry.defaultAllowed === true;
  }

  function eligibleAgendaVoters(attendance, type, title, settings) {
    const allowExecutive = executiveVoteAllowed(type, title, settings);
    return attendance.filter(m => m.signed === true && m.paid === true && !isGuest(m) &&
      (allowExecutive || m.category !== "EXECUTIVE")).length;
  }

  // Shared ballot rules (mirrored verbatim in the Apps Script bridge).
  function candidateGroup(c) {
    if (["PRESIDENT","EXECUTIVE"].includes(c.candidateGroup)) return c.candidateGroup;
    const p = String(c.position || "").trim();
    if (["رئيس الجمعية","رئيس","رئاسة الجمعية"].includes(p)) return "PRESIDENT";
    if (["عضو المكتب التنفيذي","المكتب التنفيذي","عضو تنفيذي","نائب الرئيس","الأمين العام","أمين المال","نائب الأمين العام"].includes(p)) return "EXECUTIVE";
    return "";
  }
  function auditorNames(value) {
    const input = typeof value === "string" ? value.split(/\r?\n/) : Object.values(value || {});
    return [...new Set(input.map(x => String(x || "").normalize("NFKC").trim().replace(/\s+/gu," ")).filter(Boolean))];
  }
  function ballotPlan(d, candidates, allowExecutive) {
    const agenda = Object.values(d.agenda || {}).map(String);
    const auditorTitle = "انتخاب محافظ الحسابات";
    const isAuditor = x => /(?:انتخاب|اختيار|تعيين|اقتراح).*(?:محافظ|محافظي|محافظو) الحسابات/u.test(x);
    const isElection = x => /انتخاب.*(?:رئيس|رئاسة|المكتب التنفيذي)/u.test(x);
    const names = auditorNames(d.auditorCandidates);
    const items = [];
    const add = (title,kind,options=[],seats=1) => items.push({id:"A-"+(items.length+1),title,kind,executiveAllowed:allowExecutive(d.type,title),candidates:options,seats});
    let auditorAdded=false;
    for (const title of agenda) {
      if (d.type==="AGE" && isElection(title)) continue;
      if (isAuditor(title)) {
        if (!auditorAdded) {
          if(names.length<3||names.length>100||names.some(n=>n.length>180))throw Error("REP_AUDITOR_CANDIDATES_REQUIRED");
          add(title,"AUDITOR",names.map((name,i)=>({id:"AUD-"+(i+1),name})));auditorAdded=true;
        }
      } else add(title,"YES_NO_ABSTAIN");
    }
    if(names.length && !auditorAdded) {
      if(names.length<3||names.length>100||names.some(n=>n.length>180))throw Error("REP_AUDITOR_CANDIDATES_REQUIRED");
      add(auditorTitle,"AUDITOR",names.map((name,i)=>({id:"AUD-"+(i+1),name})));
    }
    if(d.type==="AGE"){
      const seats=Number(d.executiveSeats);
      if(!Number.isInteger(seats)||seats<1||seats>100)throw Error("REP_EXECUTIVE_SEATS_REQUIRED");
      const approved=Object.values(candidates||{}).filter(c=>c&&c.status==="APPROVED"&&c.dossierId===d.id);
      const options=group=>approved.filter(c=>candidateGroup(c)===group).map(c=>({id:String(c.id),name:String(c.name||"")}));
      const presidents=options("PRESIDENT"), executives=options("EXECUTIVE");
      if(!presidents.length||executives.length<seats||
          [...presidents,...executives].some(c=>!/^[A-Za-z0-9_-]{1,180}$/.test(c.id)||!c.name)||
          new Set([...presidents,...executives].map(c=>c.id)).size!==presidents.length+executives.length)throw Error("REP_ELECTION_CANDIDATES_REQUIRED");
      add("انتخاب رئيس الجمعية","PRESIDENT",presidents);
      add("انتخاب أعضاء المكتب التنفيذي","EXECUTIVE",executives,seats);
    }
    return items;
  }
  // Each runoff is limited to the tied/remaining candidates and remaining seats.
  function evaluateBallot(item, rounds, cap) {
    let pool=item.candidates.slice(), remaining=item.seats, elected=[], history=[];
    const validInt=x=>Number.isInteger(x)&&x>=0;
    if (!Array.isArray(rounds)||rounds.length<1||rounds.length>20) throw Error("REP_BALLOT_INVALID");
    for(const [index,r] of rounds.entries()){
      if(!remaining||!pool.length||!r||!validInt(r.ballotsCast)||!validInt(r.blank)||r.ballotsCast>cap||r.blank>r.ballotsCast)throw Error("REP_BALLOT_INVALID");
      const expressed=r.ballotsCast-r.blank, votes=Array.isArray(r.candidateVotes)?r.candidateVotes:[];
      if(votes.length!==pool.length||new Set(votes.map(v=>v.candidateId)).size!==pool.length||
        votes.some(v=>!pool.some(c=>c.id===v.candidateId)||!validInt(v.votes)||v.votes>expressed))throw Error("REP_BALLOT_INVALID");
      const sum=votes.reduce((n,v)=>n+v.votes,0);
      if(sum<expressed||sum>expressed*remaining)throw Error("REP_BALLOT_INVALID");
      const ranked=pool.map(c=>({...c,votes:votes.find(v=>v.candidateId===c.id).votes})).sort((a,b)=>b.votes-a.votes);
      const positive=ranked.filter(c=>c.votes>0);
      const cutoff=positive.length>=remaining?positive[remaining-1].votes:0;
      const secure=positive.filter(c=>c.votes>cutoff);
      const tied=ranked.filter(c=>c.votes===cutoff);
      const slots=remaining-secure.length;
      const winners=tied.length<=slots&&cutoff>0?[...secure,...tied]:secure;
      elected.push(...winners.map(({id,name})=>({id,name})));
      remaining-=winners.length;
      pool=remaining?(cutoff>0?tied.filter(c=>!winners.some(w=>w.id===c.id)):ranked.filter(c=>!winners.some(w=>w.id===c.id))):[];
      history.push({round:index+1,ballotsCast:r.ballotsCast,blank:r.blank,candidateVotes:ranked.map(c=>({candidateId:c.id,name:c.name,votes:c.votes})),elected:winners.map(c=>c.id),remainingSeats:remaining});
    }
    return {ballotId:item.id,title:item.title,kind:item.kind,seats:item.seats,executiveAllowed:item.executiveAllowed,eligibleVoterCount:cap,rounds:history,elected,remainingSeats:remaining,nextCandidates:pool.map(({id,name})=>({id,name})),resolved:remaining===0};
  }

  /* القفل التلقائي للجمعية الانتخابية عند وجود طعن قيد الانتظار */
  function hasPendingAgeAppeal(assocId, dossierId) {
    if (window.AT_PERMS?.getSettings && window.AT_PERMS.getSettings().enforceAgeAppealLock === false) return false;
    const d = dossierId
      ? window.state.dossiers.find(x => x.id === dossierId)
      : window.state.dossiers.filter(x => x.assocId === assocId).slice(-1)[0];
    if (!d || d.type !== "AGE") return false;
    return window.state.appeals.some(a=>a.status==="PENDING"&&a.appealType==="CANDIDACY"&&a.assocId===assocId&&a.dossierId===d.id);
  }

  /* كشف تعدد العهدات عبر رقم التعريف الوطني (NIN) */
  // Match legacy presidents against protected records without merging identical masks.
  const legacyTags=new Map();
  async function prepareLegacyTags(){
    const state=window.state;
    if(!state||!window.crypto?.subtle)return;
    const presidents=(state.associations||[]).map(a=>registeredMembers(a,state).find(m=>m.position==="رئيس الجمعية"));
    const historical=[...(state.archive||[]),...(state.results||[])];
    if(!presidents.some(p=>p?.ninTag)&&!historical.some(a=>a.presidentTag))return;
    const pending=new Set([...presidents.map(p=>p?.nin),...historical.map(a=>a.presidentNin)]
      .filter(n=>/^[0-9]{15,18}$/.test(n)&&!legacyTags.has(n)));
    await Promise.all([...pending].map(async n=>{
      const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode("ATDZ-NIN2|"+n));
      legacyTags.set(n,Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,"0")).join(""));
    }));
    if(pending.size&&window.state===state)emit("state:changed",{source:"remote"});
  }
  function detectNinConflicts() {
    const byNin = new Map();
    const addEntry = (nin, assocId, assocName, wilaya, source, name,tag) => {
      const cleanNin = String(nin || "").trim();
      if (!cleanNin || cleanNin.length < 5) return;
      if(!tag && /x/.test(cleanNin))return;
      const group=tag||legacyTags.get(cleanNin)||cleanNin;
      if (!byNin.has(group)) byNin.set(group, []);
      const list = byNin.get(group);
      if (!list.some(x => x.assocId === assocId)) {
        list.push({ nin: cleanNin, assocId, assocName, wilaya, source, name });
      }
    };

    (window.state.archive || []).forEach(arc => {
      if (arc.presidentNin) addEntry(arc.presidentNin, arc.assocId, arc.assocName, arc.wilaya, "أرشيف معتمد", arc.presidentName,arc.presidentTag);
    });
    (window.state.results || []).filter(r => r.accredited && r.presidentNin).forEach(r => {
      addEntry(r.presidentNin, r.assocId, r.assocName, r.wilaya, "محضر معتمد", r.presidentName,r.presidentTag);
    });
    (window.state.associations || []).filter(a => a.status === "نشطة").forEach(a => {
      const pres = registeredMembers(a).find(m => m.position === "رئيس الجمعية");
      if (pres?.nin) addEntry(pres.nin, a.id, a.name, a.wilaya, "مكتب تنفيذي نشط", pres.name,pres.ninTag);
    });

    const conflicts = [];
    byNin.forEach((entries, nin) => {
      if (entries.length > 1) {
        conflicts.push({
          nin:entries[0].nin,
          personName: entries[0].name || "غير محدد",
          count: entries.length,
          entries
        });
      }
    });
    return conflicts;
  }

  // Only explicitly selected scalar values enter the diff. Never snapshot a record.
  const auditFields={
    status:"الحالة",place:"المكان",submittedAt:"التاريخ",time:"التوقيت",inspectionNote:"الملاحظات",
    inspectionVisa:"التأشيرة",count:"العدد",paid:"التسديد",active:"التفعيل",stage:"المرحلة",
    email:"البريد",notificationEmail:"بريد الإشعارات",phone:"الهاتف",centralEmail:"البريد المركزي",
    driveSyncUrl:"رابط الجسر",mailMode:"نمط البريد",syncMode:"المزامنة",maxFileKB:"حجم الملف",
    allowUnpaidAttendance:"حضور غير المسدد",quorumNumerator:"بسط النصاب",quorumDenominator:"مقام النصاب",
    minVisaLength:"طول التأشيرة",enableExtendedWilayas:"الولايات الموسعة",enforceReasonRequired:"التعليل",
    enforceAgeAppealLock:"قفل الطعون",allowProxies:"الوكالات",proxyLimit:"حد الوكالات",
    proxyVoteTypes:"تصويت الوكالات",allowExecutiveProxyVote:"وكالة عضو المكتب",executiveVotePolicy:"تصويت المكتب",
    credentialState:"صلاحية الرمز",repId:"الممثل",appointmentConfirmed:"تأكيد الموعد"
  };
  function diff(before,after,permissions=false){
    const rows=[];
    const labels=permissions?Object.fromEntries((window.AT_PERMS?.PERMISSION_CATALOG||[]).map(p=>[p.key,p.label])):auditFields;
    for(const [k,field] of Object.entries(labels)){
      const show=v=>{
        if(v==null||v==="")return "—";
        if(k==="driveSyncUrl")return "رابط محجوب";
        if(["email","notificationEmail","centralEmail"].includes(k))return String(v).slice(0,1)+"•••@•••";
        if(k==="phone")return "••••"+String(v).slice(-2);
        if(typeof v==="boolean")return v?"نعم":"لا";
        if(Array.isArray(v))return v.filter(x=>typeof x==="string").sort().join("، ")||"—";
        if(k==="executiveVotePolicy")return ["AGO","AGEx"].map(t=>{
          const rule=v[t]||{};
          return t+" · "+(rule.defaultAllowed?"سماح":"استثناء")+" · سماح خاص "+(rule.allowTitles||[]).join("، ")+" · منع خاص "+(rule.denyTitles||[]).join("، ");
        }).join("\n").slice(0,750);
        return typeof v==="object"?"—":U.maskSensitiveText(String(v)).slice(0,2000);
      };
      const a=before?.[k],b=after?.[k];
      if(JSON.stringify(a)===JSON.stringify(b))continue;
      const from=show(a),to=show(b);
      if(permissions&&from===to)continue;
      rows.push({field,before:from,after:from===to?to+" (تغيّر)":to});
    }
    return rows;
  }
  const extraSensitive=["إضافة مدعو","استدراك منخرط","حذف ممثل مديرية","حذف ملف من المنصة",
    "تجديد رمز جمعية","تجديد رمز جهة","تجديد رمز ممثل","استبدال رمز الرئيس المنتخب",
    "تسجيل اعتماد خارجي للمكتب","تغيير حالة جهة","تعديل بريد جهة","تعديل بريد إشعارات المصلحة",
    "تحديث حالة تسديد عضو","إلغاء طلب جمعية عامة","استيراد قائمة أعضاء",
    "قبول جمعية عامة","اعتماد ممثل مديرية","رفض طلب ممثل مديرية","تأكيد موعد جمعية عامة","اعتماد المفتشية وأرشفة المحضر"];
  const seenAlerts=new Set();
  let alerts=[];
  function receiveAlerts(values){
    if(window.currentUser?.role!=="ADMIN-ALL")return;
    const now=Date.now();
    alerts=Object.values(values||{}).filter(x=>/^AUD-[A-Z0-9-]+$/.test(x?.id)&&typeof x.role==="string"&&/^\d{2}$/.test(x.wilaya)&&Number.isFinite(x.at)&&x.at<=now+60000&&now-x.at<600000)
      .sort((a,b)=>b.at-a.at);
    const fresh=alerts.filter(x=>!seenAlerts.has(x.id));
    for(const x of fresh)seenAlerts.add(x.id);
    while(seenAlerts.size>500)seenAlerts.delete(seenAlerts.values().next().value);
    if(fresh.length)window.UI?.toast?.("تنبيه للأدمن · تكرار عمليات حساسة · "+fresh.map(x=>x.role+" / "+x.wilaya).join("، "),"warn");
  }
  function logAudit(action, details, wilaya, reason, changes=[]) {
    const user=window.currentUser;
    const sensitive=!!window.AT_CONST?.SENSITIVE_ACTIONS?.includes(action)||extraSensitive.includes(action)||action.startsWith("بت المدير في طعن");
    const at=Date.now(),logs=window.state.auditLogs;
    const row={
      id:U.uid("AUD"),timestamp:U.nowStr(),at,wilaya:wilaya||user?.wilaya||"00",
      actor:user?.name||"النظام",actorRole:user?.role||"SYSTEM",account:user?.username||"",
      office:user?.wilaya||"00",action,details:reason?`${details} | التعليل: ${reason}`:details,sensitive
    };
    if(changes.length)row.changes=changes;
    if(sensitive&&row.account){
      const recent=logs.filter(x=>x.sensitive&&x.account===row.account&&x.actorRole===row.actorRole&&
        x.office===row.office&&at>=x.at&&at-x.at<600000);
      if(recent.length>=2&&!recent.some(x=>x.alert)){
        row.alert={id:row.id,at,role:row.actorRole,wilaya:row.office,count:recent.length+1};
        row.pendingAlert=true;
        if(row.actorRole==="ADMIN-ALL")receiveAlerts([row.alert,...alerts]);
      }
    }
    logs.unshift(row);
    if(logs.length>500)logs.length=500;
  }
  function notify(title, body, target) {
    window.state.notifications.unshift({
      id: U.uid("NTF"),
      title,
      body,
      target: target || "ALL",
      sentAt: U.nowStr(),
      by: window.currentUser?.name || "النظام"
    });
    if (window.state.notifications.length > 200) {
      window.state.notifications = window.state.notifications.slice(0, 200);
    }
  }

  function normalizeMemberName(name) {
    return String(name ?? "")
      .normalize("NFKC")
      .replace(/[\u0640\u064B-\u065F\u0670]/gu, "")
      .replace(/[أإآ]/gu, "ا")
      .replace(/ى/gu, "ي")
      .replace(/ة/gu, "ه")
      .replace(/\s+/gu, " ")
      .trim()
      .toLowerCase();
  }

  function parseResignationTitle(title) {
    const clean = agendaPolicyKey(title);
    if (!clean || clean === "قبول الاستقالات") return "";
    const m = clean.match(/^قبول استقالة\s*[:：\-]?\s*(.+)$/u);
    return m ? m[1].trim() : "";
  }

  function parseMembershipRequestTitle(title) {
    const clean = agendaPolicyKey(title);
    if (!clean || clean === "قبول انخراط أعضاء جدد" || clean === "قبول الانخراطات") return "";
    const m = clean.match(/^قبول انخراط\s*[:：\-]?\s*(.+)$/u);
    return m ? m[1].trim() : "";
  }

  function matchApprovedApplicant(assoc, name, ninTag = "") {
    if (!assoc) return null;
    const cleanTag = String(ninTag || "").trim();
    const list = Array.isArray(assoc.approvedApplicants)
      ? assoc.approvedApplicants
      : Object.values(assoc.approvedApplicants || {});
    const pending = list.filter(x => x && x.status === "PENDING");
    if (cleanTag) {
      const byNin = pending.find(x => x.ninTag && x.ninTag === cleanTag);
      if (byNin) return byNin;
    }
    const target = normalizeMemberName(name);
    if (!target) return null;
    return pending.find(x => !x.ninTag && normalizeMemberName(x.normalizedName || x.name) === target) || null;
  }

  function applyAccreditedMemberDecisions(assoc, dossier, report, visaDate = U.today(), visa = "") {
    const resigned = [];
    const approvedApplicants = [];
    const autoRegistered = [];
    const rejectedApplicants = [];
    if (!report || report.documentKind === "NO_QUORUM") {
      return { resigned, approvedApplicants, autoRegistered, rejectedApplicants };
    }
    const votes = Object.values(report.voteItems || dossier?.voteItems || {});
    const resReqs = Object.values(dossier?.resignationRequests || {});
    const appReqs = Object.values(dossier?.membershipApplicants || {});
    if (assoc && !Array.isArray(assoc.membershipApplications)) {
      assoc.membershipApplications = Object.values(assoc.membershipApplications || {});
    }
    const pendingApps = assoc ? assoc.membershipApplications : [];
    function ensureRegister(){
      if(!assoc || assoc.registerEstablished && Array.isArray(assoc.members))return;
      assoc.members=registeredMembers(assoc).map(m=>({...m}));
      assoc.registerEstablished=true;
    }

    const removeMatchingMember = (list, targetReq, normName) => {
      if (!Array.isArray(list)) return null;
      const identified=targetReq?.ninTag || targetReq?.mailId;
      if(!identified && list.filter(m=>m && !isGuest(m) && normalizeMemberName(m.name)===normName).length!==1)return null;
      const idx = list.findIndex(m => {
        if (!m || isGuest(m)) return false;
        if (targetReq?.ninTag && m.ninTag) return m.ninTag === targetReq.ninTag;
        if (targetReq?.mailId && m.mailId && m.mailId === targetReq.mailId) return true;
        return !identified && Boolean(normName) && normalizeMemberName(m.name) === normName;
      });
      if (idx === -1) return null;
      return list.splice(idx, 1)[0];
    };

    const addMemberIfMissing = (list, newMember) => {
      if (!Array.isArray(list)) return false;
      const existing = list.findIndex(m => m && (
        (newMember.ninTag && m.ninTag === newMember.ninTag) ||
        (newMember.mailId && m.mailId === newMember.mailId)
      ));
      if (existing === -1) {
        list.push({ ...newMember });
        return true;
      }
      // A pending application can already have a guest invitation in another draft.
      if(isGuest(list[existing])){
        list[existing]={...newMember};
        return true;
      }
      return false;
    };

    votes.forEach(vote => {
      if (!vote) return;
      const yes = Number(vote.yes || 0);
      const no = Number(vote.no || 0);
      const cast = yes + no;
      const approved = yes > 0 && yes * 2 > cast;

      const resName = parseResignationTitle(vote.title);
      if (resName) {
        const normRes = normalizeMemberName(resName);
        const requests=resReqs.filter(r=>r && normalizeMemberName(r.name)===normRes);
        if(requests.length>1 || !assoc)return;
        const req=requests[0];
        const pending=rosterRows(assoc.resignationRequests).filter(x=>x.status==="PENDING_GA" &&
          (req?.requestId ? req.requestId===x.id : (req?.mailId && req.mailId===x.mailId) || (req?.ninTag && req.ninTag===x.ninTag)));
        if(pending.length>1)return;
        const decision=state=>{
          if(pending.length===1)Object.assign(pending[0],{status:state,pvId:report.id,visa,decidedAt:visaDate});
        };
        if(!approved){decision("REJECTED");return;}
        ensureRegister();
        let removed = null;
        if (assoc && Array.isArray(assoc.members)) {
          removed = removeMatchingMember(assoc.members, req, normRes) || removed;
        }
        if(!removed)return;
        decision("APPROVED");
        const assocId = assoc?.id || report.assocId || dossier?.assocId;
        if (assocId && Array.isArray(window.state?.dossiers)) {
          window.state.dossiers.forEach(d => {
            if (d && d !== dossier && d.assocId === assocId && draftRoster(d) && Array.isArray(d.members)) {
              removeMatchingMember(d.members, removed, normRes);
            }
          });
        }
        if (removed) {
          memberExit(assoc,removed,"GA",visa||"",report.id);
          resigned.push({
            name: removed?.name || req?.name || resName,
            ninTag: removed?.ninTag || req?.ninTag || "",
            mailId: removed?.mailId || req?.mailId || ""
          });
        }
        return;
      }

      const appName = parseMembershipRequestTitle(vote.title);
      if (appName && assoc) {
        const normApp = normalizeMemberName(appName);
        const matching=appReqs.filter(r=>r && normalizeMemberName(r.name)===normApp);
        if(matching.length>1)return;
        const req=matching[0];
        const options=pendingApps.filter(a=>a && (req?.applicationId ? a.id===req.applicationId :
          req?.ninTag ? a.ninTag===req.ninTag : normalizeMemberName(a.name)===normApp));
        if(options.length>1 || (req?.applicationId && !options.length))return;
        const matchedApp=options[0];
        if(req?.ninTag && matchedApp && req.ninTag!==matchedApp.ninTag)return;

        if (matchedApp && matchedApp.status === "REGISTERED") return;

        if (!approved) {
          if (matchedApp && matchedApp.status === "PENDING_GA") {
            matchedApp.status = "REJECTED";
            matchedApp.pvId = report.id;
            matchedApp.visa = visa || report.inspectionVisa || "";
            matchedApp.decidedAt = visaDate;
            rejectedApplicants.push(matchedApp);
          }
          return;
        }

        if (matchedApp && matchedApp.status === "PENDING_GA" && matchedApp.identityBox && matchedApp.ninTag) {
          const newMember = {
            mailId: U.uid("MEM"),
            name: matchedApp.name,
            nin: matchedApp.nin,
            ninTag: matchedApp.ninTag,
            identityBox: matchedApp.identityBox,
            labelBox: matchedApp.labelBox,
            email: matchedApp.email || "",
            category: "GENERAL",
            position: "عضو جمعية عامة",
            paid: false,
            requestFileId: matchedApp.requestFileId || "",
            applicationId: matchedApp.id,
            membershipApprovedByGA: true,
            joinedAt: visaDate
          };
          ensureRegister();
          if (Array.isArray(assoc.members)) addMemberIfMissing(assoc.members, newMember);
          const assocId = assoc?.id || report.assocId || dossier?.assocId;
          if (assocId && Array.isArray(window.state?.dossiers)) {
            window.state.dossiers.forEach(d => {
              if (d && d !== dossier && d.assocId === assocId && draftRoster(d) && Array.isArray(d.members)) {
                addMemberIfMissing(d.members, newMember);
              }
            });
          }
          matchedApp.status = "REGISTERED";
          matchedApp.pvId = report.id;
          matchedApp.visa = visa || report.inspectionVisa || "";
          matchedApp.approvedAt = visaDate;
          matchedApp.registeredAt = visaDate;
          matchedApp.registeredMemberMailId = newMember.mailId;
          autoRegistered.push(matchedApp);
          return;
        }

        const displayName = (req?.name || appName).trim();
        if (!Array.isArray(assoc.approvedApplicants)) {
          assoc.approvedApplicants = Object.values(assoc.approvedApplicants || {});
        }
        const exists = assoc.approvedApplicants.some(x =>
          x && x.pvId === report.id && (
            (req?.ninTag && x.ninTag === req.ninTag) ||
            normalizeMemberName(x.normalizedName || x.name) === normApp
          )
        );
        if (!exists) {
          const entry = {
            id: U.uid("APP"),
            name: displayName,
            normalizedName: normApp,
            ninTag: req?.ninTag || "",
            dossierId: dossier?.id || report.dossierId || "",
            pvId: report.id,
            visa: visa || report.inspectionVisa || "",
            approvedAt: visaDate,
            status: "PENDING"
          };
          assoc.approvedApplicants.push(entry);
          approvedApplicants.push(entry);
        }
      }
    });

    return { resigned, approvedApplicants, autoRegistered, rejectedApplicants };
  }

  return {
    SCHEMA_VERSION,
    subscribe,
    emit,
    isNewerRecord,
    emptyDirty, normalizeDirty,
    migrate,
    normalize,
    loadLocal,
    persistLocal,
    restoreStateFromIdb, decision, savingDecision:()=>committing,
    getStorageStatus,
    saveLocalBackup, serializeStateForLocal,
    clearLocalBackups,
    enqueueSyncOp,
    dequeueSyncOp,
    getSyncQueue,
    markSessionDirty,
    saveState,
    activeAppointment, registrationClosed, clubRestricted, canManageRegister, canStrike, memberExit,
    fieldRecord, fieldLock, calculateQuorum, registeredMembers, splitRoster, isGuest, meetingReport, canAmendMeeting, draftRoster,
    agendaPolicyKey, executiveVoteAllowed, eligibleAgendaVoters, candidateGroup, auditorNames, ballotPlan, evaluateBallot,
    normalizeMemberName, parseResignationTitle, parseMembershipRequestTitle, matchApprovedApplicant, applyAccreditedMemberDecisions,
    hasPendingAgeAppeal,
    prepareLegacyTags,detectNinConflicts,
    logAudit,diff,receiveAlerts,
    activeAlerts:()=>window.currentUser?.role==="ADMIN-ALL"?alerts.filter(x=>Date.now()-x.at<600000):[],
    review:(title,summary)=>window.confirm(title+"\n"+summary+"\nهل تؤكد تنفيذ العملية؟"),
    notify
  };
})();