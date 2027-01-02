/* ===================== نواة التطبيق، الدخول، الملاحة، والبحث ===================== */
window.App = (() => {
  const U = window.AT_UTILS;
  const P = window.AT_PERMS;
  const S = window.AT_STATE;

  const DEFAULT_FB_PROJECT_ID = window.AT_CONFIG?.firebase?.projectId || "";
  const DEFAULT_FB_DB_URL = window.AT_CONFIG?.firebase?.databaseURL || "";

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
    officeChat:()=>window.AT_CHAT.render(),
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
          show: () => P.hasPerm("rep.register") || P.hasPerm("entities.manage"),
          badge: () => window.App.vis(window.state.representatives).filter(r => r.status === "PENDING").length
        },
        { id: "files", icon: "folder-open", label: "الملفات والبريد", show: showOperationalLocalTabs },
        { id:"officeChat", icon:"comments", label:"المحادثات الإدارية", show:()=>!!window.AT_CHAT?.allowed() },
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
    if(recovering)return window.UI.toast("جارٍ استرجاع الحالة المحلية، أعد المحاولة بعد لحظات.","warn");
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
      window.UI.toast("قاعدة البيانات اللحظية غير مهيأة حاليًا. راجع حالة الحفظ المحلي.", "warn");
      return;
    }
    const dirty = Number(window.state?.sessionDirty?.count || 0);
    const ok = dirty > 0
      ? await window.AT_SYNC.flushSessionChanges?.(false)
      : await window.AT_SYNC.pullFromCloudOnStartup?.();
    if (window.AT_SYNC.getDataSyncQueue().length > 0) {
      await window.AT_SYNC.retrySyncQueue();
    } else {
      window.UI.toast(ok ? "تمت المزامنة بنجاح." : "تعذر تأكيد المزامنة. راجع حالة الحفظ المحلي.", ok ? "ok" : "warn");
    }
  }

  async function logout() {
    window.AT_CHAT?.leave();
    if (Number(window.state?.sessionDirty?.count || 0) > 0 && window.AT_SYNC?.flushSessionChanges) {
      window.UI.toast("جارٍ رفع التعديلات العالقة إلى Realtime DB قبل الخروج…");
      await window.AT_SYNC.flushSessionChanges(false);
    }
    window.AT_SYNC?.stopListeners?.();
    window.AT_MAIL?.disconnectBridge?.();
    void window.AT_FLOWS?.restoreMemberNames?.(true);
    window.AT_GRID?.reset();
    window.currentUser = null;
    sessionStorage.removeItem(window.AT_CONFIG.sessionKey);
    toggleSidebar(false);
    U.$("dashboard").classList.add("hidden");
    U.$("loginScreen").classList.remove("hidden");
    U.$("loginPass").value = "";
    U.$("loginPass").type = "password";
    lockEntry();
  }

  function renderCharts() {
    charts.forEach(c => { try { c.destroy(); } catch {} });
    charts = [];
    if (typeof Chart === "undefined") return;

    if (page !== "overview" && page !== "reports") return;
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    const textColor = isDark ? "#d8ebe1" : "#0f291e";

    if (page === "overview" && U.$("c1") && U.$("c2")) {
      const { useNational, A, D } = window.AT_PAGES.getOverviewDatasets();
      const st = ["نشطة", "متوقفة", "معاقبة"];
      const col = ["#0e9f5a", "#d97706", "#ce3543"];
      const totals = new Map();
      for (const a of A) totals.set(a.status, (totals.get(a.status) || 0) + 1);
      charts.push(new Chart(U.$("c1"), {
        type: "doughnut",
        data: { labels: st, datasets: [{ data: st.map(s => totals.get(s) || 0), backgroundColor: col }] },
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
      // Recompute from the current snapshot, once per collection.
      const byWilaya = rows => {
        const counts = new Map();
        for (const row of rows) counts.set(row.wilaya, (counts.get(row.wilaya) || 0) + 1);
        return counts;
      };
      const clubs = byWilaya(window.state.associations);
      const archived = byWilaya(window.state.archive);
      charts.push(new Chart(U.$("c3"), {
        type: "bar",
        data: {
          labels: ds.map(d => U.wName(d.wilaya)),
          datasets: [{
            label: "%",
            data: ds.map(d => {
              const a = clubs.get(d.wilaya) || 0;
              const h = archived.get(d.wilaya) || 0;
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

  let lastSidebar="";
  function renderSidebar() {
    const sections = NAV.map(s => ({sec:s.sec, items:s.items.filter(i => i.show())}));
    const allowedItems = sections.flatMap(s => s.items);
    if (!allowedItems.find(i => i.id === page)) page = "overview";

    const sb = U.$("sidebar");
    if (!sb) return;
    const sidebarHtml = sections.map(s => {
      const its = s.items;
      if (!its.length) return "";
      return `<div class="nav-title">${U.esc(s.sec)}</div>` + its.map(i => {
        const b = i.badge ? i.badge() : 0;

        return `<button type="button" class="nav-item" aria-current="false" onclick="App.go('${U.esc(i.id)}')">
          <i class="fas fa-${U.esc(i.icon)}"></i><span>${U.esc(i.label)}</span>${b ? `<span class="nav-badge">${b}</span>` : ""}
        </button>`;
      }).join("");
    }).join("");
    // Re-evaluate permissions and badges every time. Reuse only unchanged markup.
    const rebuild = sidebarHtml !== lastSidebar || !sb.firstElementChild;
    if (rebuild) {
      sb.innerHTML = sidebarHtml;
      lastSidebar = sidebarHtml;
    }
    if (rebuild || sb.dataset.active !== page) {
      const previous = sb.querySelector(".nav-item.active");
      previous?.classList.remove("active");
      previous?.setAttribute("aria-current", "false");
      const index = allowedItems.findIndex(i => i.id === page);
      const next = sb.querySelectorAll(".nav-item")[index];
      next?.classList.add("active");
      next?.setAttribute("aria-current", "page");
      sb.dataset.active = page;
    }
  }

  function render(remote=false) {
    if (!window.currentUser) return;
    renderSidebar();
    if(page!=="officeChat")window.AT_CHAT?.leave();
    else if(remote===true && window.AT_CHAT?.active())return;
    if (window.AT_SYNC?.isCloudLoading?.() && !window.state?.associations?.length) {
      U.$("mainContent").innerHTML = window.UI.skeletonPage();
      return;
    }
    const pageRenderer = ALL_PAGES[page] || ALL_PAGES.overview;
    const root=U.$("mainContent");
    window.AT_GRID?.begin(page);
    const html=pageRenderer();
    if(remote===true && window.AT_GRID)window.AT_GRID.patch(root,html);
    else root.innerHTML=html;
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
    const G=window.AT_GRID;
    if(!G||!window.currentUser||S.clubRestricted())return;
    const associations=showOperationalLocalTabs()?vis(window.state.associations):[];
    const members=list=>Object.values(list||{}).map(m=>[m.name,m.nin].join(" ")).join(" ");
    const A=G.search("clubs",associations,a=>[G.fields(a),a.email,members(a.members)].join(" "),q);
    const D=G.search("meetings",vis(window.state.dossiers),d=>[G.fields(d),d.repName,U.gaStatus(d.status)[0],members(d.members)].join(" "),q);
    const F=G.search("files",showOperationalLocalTabs()?window.AT_MAIL.visibleFiles():[],f=>[f.name,f.subject].join(" "),q);
    const R=G.search("archive",P.hasPerm("archive.view")?vis(window.state.archive||[]):[],r=>[G.fields(r),r.presidentName,...window.AT_FLOWS.versions(r).map(c=>c.inspectionVisa)].join(" "),q);
    const group=(key,title,cols,list,values)=>`<h3>${title} (${list.length})</h3>`+
      window.UI.table(cols,G.rows("global-"+key,list,x=>"<tr>"+values(x).map(v=>"<td>"+U.esc(v||"—")+"</td>").join("")+"</tr>",{external:true,scope:q}));
    window.UI.openModal("نتائج البحث الشامل · "+U.maskSensitiveText(q),
      group("A","الجمعيات",["الجمعية","الولاية","الحالة"],A,a=>[a.name,U.wName(a.wilaya),a.status])+
      group("D","الجمعيات العامة والأعضاء",["الجمعية","النوع","الحالة"],D,d=>[d.assocName,U.gaType(d.type),U.gaStatus(d.status)[0]])+
      group("R","الأرشيف",["الجمعية","التأشيرة","التاريخ"],R,r=>[r.assocName,r.inspectionVisa,r.accreditedAt])+
      group("F","الملفات",["الملف","الموضوع"],F,f=>[f.name,f.subject]),true);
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
      window.AT_GRID?.invalidate();
      if (!window.currentUser) return;
      if (evt?.source === "remote") {
        const active = document.activeElement;
        const isTyping = active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.tagName === "SELECT");
        if (!isTyping || active.hasAttribute("data-grid-query") || ["fq","arcq","fsq"].includes(active.id)) {
          render(true);
        }else renderSidebar();
      }else renderSidebar();
    });

    S.subscribe("theme:changed", () => {
      if (window.currentUser) renderCharts();
    });
  }

  let recovering=false;
  async function initApp() {
    if (initApp.done) return;
    initApp.done = true;

    window.UI.initTheme();
    applyBranding();
    bindStoreSubscriptions();

    window.addEventListener("online", () => {
      if(window.currentUser)window.AT_MAIL.restoreBridge();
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
    if(S.restoreStateFromIdb && typeof indexedDB!=="undefined"){
      recovering=true;
      try { if(await S.restoreStateFromIdb())populateWilayasDatalist(); }
      catch(err){U.recordError?.("app.localRestore",err);}
      finally{recovering=false;}
    }

    const startSync = () => {
      window.AT_SYNC?.startRealtime?.();
      if(window.currentUser)window.AT_MAIL.restoreBridge();
    };
    if (window.FB !== undefined) startSync();
    else window.addEventListener("fb-ready", startSync);

    try {
      const s = JSON.parse(sessionStorage.getItem(window.AT_CONFIG.sessionKey) || "null");
      const acc = s && window.state.accounts.find(x => x.code === s.code && x.role !== "CLUB" && x.role !== "REP");
      if (acc) openSession(acc);
    } catch (e) { U?.recordError?.("app.sessionRestore", e); }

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
    currentPage:()=>window.currentUser?page:"login", role, isNat, scopeLabel, vis, assocOptions,
    toggleSidebar, checkEntryCode, unlockEntry, toggleDemoCodes, fillLogin, handleLogin, syncNow, logout,
    render, go, populateWilayasDatalist
  };
})();