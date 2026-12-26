/* ===================== نواة التطبيق، الدخول، الملاحة، والبحث ===================== */
window.App = (() => {
  const U = window.AT_UTILS;
  const P = window.AT_PERMS;
  const S = window.AT_STATE;

  const DEFAULT_FB_PROJECT_ID = "associatech-dz-djf";
  const DEFAULT_FB_DB_URL = "https://associatech-dz-djf-default-rtdb.europe-west1.firebasedatabase.app/";

  let entryUnlocked = false;
  let page = "overview";
  let charts = [];

  const role = () => window.currentUser?.role || "";
  const isNat = () => window.AT_CONST.NATIONAL_ROLES.includes(role());
  const scopeLabel = () => isNat() ? "المستوى الوطني" : "ولاية " + U.wName(window.currentUser?.wilaya);

  const vis = arr => {
    if (!Array.isArray(arr) || !window.currentUser) return [];
    const user = window.currentUser;
    if (role() === "CLUB") return arr.filter(x => x.id === user.assocId || x.assocId === user.assocId);
    if (role() === "REP") {
      const assigned = new Set(window.state.dossiers.filter(d => d.repId === user.entityId).map(d => d.assocId));
      return arr.filter(x => x.repId === user.entityId || assigned.has(x.assocId || x.id));
    }
    const scoped = isNat() ? [...arr] : arr.filter(x => !x.wilaya || x.wilaya === user.wilaya);
    if (!isNat()) return scoped;
    return scoped.sort((a, b) => String(a.wilaya || "99").localeCompare(String(b.wilaya || "99"), "ar", { numeric: true })
      || String(a.assocName || a.name || "").localeCompare(String(b.assocName || b.name || ""), "ar"));
  };

  const assocOptions = () => vis(window.state.associations).map(a => [a.id, a.name]);

  const ALL_PAGES = {
    ...window.AT_PAGES.PAGES,
    ...window.AT_ADMIN_PAGES.PAGES
  };

  const showOperationalLocalTabs = () => !["MJS-MINISTER", "MJS-ADMIN"].includes(role());

  const NAV = [
    {
      sec: "الرئيسية",
      items: [
        { id: "overview", icon: "gauge-high", label: "نظرة عامة", show: () => true },
        { id: "associations", icon: "people-group", label: "الجمعيات الرياضية", show: showOperationalLocalTabs },
        { id: "assemblies", icon: "people-group", label: "الجمعيات العامة", show: () => true }
      ]
    },
    {
      sec: "العمليات والرقابة",
      items: [
        {
          id: "candidacies", icon: "user-tie", label: "الترشحات والطعون", show: () => true,
          badge: () => vis(window.state.candidates).filter(c => c.status === "PENDING").length + vis(window.state.appeals).filter(a => a.status === "PENDING").length
        },
        {
          id: "audit", icon: "clipboard-check", label: "التدقيق والاعتماد", show: () => true,
          badge: () => vis(window.state.results).filter(r => !r.accredited).length
        },
        { id: "archive", icon: "box-archive", label: "الأرشيف الدائم", show: () => P.hasPerm("archive.view") },
        {
          id: "rep-requests", icon: "user-check", label: "ممثلي المديرية",
          show: () => P.hasPerm("rep.register"),
          badge: () => window.App.vis(window.state.representatives).filter(r => r.status === "PENDING").length
        },
        { id: "files", icon: "folder-open", label: "الملفات والبريد", show: showOperationalLocalTabs },
        { id: "notifications", icon: "bell", label: "الإشعارات", show: () => true }
      ]
    },
    {
      sec: "الإشراف والإعدادات",
      items: [
        { id: "entities", icon: "building-columns", label: "الجهات والمديريات", show: () => isNat() && role() !== "MJS-MINISTER" },
        {
          id: "conflicts", icon: "triangle-exclamation", label: "تعدد العهدات (NIN)",
          show: () => P.hasPerm("conflicts.view"),
          badge: () => S.detectNinConflicts().length
        },
        { id: "reports", icon: "chart-line", label: "التقارير والمؤشرات", show: () => P.hasPerm("reports.view") },
        { id: "logs", icon: "scroll", label: "السجل الرقمي", show: () => P.hasPerm("logs.view") },
        { id: "settings", icon: "sliders", label: "الإعدادات والصلاحيات", show: () => P.hasPerm("settings.manage") }
      ]
    }
  ];

  const DEMOS = [
    ["🔐 اختبار شامل (Admin)", "ADMIN-2026"],
    ["⭐ وزير الرياضة", "MIN-2026-9999"],
    ["👑 الإدارة المركزية لوزارة الرياضة", "MJS-2026-1111"],
    ["⚖️ مدير الشباب والرياضة لولاية أم البواقي", "DIR-04-7777"],
    ["📋 مكتب الجمعيات لولاية أم البواقي", "DJS-04-8821"],
    ["🔎 المفتشية لولاية أم البواقي", "INS-04-5555"]
  ];

  function applyBranding() {
    const b = window.AT_CONFIG?.branding || {};
    if (U.$("loginTagline") && b.loginTagline) U.$("loginTagline").textContent = b.loginTagline;
    if (U.$("headerAppName") && b.appName) U.$("headerAppName").textContent = b.appName;
    if (U.$("headerSubtitle") && b.headerSubtitle) U.$("headerSubtitle").textContent = b.headerSubtitle;
    if (U.$("appFooter") && b.footerText) U.$("appFooter").textContent = b.footerText;
  }

  function toggleSidebar(forceState) {
    const sb = U.$("sidebar");
    const btn = U.$("menuToggleBtn");
    if (!sb) return;
    const isOpen = typeof forceState === "boolean" ? forceState : !sb.classList.contains("open");
    sb.classList.toggle("open", isOpen);
    if (btn) btn.setAttribute("aria-expanded", String(isOpen));
  }

  function checkEntryCode() {
    if (entryUnlocked) return;
    const input = U.$("entryCode");
    const error = U.$("entryError");
    if (input.value.length === 4) return unlockEntry();
    error.style.display = "none";
  }

  function unlockEntry(event) {
    event?.preventDefault();
    const input = U.$("entryCode");
    const error = U.$("entryError");
    const valid = input.value.trim() === "1981";
    input.value = "";
    if (!valid) {
      error.textContent = "رمز الدخول الأولي غير صحيح.";
      error.style.display = "block";
      input.focus();
      return false;
    }
    entryUnlocked = true;
    error.style.display = "none";
    U.$("entryGate").classList.add("hidden");
    U.$("roleLogin").classList.remove("hidden");
    U.$("demoBox").classList.remove("hidden");
    U.$("toggleDemoBtn").setAttribute("aria-expanded", "true");
    U.$("toggleDemoBtn").innerHTML = '<i class="fas fa-eye-slash"></i> إخفاء أكواد الدخول';
    renderDemos();
    U.$("loginPass").focus();
    return false;
  }

  function lockEntry() {
    entryUnlocked = false;
    U.$("demoList").replaceChildren();
    U.$("roleLogin").classList.add("hidden");
    U.$("entryGate").classList.remove("hidden");
    U.$("entryCode").value = "";
    U.$("entryError").style.display = "none";
    U.$("loginError").style.display = "none";
  }

  function toggleDemoCodes() {
    if (!entryUnlocked) return;
    const box = U.$("demoBox");
    const btn = U.$("toggleDemoBtn");
    if (!box) return;
    renderDemos();
    const hidden = box.classList.toggle("hidden");
    if (btn) {
      btn.setAttribute("aria-expanded", String(!hidden));
      btn.innerHTML = hidden
        ? '<i class="fas fa-key"></i> إظهار أكواد الدخول التجريبية'
        : '<i class="fas fa-eye-slash"></i> إخفاء أكواد الدخول';
    }
  }

  function renderDemos() {
    const list = U.$("demoList");
    if (!list || !entryUnlocked) return;
    list.innerHTML = DEMOS.map(([l, c]) =>
      `<button type="button" class="demo-row" onclick="App.fillLogin('${U.esc(c)}')"><span>${U.esc(l)}</span><code>${U.esc(c)}</code></button>`
    ).join("");
  }

  function fillLogin(c) {
    if (!entryUnlocked) return;
    const passEl = U.$("loginPass");
    const formEl = U.$("loginForm");
    if (!passEl) return;
    passEl.value = c;
    passEl.type = "text";
    setTimeout(() => { if (passEl) passEl.type = "password"; }, 200);
    if (formEl) {
      if (typeof formEl.requestSubmit === "function") formEl.requestSubmit();
      else handleLogin(new Event("submit", { cancelable: true }));
    }
  }

  function handleLogin(e) {
    if (e) e.preventDefault();
    if (!entryUnlocked) return;
    if (!window.state || !Array.isArray(window.state.accounts)) window.state = S.loadLocal();
    const c = U.$("loginPass").value.trim().toUpperCase();
    let acc = window.state.accounts.find(a => String(a.code || "").trim().toUpperCase() === c && a.role !== "CLUB" && a.role !== "REP");
    if (!acc) {
      const club = window.state.associations?.find(a => String(a.accessCode || "").trim().toUpperCase() === c);
      if (club) acc = { username: club.id, code: club.accessCode, role: "CLUB", wilaya: club.wilaya, assocId: club.id, name: club.name };
    }
    if (!acc) {
      const rep = window.state.representatives?.find(r => String(r.accessCode || "").trim().toUpperCase() === c && r.status === "APPROVED");
      if (rep) acc = { username: rep.id, code: rep.accessCode, role: "REP", wilaya: rep.wilaya, entityId: rep.id, name: rep.fullName };
    }
    const err = U.$("loginError");
    if (!acc) {
      err.textContent = "رمز الدخول غير صحيح أو غير مخوّل للولوج إلى هذه البوابة.";
      err.style.display = "block";
      return;
    }
    const ent = acc.entityId && window.state.entities.find(x => x.id === acc.entityId);
    if (ent && ent.active === false) {
      err.textContent = "هذا الحساب موقوف. تواصل مع الإدارة المركزية.";
      err.style.display = "block";
      return;
    }
    err.style.display = "none";
    sessionStorage.setItem(window.AT_CONFIG.sessionKey, JSON.stringify(acc));
    openSession(acc);
  }

  function openSession(acc) {
    window.currentUser = acc;
    window.AT_MAIL?.restoreBridge?.();
    page = "overview";
    window.AT_PAGES?.resetViewState?.();
    U.$("loginScreen").classList.add("hidden");
    U.$("dashboard").classList.remove("hidden");
    const roleLabel = U.roleLabel(acc.role, acc.wilaya);
    const normalizedName = String(acc.name || "").replace(/[\s\-–—•]/g, "");
    const normalizedRole = String(window.AT_CONST.ROLES[acc.role]?.label || roleLabel || "").replace(/[\s\-–—•]/g, "");
    const isEntityTitle = normalizedName && normalizedRole && normalizedName.startsWith(normalizedRole);
    U.$("userName").textContent = isEntityTitle ? "" : (acc.name || "");
    U.$("userRole").textContent = roleLabel;
    U.$("userAvatar").textContent = (acc.name || "؟").replace(/[^\p{L}]/gu, "").slice(0, 2);
    render();
    if (window.FB && window.AT_SYNC?.onSessionOpened) {
      window.AT_SYNC.onSessionOpened();
    }
  }

  async function syncNow() {
    const dbLabel = window.state?.settings?.firebaseProjectId || window.AT_CONFIG?.firebase?.projectId || DEFAULT_FB_PROJECT_ID;
    window.UI.toast(`جارٍ المزامنة مع Firebase Realtime DB (${dbLabel})…`);
    if (!window.FB || !window.AT_SYNC) {
      window.UI.toast("قاعدة البيانات اللحظية غير مهيأة حالياً؛ البيانات محفوظة محلياً.", "warn");
      return;
    }
    const dirty = Number(window.state?.sessionDirty?.count || 0);
    const ok = dirty > 0
      ? await window.AT_SYNC.flushSessionChanges?.(false)
      : await window.AT_SYNC.pullFromCloudOnStartup?.();
    if (window.AT_SYNC.getDataSyncQueue().length > 0) {
      await window.AT_SYNC.retrySyncQueue();
    } else {
      window.UI.toast(ok ? "تمت المزامنة بنجاح." : "تعذر الاتصال بالسحابة؛ البيانات محفوظة محلياً.", ok ? "ok" : "warn");
    }
  }

  async function logout() {
    if (Number(window.state?.sessionDirty?.count || 0) > 0 && window.AT_SYNC?.flushSessionChanges) {
      window.UI.toast("جارٍ رفع التعديلات العالقة إلى Realtime DB قبل الخروج…");
      await window.AT_SYNC.flushSessionChanges(false);
    }
    window.AT_SYNC?.stopListeners?.();
    window.AT_MAIL?.disconnectBridge?.();
    void window.AT_FLOWS?.restoreMemberNames?.(true);
    window.currentUser = null;
    sessionStorage.removeItem(window.AT_CONFIG.sessionKey);
    toggleSidebar(false);
    U.$("dashboard").classList.add("hidden");
    U.$("loginScreen").classList.remove("hidden");
    U.$("loginPass").value = "";
    U.$("loginPass").type = "password";
    lockEntry();
  }

  async function resetDemo() {
    if (!window.currentUser && !entryUnlocked) return;
    const models = window.AT_SEED?.DEMO_MODELS || {};
    if (!Object.keys(models).length) {
      window.UI.toast("تعذر تحميل قائمة النماذج التجريبية.", "err");
      return;
    }
    const v = await window.UI.formModal({
      title: "إعادة التهيئة واختيار نموذج تجريبي",
      desc: "هذه عملية إعادة تهيئة للبيئة التجريبية: تستبدل البيانات الحالية محلياً وفي Firebase، مع حفظ الإعدادات والصلاحيات ونسخة احتياطية محلية. لا تستخدمها مع بيانات حقيقية.",
      ok: "حذف السابق وتحميل النموذج",
      wide: true,
      fields: [
        { id: "model", label: "النموذج المطلوب", type: "select", required: true, value: "MODEL_1", options: Object.entries(models).map(([id, model]) => [id, `${model.label} — ${model.description}`]) },
        { id: "confirm", label: "التأكيد", type: "checkbox", checkLabel: "أوافق على حذف النموذج السابق واستبداله بالنموذج المختار", value: false }
      ]
    });
    if (!v?.confirm) return;
    const modelId = v.model || "MODEL_1";
    const model = models[modelId];
    if (!model) return window.UI.toast("النموذج المطلوب غير صالح.", "err");

    const previous = window.state;
    const backup = S.saveLocalBackup ? S.saveLocalBackup(previous, "backup") : { ok: false, key: "" };
    window.state = S.normalize({ ...window.AT_SEED.build(modelId), settings:previous.settings, permissions:previous.permissions });
    window.state.meta = { ...window.state.meta, demoModel: true, demoModelId: modelId, demoModelLabel: model.label, backupKey: backup.key };
    try { if (window.AT_SYNC?.clearCloudDemoData) await window.AT_SYNC.clearCloudDemoData(); } catch {}
    if (window.state.settings) {
      window.state.settings.firebaseProjectId = window.state.settings.firebaseProjectId || DEFAULT_FB_PROJECT_ID;
      window.state.settings.firebaseDatabaseURL = window.state.settings.firebaseDatabaseURL || DEFAULT_FB_DB_URL;
    }
    S.markSessionDirty({ clubs:window.state.associations.map(a=>a.id), governance:true, files:true, archive:true, audit:true });
    S.persistLocal();
    let synced = false;
    try { synced = Boolean(await window.AT_SYNC?.flushSessionChanges(true)); } catch {}
    const backupNote = backup.ok ? "" : " (تعذر حفظ نسخة احتياطية محلية لضيق مساحة المتصفح)";
    window.UI.toast(synced ? `تم تحميل «${model.label}» وحذف النموذج السابق${backupNote}.` : `حُفظ النموذج محليًا؛ لم تتأكد المزامنة السحابية${backupNote}.`, synced ? "ok" : "warn");
    if (window.currentUser) logout();
  }

  function renderCharts() {
    charts.forEach(c => { try { c.destroy(); } catch {} });
    charts = [];
    if (typeof Chart === "undefined") return;

    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    const textColor = isDark ? "#d8ebe1" : "#0f291e";

    if (page === "overview" && U.$("c1") && U.$("c2")) {
      const { useNational, A, D } = window.AT_PAGES.getOverviewDatasets();
      const st = ["نشطة", "متوقفة", "معاقبة"];
      const col = ["#0e9f5a", "#d97706", "#ce3543"];
      charts.push(new Chart(U.$("c1"), {
        type: "doughnut",
        data: { labels: st, datasets: [{ data: st.map(s => A.filter(a => a.status === s).length), backgroundColor: col }] },
        options: { maintainAspectRatio: false, plugins: { legend: { position: "bottom", labels: { color: textColor, font: { family: "Cairo" } } } } }
      }));

      const byW = {};
      if (useNational) A.forEach(a => { byW[U.wName(a.wilaya)] = (byW[U.wName(a.wilaya)] || 0) + 1; });
      else D.forEach(d => { byW[U.gaType(d.type)] = (byW[U.gaType(d.type)] || 0) + 1; });

      charts.push(new Chart(U.$("c2"), {
        type: "bar",
        data: { labels: Object.keys(byW), datasets: [{ data: Object.values(byW), backgroundColor: "#0e9f5a", borderRadius: 6 }] },
        options: {
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            x: { ticks: { color: textColor, font: { family: "Cairo" } } },
            y: { beginAtZero: true, ticks: { precision: 0, color: textColor } }
          }
        }
      }));
    }

    if (page === "reports" && U.$("c3")) {
      const ds = window.state.directorates.filter(d => isNat() || d.wilaya === window.currentUser.wilaya);
      charts.push(new Chart(U.$("c3"), {
        type: "bar",
        data: {
          labels: ds.map(d => U.wName(d.wilaya)),
          datasets: [{
            label: "%",
            data: ds.map(d => {
              const a = window.state.associations.filter(x => x.wilaya === d.wilaya).length;
              const h = window.state.archive.filter(r => r.wilaya === d.wilaya).length;
              return a ? Math.round((h / a) * 100) : 0;
            }),
            backgroundColor: "#065f37",
            borderRadius: 6
          }]
        },
        options: {
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            x: { ticks: { color: textColor, font: { family: "Cairo" } } },
            y: { beginAtZero: true, max: 100, ticks: { color: textColor } }
          }
        }
      }));
    }
  }

  function renderSidebar() {
    const allowedItems = NAV.flatMap(s => s.items).filter(i => i.show());
    if (!allowedItems.find(i => i.id === page)) page = "overview";

    const sb = U.$("sidebar");
    if (!sb) return;
    sb.innerHTML = NAV.map(s => {
      const its = s.items.filter(i => i.show());
      if (!its.length) return "";
      return `<div class="nav-title">${U.esc(s.sec)}</div>` + its.map(i => {
        const b = i.badge ? i.badge() : 0;
        const active = i.id === page;
        return `<button type="button" class="nav-item ${active ? "active" : ""}" aria-current="${active ? "page" : "false"}" onclick="App.go('${U.esc(i.id)}')">
          <i class="fas fa-${U.esc(i.icon)}"></i><span>${U.esc(i.label)}</span>${b ? `<span class="nav-badge">${b}</span>` : ""}
        </button>`;
      }).join("");
    }).join("");
  }

  function render() {
    if (!window.currentUser) return;
    renderSidebar();
    if (window.AT_SYNC?.isCloudLoading?.() && !window.state?.associations?.length) {
      U.$("mainContent").innerHTML = window.UI.skeletonPage();
      return;
    }
    const pageRenderer = ALL_PAGES[page] || ALL_PAGES.overview;
    U.$("mainContent").innerHTML = pageRenderer();
    renderCharts();
  }

  function go(p) {
    page = p;
    toggleSidebar(false);
    render();
    window.scrollTo(0, 0);
  }

  function runSearch(q) {
    q = q.trim().toLowerCase();
    if (!q) return;
    const A = vis(window.state.associations).filter(a => `${a.name} ${a.accreditation} ${a.email}`.toLowerCase().includes(q));
    const D = vis(window.state.dossiers).filter(d => `${d.assocName} ${d.members.map(m => `${m.name} ${m.nin}`).join(" ")}`.toLowerCase().includes(q));
    const F = window.AT_MAIL.visibleFiles().filter(f => `${f.name} ${f.subject}`.toLowerCase().includes(q));
    window.UI.openModal(
      `نتائج البحث الشامل: ${U.maskSensitiveText(q)}`,
      `<h3>الجمعيات (${A.length})</h3>
       ${window.UI.table(["الجمعية", "الولاية", "الحالة"], A.map(a => `<tr><td>${U.esc(a.name)}</td><td>${U.esc(U.wName(a.wilaya))}</td><td>${U.esc(a.status)}</td></tr>`))}
       <h3 style="margin-top:12px">الجمعيات العامة والأعضاء (${D.length})</h3>
       ${window.UI.table(["الجمعية", "النوع", "الحالة"], D.map(d => `<tr><td>${U.esc(d.assocName)}</td><td>${U.esc(U.gaType(d.type))}</td><td>${U.esc(U.gaStatus(d.status)[0])}</td></tr>`))}
       <h3 style="margin-top:12px">الملفات (${F.length})</h3>
       ${window.UI.table(["الملف", "الموضوع"], F.map(f => `<tr><td>${U.esc(f.name)}</td><td>${U.esc(f.subject)}</td></tr>`))}`,
      true
    );
  }

  function populateWilayasDatalist() {
    const dl = U.$("dz-wilayas");
    if (dl) dl.innerHTML = U.getWilayasList().map(w => `<option value="${U.esc(w)}">`).join("");
  }

  function bindStoreSubscriptions() {
    S.subscribe("sync:loading", loading => {
      if (!window.currentUser) return;
      if (loading && (!window.state?.associations?.length)) {
        U.$("mainContent").innerHTML = window.UI.skeletonPage();
      }
    });

    S.subscribe("state:changed", evt => {
      if (!window.currentUser) return;
      renderSidebar();
      if (evt?.source === "remote") {
        const active = document.activeElement;
        const isTyping = active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.tagName === "SELECT");
        if (!isTyping) {
          render();
        }
      }
    });

    S.subscribe("theme:changed", () => {
      if (window.currentUser) renderCharts();
    });
  }

  function initApp() {
    if (initApp.done) return;
    initApp.done = true;

    window.UI.initTheme();
    applyBranding();
    bindStoreSubscriptions();

    window.addEventListener("online", () => {
      if (window.AT_SYNC && (Number(window.state?.sessionDirty?.count || 0) > 0 || window.AT_SYNC.getDataSyncQueue().length > 0)) {
        window.AT_SYNC.retrySyncQueue();
      }
    });
    window.addEventListener("pagehide", () => {
      if (Number(window.state?.sessionDirty?.count || 0) > 0) {
        S.persistLocal();
        if (window.FB && window.AT_SYNC?.flushSessionChanges) window.AT_SYNC.flushSessionChanges(false);
      }
    });

    window.state = S.loadLocal();
    populateWilayasDatalist();
    lockEntry();

    const startSync = () => window.AT_SYNC?.startRealtime?.();
    if (window.FB !== undefined) startSync();
    else window.addEventListener("fb-ready", startSync);

    try {
      const s = JSON.parse(sessionStorage.getItem(window.AT_CONFIG.sessionKey) || "null");
      const acc = s && window.state.accounts.find(x => x.code === s.code && x.role !== "CLUB" && x.role !== "REP");
      if (acc) openSession(acc);
    } catch {}

    const gs = U.$("globalSearch");
    if (gs) gs.addEventListener("keydown", e => { if (e.key === "Enter") runSearch(e.target.value); });
    document.addEventListener("keydown", e => {
      if (e.key === "Escape") {
        window.UI.closeModal();
        toggleSidebar(false);
      }
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initApp);
  else initApp();

  return {
    role, isNat, scopeLabel, vis, assocOptions,
    toggleSidebar, checkEntryCode, unlockEntry, toggleDemoCodes, fillLogin, handleLogin, syncNow, logout, resetDemo,
    render, go, populateWilayasDatalist
  };
})();