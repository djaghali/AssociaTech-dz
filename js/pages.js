/* ===================== صفحات المنصة التشغيلية (مجزأة مع تحديث جزئي وإمكانية وصول) ===================== */
window.AT_PAGES = (() => {
  const U = window.AT_UTILS;
  const P = window.AT_PERMS;
  const S = window.AT_STATE;
  const M = window.AT_MAIL;

  const G=window.AT_GRID;
  const rowsFor=(key,list,draw,options)=>G?G.rows(key,list,draw,options):list.map(draw);
  let assembliesViewMode = "table";
  let calendarMonth = window.AT_UTILS.algeriaDate().slice(0,7);
  const DEFAULT_ADMIN_OVERVIEW_WILAYA = "04";
  let adminOverviewWilaya = DEFAULT_ADMIN_OVERVIEW_WILAYA;
  let selectedOverviewCard = null;
  let directorScope = "local";
  function setDirectorScope(scope){
    if(window.App.role()!=="DJS-DIRECTOR" || !["local","national"].includes(scope))return;
    directorScope=scope;
    window.App.render();
  }
  let assocQ = "";
  let archiveQ = "";
  let filesQ = "";
  let filesC = "";
  let filesBox = "all";

  function setAssembliesView(m) {
    assembliesViewMode = m;
    window.App.render();
  }

  function setCalendarMonth(ym) {
    if (!ym) return;
    calendarMonth = ym;
    const list = window.App.vis(window.state.dossiers);
    if (!window.UI.setRegion("assembliesPanelRegion", renderCalendar(list))) {
      window.App.render();
    }
  }

  function setAdminOverviewWilaya(wilaya) {
    if (window.App.role() !== "ADMIN-ALL" || !["", DEFAULT_ADMIN_OVERVIEW_WILAYA].includes(wilaya)) return;
    adminOverviewWilaya = wilaya;
    selectedOverviewCard = null;
    window.App.render();
  }

  function getOverviewScope() {
    if (window.App.role() === "ADMIN-ALL" && adminOverviewWilaya) return "focus";
    return window.App.isNat() ? "national" : "local";
  }

  function getOverviewDatasets() {
    const scopeMode = getOverviewScope();
    const useNational = scopeMode === "national";
    const scopeFilter = arr => {
      if (useNational) return arr || [];
      if (scopeMode === "focus") return (arr || []).filter(item => U.wCode(item.wilaya) === adminOverviewWilaya);
      const scoped = window.App.vis(arr || []);
      return ["DJS-DIRECTOR", "DJS-BUREAU", "INSPECTION"].includes(window.App.role())
        ? scoped.filter(item => item.wilaya === window.currentUser.wilaya) : scoped;
    };
    return {
      useNational,
      A: scopeFilter(window.state.associations),
      D: scopeFilter(window.state.dossiers),
      C: scopeFilter(window.state.candidates),
      Ap: scopeFilter(window.state.appeals),
      results: scopeFilter(window.state.results),
      Arc: scopeFilter(window.state.archive || [])
    };
  }

  function selectOverviewCard(cardKey) {
    selectedOverviewCard = selectedOverviewCard === cardKey ? null : cardKey;
    const { A, D, C, Ap, results, Arc } = getOverviewDatasets();
    document.querySelectorAll(".stat.clickable[data-card-key]").forEach(btn => {
      const active = btn.dataset.cardKey === selectedOverviewCard;
      btn.classList.toggle("active-stat", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    if (!window.UI.setRegion("overviewDrilldownRegion", renderOverviewDrilldown(selectedOverviewCard, A, D, C, Ap, results, Arc))) {
      window.App.render();
    }
  }

  function renderOverviewDrilldown(cardKey, A, D, C, Ap, results, Arc) {
    if (!cardKey) return "";
    const sortByW = arr => [...arr].sort((x, y) => String(x.wilaya || "").localeCompare(String(y.wilaya || "")));
    let title = "";
    let tableHtml = "";

    if (cardKey === "all_assocs" || cardKey === "active_assocs") {
      const list = sortByW(cardKey === "active_assocs" ? A.filter(a => a.status === "نشطة") : A);
      title = cardKey === "active_assocs"
        ? `الجمعيات النشطة فقط (${list.length}) — مرتبة حسب الولايات`
        : `كل الجمعيات المسجلة (${list.length}) — مرتبة حسب الولايات`;
      tableHtml = window.UI.table(
        ["الولاية", "الجمعية", "الصفة", "رقم الاعتماد", "الحالة", "البريد"],
        list.map(a => {
          const [sl, sc] = U.assocStatus(a.status);
          return `<tr><td><b>${U.esc(U.wName(a.wilaya))}</b></td><td><b>${U.esc(a.name)}</b></td><td>${U.esc(a.level)}</td><td class="ltr">${U.esc(a.accreditation)}</td><td>${U.badge(sl, sc)}</td><td class="ltr small">${U.esc(a.email)}</td></tr>`;
        })
      );
    } else if (cardKey === "pending_dos" || cardKey === "approved_dos") {
      const stTarget = cardKey === "pending_dos" ? "PENDING" : "APPROVED";
      const list = sortByW(D.filter(d => stTarget==="APPROVED"?S.activeAppointment(d):d.status===stTarget));
      title = cardKey === "pending_dos" ? `طلبات الجمعيات العامة قيد الدراسة (${list.length})` : `الجمعيات العامة المبرمجة للميدان (${list.length})`;
      tableHtml = window.UI.table(
        ["الولاية", "الجمعية", "النوع", "التاريخ والمكان", "الممثل", "النصاب"],
        list.map(d => {
          const q = S.calculateQuorum(d);
          const dateVal = d.date || d.submittedAt || "";
          return `<tr><td>${U.esc(U.wName(d.wilaya))}</td><td><b>${U.esc(d.assocName)}</b></td><td>${U.esc(U.gaType(d.type))}</td><td>${U.esc(dateVal)} — ${U.esc(d.place || "—")}</td><td>${U.esc(d.repName || "—")}</td><td>${q.quorumRequired} (${q.paidVotingCount}/${q.votingCount})</td></tr>`;
        })
      );
    } else if (cardKey === "pending_pv") {
      const list = sortByW(results.filter(r => !r.accredited));
      title = `المحاضر بانتظار تدقيق المفتشية (${list.length})`;
      tableHtml = window.UI.table(
        ["الولاية", "الجمعية", "النوع", "الحضور / النصاب", "المكان"],
        list.map(r => `<tr><td>${U.esc(U.wName(r.wilaya))}</td><td><b>${U.esc(r.assocName)}</b></td><td>${U.esc(U.gaType(r.type))}</td><td>${U.esc(r.presentCount ?? "—")} / ${U.esc(r.quorumRequired ?? "—")}</td><td>${U.esc(r.place || "—")}</td></tr>`)
      );
    } else if (cardKey === "archived_pv") {
      const list = sortByW(Arc);
      title = `المحاضر المعتمدة والمؤرشفة (${list.length})`;
      tableHtml = window.UI.table(
        ["الولاية", "الجمعية", "النوع", "تأشيرة المفتشية", "تاريخ الاعتماد", "معاينة"],
        list.map(x => `<tr><td>${U.esc(U.wName(x.wilaya))}</td><td><b>${U.esc(x.assocName)}</b></td><td>${U.esc(U.gaType(x.type))}</td><td class="ltr"><b>${U.esc(x.inspectionVisa)}</b></td><td>${U.esc(x.accreditedAt)}</td><td><button type="button" class="btn btn-sm" onclick="AT_FLOWS.viewPV('${U.esc(x.id)}')">المحضر + QR</button></td></tr>`)
      );
    } else if (cardKey === "pending_appeals") {
      const list = sortByW(Ap.filter(a => a.status === "PENDING"));
      title = `الطعون قيد الانتظار (${list.length})`;
      tableHtml = window.UI.table(
        ["الولاية", "الطاعن", "الجمعية", "الموضوع", "التاريخ"],
        list.map(a => `<tr><td>${U.esc(U.wName(a.wilaya))}</td><td><b>${U.esc(a.appellant)}</b></td><td>${U.esc(a.assocName)}</td><td>${U.esc(a.subject)}</td><td>${U.esc(a.createdAt || "—")}</td></tr>`)
      );
    } else if (cardKey === "pending_cands") {
      const list = sortByW(C.filter(c => c.status === "PENDING"));
      title = `الترشحات قيد التأشير (${list.length})`;
      tableHtml = window.UI.table(
        ["الولاية", "المترشح", "NIN", "المنصب", "الجمعية"],
        list.map(c => `<tr><td>${U.esc(U.wName(c.wilaya))}</td><td><b>${U.esc(c.name)}</b></td><td class="ltr">${U.esc(U.maskNin(c.nin))}</td><td>${U.esc(c.position)}</td><td>${U.esc(c.assocName)}</td></tr>`)
      );
    } else if (cardKey === "quorum_dos") {
      const list = sortByW(D.filter(d => S.calculateQuorum(d).quorumRequired > 0));
      title = `الملفات ذات النصاب القانوني المحسوب (${list.length})`;
      tableHtml = window.UI.table(
        ["الولاية", "الجمعية", "النوع", "الأعضاء المسددون", "المدعوون", "النصاب المطلوب"],
        list.map(d => {
          const q = S.calculateQuorum(d);
          return `<tr><td>${U.esc(U.wName(d.wilaya))}</td><td><b>${U.esc(d.assocName)}</b></td><td>${U.esc(U.gaType(d.type))}</td><td>${q.paidVotingCount} / ${q.votingCount}</td><td>${q.nonVotingCount}</td><td><b>${q.quorumRequired}</b></td></tr>`;
        })
      );
    }

    return `<div class="panel" style="border:2px solid var(--primary-2)">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:8px">
        <h3 style="margin:0"><i class="fas fa-table-list"></i> ${U.esc(title)}</h3>
        <button type="button" class="btn btn-sm" onclick="AT_PAGES.selectOverviewCard('${U.esc(cardKey)}')"><i class="fas fa-xmark"></i> إغلاق الجدول</button>
      </div>
      ${tableHtml}
    </div>`;
  }

  /* تقويم سطح المكتب + قائمة أسبوعية قابلة للطي على الجوال */
  function toggleCalGroup(btn) {
    if (!btn) return;
    const expanded = btn.getAttribute("aria-expanded") === "true";
    btn.setAttribute("aria-expanded", String(!expanded));
    const listEl = btn.nextElementSibling;
    if (listEl) listEl.classList.toggle("hidden", expanded);
  }

  function renderMobileCalendar(y, m, daysInMonth, dossiers, canResched) {
    const weeks = [];
    for (let start = 1; start <= daysInMonth; start += 7) {
      const end = Math.min(daysInMonth, start + 6);
      const eventsInWeek = [];
      for (let d = start; d <= end; d++) {
        const dateStr = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
        dossiers.filter(x => (x.date || x.submittedAt) === dateStr).forEach(ev => eventsInWeek.push({ dateStr, ev }));
      }
      weeks.push({ start, end, eventsInWeek });
    }

    return `<div class="cal-mobile-agenda">
      ${weeks.map((wk, idx) => {
        const expanded = wk.eventsInWeek.length > 0;
        const label = `الأسبوع ${idx + 1} (${String(wk.start).padStart(2, "0")}–${String(wk.end).padStart(2, "0")}/${String(m).padStart(2, "0")})`;
        return `<div class="cal-mobile-week">
          <button type="button" class="cal-mobile-toggle" aria-expanded="${expanded}" onclick="AT_PAGES.toggleCalGroup(this)">
            <span><i class="fas fa-calendar-week"></i> ${U.esc(label)}</span>
            ${U.badge(`${wk.eventsInWeek.length} جمعية`, wk.eventsInWeek.length ? "info" : "gray")}
          </button>
          <div class="cal-mobile-list ${expanded ? "" : "hidden"}">
            ${wk.eventsInWeek.length
              ? wk.eventsInWeek.map(({ dateStr, ev }) => {
                  const clickFn = canResched && ev.status !== "HELD" && ev.status !== "ARCHIVED"
                    ? `AT_FLOWS.rescheduleGA('${U.esc(ev.id)}')`
                    : `AT_FLOWS.viewDossier('${U.esc(ev.id)}')`;
                  const [sl, sc] = U.gaStatus(ev.status);
                  return `<button type="button" class="cal-mobile-item" onclick="${clickFn}">
                    <div><b>${U.esc(ev.assocName)}</b><div class="small muted">${U.esc(dateStr)} ${U.esc(ev.time || "")} — ${U.esc(ev.place || "")}</div></div>
                    ${U.badge(sl, sc)}
                  </button>`;
                }).join("")
              : `<div class="small muted" style="padding:8px">لا توجد جمعيات مبرمجة في هذا الأسبوع.</div>`}
          </div>
        </div>`;
      }).join("")}
    </div>`;
  }

  function renderCalendar(dossiers) {
    dossiers=dossiers.filter(d=>S.activeAppointment(d));
    const [y, m] = calendarMonth.split("-").map(Number);
    const firstDay = new Date(y, m - 1, 1).getDay();
    const daysInMonth = new Date(y, m, 0).getDate();
    const dayNames = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
    const canResched = P.hasPerm("ga.reschedule");

    let cells = dayNames.map(d => `<div class="cal-head">${U.esc(d)}</div>`).join("");
    for (let i = 0; i < firstDay; i++) cells += `<div class="cal-day cal-empty"></div>`;

    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      const evs = dossiers.filter(x => (x.date || x.submittedAt) === dateStr);
      const evHtml = evs.map(x => {
        const clickFn = canResched && x.status !== "HELD" && x.status !== "ARCHIVED"
          ? `AT_FLOWS.rescheduleGA('${U.esc(x.id)}')`
          : `AT_FLOWS.viewDossier('${U.esc(x.id)}')`;
        return `<button type="button" class="cal-event ${U.esc(x.status)}" title="${U.esc(x.assocName)} (${U.esc(U.gaType(x.type))}) — ${U.esc(x.time || "")}" onclick="${clickFn}">
          ${U.esc(x.time || "")} ${U.esc(x.assocName)}
        </button>`;
      }).join("");
      cells += `<div class="cal-day"><div class="cal-num">${d}</div>${evHtml}</div>`;
    }

    return `
      <div class="toolbar">
        <label class="form-label" for="calMonthInput" style="margin:0">الشهر:</label>
        <input id="calMonthInput" type="month" class="form-input" value="${U.esc(calendarMonth)}" onchange="AT_PAGES.setCalendarMonth(this.value)">
      </div>
      <div class="calendar-grid">${cells}</div>
      ${renderMobileCalendar(y, m, daysInMonth, dossiers, canResched)}
    `;
  }

  /* دوال الجداول القابلة للتحديث الجزئي */
  function buildAssocRows(queryText) {
    const q = String(queryText || "").trim().toLowerCase();
    const list=window.App.vis(window.state.associations);
    return rowsFor("assocs",list,a => {
        const [sl, sc] = U.assocStatus(a.status);
        return `<tr>
          <td><b>${U.esc(a.name)}</b>${window.AT_BOARD?.active(a)?'<div class="small">متابعة المكتب المنتخب</div>':""}</td>
          <td class="ltr">${U.esc(a.accreditation)}</td>
          <td>${U.esc(a.level)}</td>
          <td>${P.hasPerm("assoc.status") ? `<button type="button" class="btn btn-sm assoc-state-${a.status === "متوقفة" ? "paused" : a.status === "معاقبة" ? "sanctioned" : "active"}" onclick="AT_FLOWS.setAssocStatus('${U.esc(a.id)}')">${U.esc(sl)}</button>` : U.badge(sl, sc)}</td>
          <td><div class="row-actions">
            <button type="button" class="btn btn-sm" onclick="AT_FLOWS.viewAssoc('${U.esc(a.id)}')">عرض</button>
            ${!window.AT_BOARD?.active(a) && P.hasPerm("assoc.regen") ? `<button type="button" class="btn btn-sm btn-blue" onclick="AT_FLOWS.regenCode('${U.esc(a.id)}')">رمز جديد</button>` : ""}
            ${P.hasPerm("assoc.delete") ? `<button type="button" class="btn btn-sm btn-danger" onclick="AT_FLOWS.deleteAssoc('${U.esc(a.id)}')">حذف</button>` : ""}
          </div></td>
        </tr>`;
      }, {external:true,query:q,fields:a=>G.fields(a)+" "+(a.email||"")});
  }

  function archiveActions(arc) {
    const flows = window.AT_FLOWS;
    const versions = flows.versions(arc);
    const id = U.esc(arc.id);
    return `<div class="row-actions">
      <button class="btn btn-sm" onclick="AT_FLOWS.viewPV('${id}')">${versions.length ? "المحضر الأصلي" : "عرض المحضر"}</button>
      <button class="btn btn-sm" onclick="AT_FLOWS.viewArchiveFiles('${id}')">مرفقات المحضر</button>
      ${P.hasPerm("archive.admin_file.view") ? `<button class="btn btn-sm btn-blue" onclick="AT_FLOWS.viewAssocAdminFile('${U.esc(arc.assocId)}','${id}')">الملف الإداري</button>` : ""}
      ${versions.map(c => `<button class="btn btn-sm" onclick="AT_FLOWS.viewPV('${id}','${U.esc(c.id)}')">تصحيح <bdi>${U.esc(c.inspectionVisa)}</bdi></button>`).join("")}
      ${window.App.role()==="INSPECTION" && P.hasPerm("pv.accredit") && arc.inspectionVisa && arc.accreditedAt ? `<button class="btn btn-sm no-print" onclick="AT_FLOWS.reviewMinutesMail('${id}')">حالة إرسال المحضر</button>`:""}
      ${flows.canCorrect(arc) ? `<button class="btn btn-sm btn-primary no-print" onclick="AT_FLOWS.openCorrection('${id}')">محضر تصحيحي</button>` : ""}
    </div>`;
  }

  function buildArchiveRows(queryText) {
    const q = String(queryText || "").trim().toLowerCase();
    const list=window.App.vis(window.state.archive || []);
    return rowsFor("archive",list,x => `<tr>
        <td><b>${U.esc(x.assocName)}</b></td>
        <td>${U.esc(U.wName(x.wilaya))}</td>
        <td>${x.documentKind === "NO_QUORUM" ? "محضر عدم اكتمال النصاب" : U.esc(U.gaType(x.type))}</td>
        <td class="ltr"><b>${U.esc(x.inspectionVisa)}</b></td>
        <td>${U.esc(x.accreditedAt || "دون تاريخ اعتماد")}</td>
        <td>${U.esc(x.presidentName || "—")}<div class="small muted ltr">${U.esc(U.maskNin(x.presidentNin))}</div></td>
        <td>${archiveActions(x)}</td>
      </tr>`, {external:true,query:q,fields:x=>G.fields(x)+" "+[x.presidentName,x.presidentNin,...window.AT_FLOWS.versions(x).map(c=>c.inspectionVisa)].join(" ")});
  }

  function buildFilesRows() {
    const q = filesQ.toLowerCase();
    const list = M.visibleFiles()
      .filter(f => filesBox === "sent" ? M.isFileSentByCurrentUser(f)
        : filesBox === "inbox" ? M.isFileReceivedByCurrentUser(f) : true)
      .filter(f => !filesC || f.category === filesC);
    const ST = {
      STORED: ["محفوظ في Drive", "ok"],
      SENT: ["أُرسل", "info"],
      PENDING_RETRY: ["بانتظار الإعادة", "warn"],
      FAILED: ["تعذّر الإرسال", "danger"],
      SENDING: ["جارٍ الإرسال", "warn"]
    };
    const icon = m => (m || "").startsWith("image/") ? "file-image" : m === "application/pdf" ? "file-pdf" : "file-lines";

    return rowsFor("files",list,f => {
      const [sl, sc] = f.status === "PENDING_RETRY" && f.driveId ? ["محفوظ في Drive؛ البريد معلّق", "warn"] : ST[f.status] || ["—", "gray"];
      const needsReview = f.verificationStatus === "needs_review";
      return `<tr>
        <td><i class="fas fa-${icon(f.mime)}" style="color:var(--primary-2)"></i> <b>${U.esc(U.maskSensitiveText(f.name))}</b><div class="small muted">${U.esc(U.maskSensitiveText(f.subject))}</div></td>
        <td>${U.esc(f.category)}</td>
        <td>${U.esc(U.maskSensitiveText(f.fromName))}${f.source === "EMAIL" ? " " + U.badge("بريد وارد", "info") : ""}${needsReview ? " " + U.badge("بحاجة لمراجعة", "warn") : ""}</td>
        <td>${U.esc(U.maskSensitiveText(f.toLabel))}</td>
        <td class="small">${U.esc(f.createdAt)}<br>${U.fmtSize(f.size)}</td>
        <td>${U.badge(sl, sc)}${f.lastError ? `<div class="small muted">${U.esc(U.maskSensitiveText(f.lastError))}</div>` : ""}</td>
        <td><div class="row-actions">
          <button type="button" class="btn btn-sm" onclick="AT_MAIL.openFile('${U.esc(f.id)}')">معاينة</button>
          <button type="button" class="btn btn-sm btn-blue" onclick="AT_MAIL.downloadFile('${U.esc(f.id)}')">تحميل</button>
          ${P.hasPerm("files.upload") && ["FAILED", "PENDING_RETRY", "SENT"].includes(f.status) && f.fromUser === window.currentUser.username ? `<button type="button" class="btn btn-sm btn-warn" onclick="AT_MAIL.resendFile('${U.esc(f.id)}')">إعادة إرسال</button>` : ""}
          ${P.hasPerm("files.manage") ? `<button type="button" class="btn btn-sm" onclick="AT_MAIL.assignFile('${U.esc(f.id)}')">إسناد</button><button type="button" class="btn btn-sm btn-danger" onclick="AT_MAIL.deleteFile('${U.esc(f.id)}')">حذف</button>` : ""}
        </div></td>
      </tr>`;
    },{external:true,scope:filesBox+"|"+filesC,query:q,fields:f=>[f.name,f.subject,f.fromName,f.toLabel,f.createdAt,f.category].join(" ")});
  }

  function filterAssocs(val) {
    assocQ = val;
    if(G?.update("assocs",val))return;
    const rows = buildAssocRows(assocQ);
    window.UI.setRegion("assocTableRegion", window.UI.table(["اسم الجمعية", "رقم الاعتماد", "الصفة", "الحالة", "العمليات"], rows));
  }

  function filterArchive(val) {
    archiveQ = val;
    if(G?.update("archive",val))return;
    const rows = buildArchiveRows(archiveQ);
    window.UI.setRegion("archiveTableRegion", window.UI.table(["الجمعية", "الولاية", "النوع", "التأشيرة", "تاريخ الاعتماد", "الرئيس / NIN", "المحاضر"], rows, "لا توجد سجلات مؤرشفة بعد."));
  }

  function setFilesQ(val) {
    filesQ = val;
    if(G?.update("files",val))return;
    window.UI.setRegion("filesTableRegion", window.UI.table(["الملف", "التصنيف", "من", "إلى", "التاريخ والحجم", "الحالة", "إجراءات"], buildFilesRows(), "لا توجد ملفات مطابقة."));
  }

  function setFilesC(val) {
    filesC = val;
    window.UI.setRegion("filesTableRegion", window.UI.table(["الملف", "التصنيف", "من", "إلى", "التاريخ والحجم", "الحالة", "إجراءات"], buildFilesRows(), "لا توجد ملفات مطابقة."));
  }

  function setFilesBox(val) {
    filesBox = ["all", "inbox", "sent"].includes(val) ? val : "all";
    window.UI.setRegion("filesTableRegion", window.UI.table(["الملف", "التصنيف", "من", "إلى", "التاريخ والحجم", "الحالة", "إجراءات"], buildFilesRows(), "لا توجد ملفات مطابقة."));
  }

  const chartColors = ["#087a67", "#3874c6", "#bb731a", "#8a5bac", "#b04454", "#49717a", "#526044"];
  const percent = (n, total) => total ? (100 * n / total).toFixed(1).replace(/\.0$/, "") + "٪" : "—";

  function ring(parts, text) {
    const sum = parts.reduce((a, b) => a + b, 0);
    let end = 0;
    const bands = parts.map((n, i) => {
      const start = end;
      end += sum ? n / sum * 100 : 0;
      return `${chartColors[i % chartColors.length]} ${start}% ${end}%`;
    });
    return `<div class="stat-ring" style="--segments:${sum ? "conic-gradient(" + bands.join(",") + ")" : "#dce6e3"}"><b dir="ltr">${text}</b></div>`;
  }

  function distribution(title, items, group) {
    const counts = new Map();
    for (const item of items) {
      const label = group(item) || "غير محدد";
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    return `<section class="panel stat-slice"><h3>${title}</h3><div class="ring-layout">
      ${ring([...counts.values()], items.length)}
      <ul>${[...counts].map(([label, n], i) => `<li><i style="background:${chartColors[i % chartColors.length]}"></i>
        <span>${U.esc(label)}</span><b>${n}</b><small dir="ltr">${percent(n, items.length)}</small></li>`).join("") || "<li>لا بيانات</li>"}</ul></div></section>`;
  }

  function nationalShares(localClubs, localAssemblies, totals) {
    return [["الجمعيات", localClubs, totals?.associations], ["الجمعيات العامة", localAssemblies, totals?.assemblies]]
      .map(([title, n, total]) => {
        const valid = Number.isSafeInteger(total) && total >= n;
        return `<section class="panel stat-slice ring-layout">
          ${ring(valid ? [n, total - n] : [], valid ? percent(n, total) : "—")}
          <div><h3>${title}</h3><div>الولاية <b>${n}</b></div><div>الوطن <b>${valid ? total : "—"}</b></div></div>
        </section>`;
      }).join("");
  }

  function wilayaOverview(A, D, C, Ap, results, Arc) {
    const user = window.currentUser;
    window.AT_SYNC?.loadNationalOverviewData?.().then(totals => {
      if (user !== window.currentUser || !totals) return;
      const { A, D } = getOverviewDatasets();
      window.UI.setRegion("nationalShares", nationalShares(A.length, D.length, totals));
    });
    const stats = [
      ["الجمعيات", A.length], ["الجمعيات العامة", D.length], ["محاضر قيد التدقيق", results.filter(r => !r.accredited).length],
      ["محاضر معتمدة", Arc.length], ["الممثلون المعتمدون", (window.state.representatives || []).filter(r => r.wilaya === user.wilaya && r.status === "APPROVED").length],
      ["طعون معلقة", Ap.filter(a => a.status === "PENDING").length]
    ];
    const labels = {PENDING:"قيد الدراسة", HELD:"منعقدة", APPROVED:"مبرمجة", POSTPONED:"مؤجلة", ARCHIVED:"مؤرشفة", ACCREDITED:"معتمدة", REJECTED:"مرفوضة", CANCELED:"ملغاة", DRAFT:"مسودة"};
    const director=user.role==="DJS-DIRECTOR";
    const scopeSwitch=director?`<div class="scope-split">
      <button type="button" class="scope-card ${directorScope==="local"?"active":""}" aria-pressed="${directorScope==="local"}" onclick="AT_PAGES.setDirectorScope('local')"><b><i class="fas fa-location-dot"></i> المستوى المحلي (الولائي)</b></button>
      <button type="button" class="scope-card ${directorScope==="national"?"active":""}" aria-pressed="${directorScope==="national"}" onclick="AT_PAGES.setDirectorScope('national')"><b><i class="fas fa-globe"></i> المستوى الوطني</b></button>
    </div>`:"";
    const top=window.UI.head("نظرة عامة", U.wName(user.wilaya))+scopeSwitch;
    if(director && directorScope==="national")return top+`<div class="wilaya-stats"><h2>حصة الولاية من الإجمالي الوطني</h2><div id="nationalShares" class="stat-charts" aria-live="polite">${nationalShares(A.length,D.length)}</div></div>`;
    return top + `<div class="wilaya-stats">
      <div class="stat-counts">${stats.map(([label, n]) => `<div class="stat"><b>${n}</b><span>${label}</span></div>`).join("")}</div>
      <div class="stat-charts">
        ${distribution("حالة الجمعيات", A, a => a.status)}
        ${distribution("أنواع الجمعيات العامة", D, d => U.gaType(d.type).split(" ")[0])}
        ${distribution("حالة الملفات", D, d => labels[d.status] || d.status)}
        ${distribution("المحاضر المعتمدة", Arc, r => r.documentKind === "NO_QUORUM" ? "عدم اكتمال النصاب" : "انعقاد")}
        ${distribution("الترشحات", C, c => U.decStatus(c.status)[0])}
        ${distribution("الطعون", Ap, a => U.decStatus(a.status)[0])}
      </div>
      <h2>حصة الولاية من الإجمالي الوطني</h2>
      <div id="nationalShares" class="stat-charts" aria-live="polite">${nationalShares(A.length, D.length)}</div>
    </div>`;
  }

  const PAGES = {
    overview() {
      const { useNational, A, D, C, Ap, results, Arc } = getOverviewDatasets();
      if (["DJS-DIRECTOR", "DJS-BUREAU", "INSPECTION"].includes(window.App.role())) {
        const office=window.state.entities.find(e=>e.id===window.currentUser.entityId);
        const mail=office ? `<div class="toolbar"><span>بريد إشعارات المصلحة <bdi>${U.esc(office.notificationEmail||window.AT_CONFIG.centralEmail)}</bdi></span>
          <button class="btn btn-sm" onclick="AT_FLOWS.editRegisteredEmail('entity','${U.esc(office.id)}')">تغيير بريد الإشعارات</button></div>` : "";
        return mail+wilayaOverview(A, D, C, Ap, results, Arc.filter(r => r.inspectionVisa && r.accreditedAt));
      }
      const pendPV = results.filter(r => !r.accredited).length;
      const conflicts = P.hasPerm("conflicts.view") ? S.detectNinConflicts() : [];
      const lockedAges = D.filter(d => d.type === "AGE" && S.hasPendingAgeAppeal(d.assocId, d.id));
      const lockedWilayas = Array.from(new Set(lockedAges.map(d => U.wName(d.wilaya))));
      const quorumEligible = D.filter(d => S.calculateQuorum(d).quorumRequired > 0);
      const accreditedPct = A.length ? Math.round((Arc.length / A.length) * 100) : 0;

      const adminSelector = window.App.role() === "ADMIN-ALL" ? `
        <div class="scope-split">
          <button type="button" class="scope-card ${adminOverviewWilaya ? "active" : ""}" aria-pressed="${Boolean(adminOverviewWilaya)}" onclick="AT_PAGES.setAdminOverviewWilaya('${DEFAULT_ADMIN_OVERVIEW_WILAYA}')">
            <div><b><i class="fas fa-location-dot"></i> أم البواقي (04)</b><span>مؤشرات الولاية</span></div>
          </button>
          <button type="button" class="scope-card ${adminOverviewWilaya ? "" : "active"}" aria-pressed="${!adminOverviewWilaya}" onclick="AT_PAGES.setAdminOverviewWilaya('')">
            <div><b><i class="fas fa-globe"></i> جميع الولايات</b><span>المؤشرات الوطنية</span></div>
          </button>
        </div>` : "";
      const card = (key, val, label, cls = "") => {
        const active = selectedOverviewCard === key;
        return `<button type="button" class="stat clickable ${cls} ${active ? "active-stat" : ""}" data-card-key="${U.esc(key)}" aria-pressed="${active}" onclick="AT_PAGES.selectOverviewCard('${U.esc(key)}')" title="اضغط لعرض التفاصيل مرتبة"><b>${U.esc(val)}</b><span>${U.esc(label)}</span></button>`;
      };

      const overviewScopeLabel = useNational ? "المستوى الوطني" : getOverviewScope() === "focus" ? "أم البواقي (04)" : "المستوى الولائي";
      return window.UI.head("نظرة عامة", `النطاق المعروض: ${overviewScopeLabel} — الجهة: ${U.roleLabel(window.App.role(), window.currentUser?.wilaya)}`)
        + adminSelector
        + (lockedAges.length ? `<div class="alert alert-warn"><i class="fas fa-lock"></i> توجد <b>${lockedAges.length}</b> جمعية انتخابية (AGE) مقفلة تلقائياً بانتظار بت ${lockedWilayas.length > 1 ? "مديري الشباب والرياضة لولايات" : "مدير الشباب والرياضة لولاية"} ${U.esc(lockedWilayas.join("، "))} في الطعون.</div>` : "")
        + (conflicts.length ? `<div class="alert alert-danger"><i class="fas fa-triangle-exclamation"></i> <b>تنبيه تعدد العهدات (NIN):</b> تم رصد <b>${conflicts.length}</b> حالة لنفس رقم التعريف الوطني في رئاسة أكثر من جمعية! <button type="button" class="btn btn-sm btn-danger" onclick="App.go('conflicts')">معاينة الحالات</button></div>` : "")
        + `<div class="cards">
          ${card("all_assocs", A.length, "جمعية مسجلة")}
          ${card("active_assocs", A.filter(a => a.status === "نشطة").length, "جمعية نشطة")}
          ${card("pending_dos", D.filter(d => d.status === "PENDING").length, "طلبات قيد الدراسة", "warn")}
          ${card("approved_dos", D.filter(d => S.activeAppointment(d)).length, "مبرمجة للميدان", "blue")}
          ${card("pending_pv", pendPV, "محاضر بانتظار المفتشية", "purple")}
          ${card("archived_pv", `${Arc.length} (${accreditedPct}%)`, "محاضر معتمدة ومؤرشفة")}
          ${card("pending_appeals", Ap.filter(a => a.status === "PENDING").length, "طعون قيد الانتظار", "dang")}
          ${card("pending_cands", C.filter(c => c.status === "PENDING").length, "ترشحات قيد التأشير", "warn")}
          ${card("quorum_dos", quorumEligible.length, "ملفات بنصاب محسوب", "blue")}
        </div>`
        + `<div id="overviewDrilldownRegion">${renderOverviewDrilldown(selectedOverviewCard, A, D, C, Ap, results, Arc)}</div>`
        + `<div class="grid2">
          <div class="panel"><h3>حالة الجمعيات</h3><div class="chart-box"><canvas id="c1"></canvas></div></div>
          <div class="panel"><h3>${useNational ? "توزيع الجمعيات حسب الولاية" : "الجمعيات العامة حسب النوع"}</h3><div class="chart-box"><canvas id="c2"></canvas></div></div>
        </div>`;
    },

    associations() {
      const rows = buildAssocRows(assocQ);
      return window.UI.head(
        "الجمعيات الرياضية",
        `${window.App.scopeLabel()} — ${window.App.vis(window.state.associations).length} جمعية`,
        `<input class="form-input" id="fq" aria-label="بحث في الجمعيات" placeholder="الاسم أو الاعتماد أو الولاية أو البلدية…" value="${U.esc(assocQ)}" oninput="AT_PAGES.filterAssocs(this.value)">
         ${P.hasPerm("assoc.create") ? `<button type="button" class="btn btn-primary" onclick="AT_FLOWS.createAssoc()"><i class="fas fa-plus"></i> تسجيل جمعية</button>` : ""}`
      ) + `<div class="panel" id="assocTableRegion">${window.UI.table(["اسم الجمعية", "رقم الاعتماد", "الصفة", "الحالة", "العمليات"], rows)}</div>`;
    },

    members() {
      const list = window.App.vis(window.state.associations);
      if (!list.length) return window.UI.head("الأعضاء") + `<div class="empty">لا توجد جمعيات في نطاقك.</div>`;
      const sel = U.$("msel")?.value || list[0].id;
      const a = list.find(x => x.id === sel) || list[0];
      const ms = S.registeredMembers(a);
      const q = S.calculateQuorum(ms);
      const paidPct = q.votingCount ? Math.round((q.paidVotingCount / q.votingCount) * 100) : 0;

      const canApplyMembership = !S.clubRestricted() && (P.hasPerm("members.add") || P.hasPerm("ga.request") || window.App.role() === "CLUB");
      const actions = `
        <select class="form-input" id="msel" aria-label="اختر الجمعية" onchange="App.render()">${list.map(x => `<option value="${U.esc(x.id)}" ${x.id === a.id ? "selected" : ""}>${U.esc(x.name)}</option>`).join("")}</select>
        ${canApplyMembership ? `<button type="button" class="btn btn-blue" onclick="AT_FLOWS.submitMembershipApplication('${U.esc(a.id)}')"><i class="fas fa-id-card"></i> تقديم طلب انخراط</button>` : ""}
        ${P.hasPerm("members.import") ? `<button type="button" class="btn btn-blue" onclick="AT_FLOWS.importMembers('${U.esc(a.id)}')"><i class="fas fa-file-import"></i> استيراد قائمة</button>` : ""}
        ${P.hasPerm("members.add") ? `<button type="button" class="btn btn-primary" onclick="AT_FLOWS.addMember('${U.esc(a.id)}')"><i class="fas fa-user-plus"></i> إضافة عضو</button>` : ""}
      `;

      const canTogglePaid = window.App.role() === "DJS-BUREAU" && P.hasPerm("members.paid") && window.AT_FLOWS.canEditPayment(a);
      const rows = rowsFor("members",ms,(m, i) => {
        const catMeta = window.AT_CONST.MEMBER_CATEGORIES[m.category] || window.AT_CONST.MEMBER_CATEGORIES.GENERAL;
        let paidCell = "";
        if (m.category === "NON_VOTING") {
          paidCell = U.badge("مستثنى من التصويت", "gray");
        } else if (canTogglePaid) {
          paidCell = `<button type="button" class="paid-toggle-btn ${m.paid ? "is-paid" : "is-unpaid"}" onclick="AT_FLOWS.togglePaid('${U.esc(a.id)}',${i})" title="اضغط لتغيير حالة الاشتراك">${m.paid ? '<i class="fas fa-check"></i> مسدد' : '<i class="fas fa-xmark"></i> غير مسدد'}</button>`;
        } else {
          paidCell = U.badge(m.paid ? "مسدد" : "غير مسدد", m.paid ? "ok" : "danger");
        }
        return `<tr>
          <td><b>${U.esc(m.name)}</b></td>
          <td class="ltr">${U.esc(window.AT_FLOWS.maskMemberNin(m.nin))}</td>
          <td>${U.esc(m.position)} ${U.badge(catMeta.label.split("(")[0].trim(), catMeta.badgeClass)}</td>
          <td>${paidCell}</td>
          <td>${S.canStrike(a) ? `<button type="button" class="btn btn-sm btn-danger" onclick="AT_FLOWS.removeMember('${U.esc(a.id)}',${i})">شطب مسبب</button>` : ""}</td>
        </tr>`;
      },{scope:a.id,fields:m=>G.fields(m)+" "+U.maskNin(m.nin)});

      return window.UI.head("سجل المنخرطين والنصاب القانوني", `${a.name}`, actions)
        + `<div class="quorum-box">
            <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px">
              <span><b>أعضاء الجمعية:</b> ${q.votingCount} • <b>المسددون:</b> ${q.paidVotingCount} (${paidPct}%)</span>
              <span><b>النصاب القانوني المطلوب (${U.esc(q.ratioLabel)}):</b> <b style="color:var(--primary);font-size:15px">${q.quorumRequired} عضو</b></span>
            </div>
            <div class="quorum-bar"><div class="quorum-fill" style="width:${paidPct}%"></div></div>
          </div>`
        + `<div class="panel">${window.UI.table(["الاسم", "رقم التعريف الوطني", "الصفة والفئة", "الاشتراك والتصويت", "إجراء"], rows, "لا يوجد أعضاء مسجلون بعد.")}</div>`
        + (window.AT_FLOWS?.approvedApplicantsPanelHtml ? window.AT_FLOWS.approvedApplicantsPanelHtml(a) : "");
    },

    assemblies() {
      const allVis = window.App.vis(window.state.dossiers);
      const list = allVis.filter(d => !["ARCHIVED", "CANCELED"].includes(d.status));
      const rows = rowsFor("assemblies",list,d => {
        const [sl, sc] = S.fieldRecord(d)?.review?[S.fieldRecord(d).label,"danger"]:d.status==="APPROVED"&&!d.submittedAt?["مقبولة","blue"]:U.gaStatus(d.status);
        const q = S.calculateQuorum(d);
        const ageLocked = S.hasPendingAgeAppeal(d.assocId, d.id);
        const dateVal = d.date || d.submittedAt || "";
        return `<tr>
          <td>
            <b>${U.esc(d.assocName)}</b>
            ${d.repName ? `<div class="small muted">الممثل: ${U.esc(d.repName)}</div>` : ""}
            ${ageLocked ? `<div style="margin-top:3px">${U.badge("طعن معلّق", "danger")}</div>` : ""}
          </td>
          <td>${U.esc(U.gaType(d.type))}</td>
          <td>${U.badge(sl, sc)}${S.fieldRecord(d)&&!S.fieldRecord(d).review?`<div style="margin-top:5px">${U.badge(S.fieldRecord(d).label,S.fieldRecord(d).review?"danger":"info")}</div>`:""}</td>
          <td>${U.esc(dateVal)} ${U.esc(d.time || "")}</td>
          <td class="small">النصاب: <b>${q.quorumRequired}</b> (${q.paidVotingCount}/${q.votingCount})</td>
          <td>${U.esc(d.place || "—")}</td>
          <td><div class="row-actions">
            <button type="button" class="btn btn-sm btn-primary" onclick="AT_FLOWS.viewDossier('${U.esc(d.id)}')"><i class="fas fa-eye"></i> التفاصيل</button>
          </div></td>
        </tr>`;
      });

      const headerActions = `
        <div class="row-actions">
          <button type="button" class="btn btn-sm ${assembliesViewMode === "table" ? "btn-primary" : ""}" onclick="AT_PAGES.setAssembliesView('table')"><i class="fas fa-table"></i> جدول</button>
          <button type="button" class="btn btn-sm ${assembliesViewMode === "calendar" ? "btn-primary" : ""}" onclick="AT_PAGES.setAssembliesView('calendar')"><i class="fas fa-calendar-days"></i> تقويم</button>
          ${P.hasPerm("ga.request") ? `<button type="button" class="btn btn-primary" onclick="AT_FLOWS.requestGA()"><i class="fas fa-plus"></i> طلب جمعية عامة</button>` : ""}
        </div>
      `;

      const bodyHtml = assembliesViewMode === "calendar"
        ? `<div class="panel" id="assembliesPanelRegion">${renderCalendar(allVis)}</div>`
        : `<div class="panel" id="assembliesPanelRegion">${window.UI.table(["الجمعية", "النوع", "الحالة", "الموعد", "النصاب", "المكان", "إجراءات"], rows)}</div>`;

      const alerts=list.filter(d=>S.fieldRecord(d)?.review);
      return window.UI.head("الجمعيات العامة", "", headerActions) + (alerts.length?
        `<div class="alert alert-warn"><b>ملفات تتطلب تدخلًا إداريًا (${alerts.length})</b><div class="row-actions">${alerts.map(d=>
          `<button type="button" class="btn btn-sm" data-id="${U.esc(d.id)}" onclick="AT_FLOWS.viewDossier(this.dataset.id)">${U.esc(d.assocName)} · ${S.fieldRecord(d).label}</button>`).join("")}</div></div>`:"") + bodyHtml;
    },

    candidacies() {
      const candidates = window.App.vis(window.state.candidates);
      const renderCandidateRows = (list,key="all") => rowsFor("candidates-"+key,list,c => {
        const [sl, sc] = U.decStatus(c.status);
        const needsReview = c.verificationStatus === "needs_review";
        return `<tr>
          <td>
            <b>${U.esc(c.name)}</b>
            ${c.source === "EMAIL" ? " " + U.badge("من البريد", "info") : ""}
            ${needsReview ? " " + U.badge("بحاجة لمراجعة", "warn") : ""}
            ${c.verificationNote ? `<div class="small muted">${U.esc(c.verificationNote)}</div>` : ""}
          </td>
          <td class="ltr">${U.esc(U.maskNin(c.nin))}</td>
          <td>${U.esc(c.position)}</td>
          <td>${U.esc(c.assocName)}</td>
          <td>${U.badge(sl, sc)}${c.decisionNote ? `<div class="small muted">${U.esc(c.decisionNote)}</div>` : ""}</td>
          <td><div class="row-actions">
            ${c.fileId ? `<button type="button" class="btn btn-sm" onclick="AT_MAIL.openFile('${U.esc(c.fileId)}')">الملف</button>` : ""}
            ${needsReview && P.hasPerm("cand.decide") ? `<button type="button" class="btn btn-sm btn-warn" onclick="AT_MAIL.verifyInboundEntry('CAND','${U.esc(c.id)}')">تأكيد البيانات</button>` : ""}
            ${P.hasPerm("cand.decide") && c.status === "PENDING" ? `<button type="button" class="btn btn-sm btn-primary" onclick="AT_FLOWS.decideCand('${U.esc(c.id)}',true)">قبول</button><button type="button" class="btn btn-sm btn-danger" onclick="AT_FLOWS.decideCand('${U.esc(c.id)}',false)">رفض مسبب</button>` : ""}
            ${P.hasPerm("cand.refer_appeal") && c.status === "REJECTED" ? `<button type="button" class="btn btn-sm btn-warn" onclick="AT_FLOWS.referCandAsAppeal('${U.esc(c.id)}')">تقديم طعن</button>` : ""}
          </div></td>
        </tr>`;
      });
      const appeals = window.App.vis(window.state.appeals);
      const renderAppealRows = (list,key="all") => rowsFor("appeals-"+key,list,a => {
        const [sl, sc] = U.decStatus(a.status);
        const needsReview = a.verificationStatus === "needs_review";
        const actions = `${a.fileId ? `<button type="button" class="btn btn-sm" onclick="AT_MAIL.openFile('${U.esc(a.fileId)}')">المرفق</button>` : ""}
          ${needsReview && (P.hasPerm("appeal.decide") || P.hasPerm("appeal.register")) ? `<button type="button" class="btn btn-sm btn-warn" onclick="AT_MAIL.verifyInboundEntry('APPEAL','${U.esc(a.id)}')">مراجعة البيانات</button>` : ""}
          ${P.hasPerm("appeal.decide") && a.status === "PENDING" ? `<button type="button" class="btn btn-sm btn-primary" onclick="AT_FLOWS.decideAppeal('${U.esc(a.id)}',true)">قبول</button><button type="button" class="btn btn-sm btn-danger" onclick="AT_FLOWS.decideAppeal('${U.esc(a.id)}',false)">رفض مسبب</button>` : window.App.role() === "INSPECTION" && a.status === "PENDING" ? U.badge("قرار المدير مطلوب", "warn") : ""}`;
        return `<tr><td><b>${U.esc(a.appellant)}</b></td><td class="ltr">${U.esc(U.maskNin(a.nin))}</td><td>${U.esc(a.assocName)}</td><td>${U.esc(a.subject)}</td><td>${U.badge(sl, sc)}${a.decisionNote ? `<div class="small muted">${U.esc(a.decisionNote)}</div>` : ""}</td><td><div class="row-actions">${actions}</div></td></tr>`;
      });
      if (window.App.role() === "DJS-BUREAU") {
        const byAssociation = (a, b) => String(a.assocName || "").localeCompare(String(b.assocName || ""), "ar") ||
          String(a.name || a.appellant || "").localeCompare(String(b.name || b.appellant || ""), "ar");
        const groups = [
          ["PENDING", "قيد الانتظار"],
          ["REJECTED", "مرفوض — يحق له الطعن"],
          ["APPROVED", "مقبول"]
        ];
        const candidacyPanels = groups.map(([status, label]) => {
          const list = candidates.filter(candidate => candidate.status === status).sort(byAssociation);
          return `<div class="panel"><h3>ملفات الترشح — ${label} (${list.length})</h3>${window.UI.table(["المترشح", "رقم التعريف (NIN)", "المنصب", "الجمعية", "الحالة", "إجراءات"], renderCandidateRows(list,status), `لا توجد ملفات ترشح ${label}.`)}</div>`;
        }).join("");
        const otherCandidates = candidates.filter(candidate => !groups.some(([status]) => candidate.status === status)).sort(byAssociation);
        const otherPanel = otherCandidates.length
          ? `<div class="panel"><h3>ملفات ترشح بحالات أخرى (${otherCandidates.length})</h3>${window.UI.table(["المترشح", "رقم التعريف (NIN)", "المنصب", "الجمعية", "الحالة", "إجراءات"], renderCandidateRows(otherCandidates))}</div>`
          : "";
        const sortedAppeals = [...appeals].sort(byAssociation);
        const pendingAppeals = sortedAppeals.filter(appeal => appeal.status === "PENDING");
        const finalRejectedAppeals = sortedAppeals.filter(appeal => appeal.status === "REJECTED");
        const otherAppeals = sortedAppeals.filter(appeal => !["PENDING", "REJECTED"].includes(appeal.status));
        const appealPanels = [
          ["الطعون قيد الانتظار", pendingAppeals],
          ["الطعون المرفوضة نهائياً", finalRejectedAppeals],
          ["طعون أخرى", otherAppeals]
        ].filter(([, list]) => list.length).map(([label, list]) =>
          `<div class="panel"><h3>${label} (${list.length})</h3>${window.UI.table(["الطاعن", "NIN", "الجمعية", "الموضوع", "الحالة", "إجراءات"], renderAppealRows(list,label))}</div>`
        ).join("");
        return window.UI.head(
          "الترشحات والطعون",
          "",
          P.hasPerm("cand.submit") ? `<button type="button" class="btn btn-primary" onclick="AT_FLOWS.addCand()"><i class="fas fa-plus"></i> تسجيل ترشح</button>` : ""
        ) + candidacyPanels + otherPanel
          + `<div class="panel"><h3>الطعون</h3>${appealPanels || `<div class="empty">لا توجد طعون مسجلة.</div>`}</div>`;
      }

      const rows = renderCandidateRows(candidates);
      const appealRows = renderAppealRows(appeals);
      return window.UI.head(
        "الترشحات والطعون",
        "",
        P.hasPerm("cand.submit") ? `<button type="button" class="btn btn-primary" onclick="AT_FLOWS.addCand()"><i class="fas fa-plus"></i> تسجيل ترشح</button>` : ""
      ) + `<div class="panel"><h3>ملفات الترشح (${rows.length})</h3>${window.UI.table(["المترشح", "رقم التعريف (NIN)", "المنصب", "الجمعية", "الحالة", "إجراءات"], rows)}</div>
        <div class="panel"><h3>الطعون (${appealRows.length})</h3>${window.UI.table(["الطاعن", "رقم التعريف (NIN)", "الجمعية", "الموضوع", "الحالة", "إجراءات"], appealRows)}</div>`;
    },

    disputes() {
      const isInsp = window.App.role() === "INSPECTION";
      const canDecide = P.hasPerm("appeal.decide");
      const rows = rowsFor("appeals",window.App.vis(window.state.appeals).filter(a=>a.appealType==="CANDIDACY"),a => {
        const [sl, sc] = U.decStatus(a.status);
        const needsReview = a.verificationStatus === "needs_review";
        let actionHtml = "";
        if (a.fileId) actionHtml += `<button type="button" class="btn btn-sm" onclick="AT_MAIL.openFile('${U.esc(a.fileId)}')">المرفق</button>`;
        if (needsReview && (canDecide || P.hasPerm("appeal.register"))) {
          actionHtml += `<button type="button" class="btn btn-sm btn-warn" onclick="AT_MAIL.verifyInboundEntry('APPEAL','${U.esc(a.id)}')">مراجعة البيانات</button>`;
        }
        if (canDecide && a.status === "PENDING") {
          actionHtml += `<button type="button" class="btn btn-sm btn-primary" onclick="AT_FLOWS.decideAppeal('${U.esc(a.id)}',true)">قبول</button><button type="button" class="btn btn-sm btn-danger" onclick="AT_FLOWS.decideAppeal('${U.esc(a.id)}',false)">رفض مسبب</button>`;
        } else if (isInsp && a.status === "PENDING") {
          actionHtml += U.badge("بانتظار قرار المدير", "warn");
        }
        return `<tr>
          <td>
            <b>${U.esc(a.appellant)}</b>
            ${needsReview ? " " + U.badge("بحاجة لمراجعة", "warn") : ""}
            <div class="small muted ltr">${U.esc(a.email || "")}</div>
            ${a.verificationNote ? `<div class="small muted">${U.esc(a.verificationNote)}</div>` : ""}
          </td>
          <td class="ltr">${U.esc(U.maskNin(a.nin))}</td>
          <td>${U.esc(a.assocName)}</td>
          <td>${U.esc(a.subject)}</td>
          <td>${U.badge(sl, sc)}${a.decisionNote ? `<div class="small muted">${U.esc(a.decisionNote)}</div>` : ""}</td>
          <td><div class="row-actions">${actionHtml}</div></td>
        </tr>`;
      });

      return window.UI.head(
        "طعون رفض الترشح",
        "",
        P.hasPerm("appeal.register") ? `<button type="button" class="btn btn-primary" onclick="AT_FLOWS.addAppeal()"><i class="fas fa-plus"></i> تسجيل وإحالة طعن</button>` : ""
      ) + `<div class="panel">${window.UI.table(["الطاعن", "NIN", "الجمعية", "الموضوع", "الحالة والتعليل", "إجراء"], rows)}</div>`;
    },

    audit() {
      const all = window.App.vis(window.state.results);
      const pend = all.filter(r => !r.accredited);
      const canAcc = P.hasPerm("pv.accredit");

      const pr = rowsFor("pending-pv",pend,r => {
        const ageLocked = r.documentKind !== "NO_QUORUM" && S.hasPendingAgeAppeal(r.assocId, r.dossierId);
        const fromApp = r.source === "APP";
        return `<tr>
          <td>
            <b>${U.esc(r.assocName)}</b>
            ${fromApp ? " " + U.badge("وارد من التطبيق", "info") : ""}
            ${r.directorName ? `<div class="small muted">الممثل: ${U.esc(r.directorName)}</div>` : ""}
          </td>
          <td>${r.documentKind === "NO_QUORUM" ? "محضر عدم اكتمال النصاب" : U.esc(U.gaType(r.type))}</td>
          <td>${U.esc(r.place || "—")}</td>
          <td>
            ${U.esc(r.presentCount ?? r.openingPresentCount ?? "—")} / ${U.esc(r.quorumRequired ?? "—")}
            ${(() => { const pb = U.proxyBreakdown(r); return (pb.represented > 0 || pb.cancelled > 0) ? `<div class="small muted">شخصي: ${pb.personal} • وكالة: ${pb.represented}${pb.cancelled > 0 ? ` • ملغاة: ${pb.cancelled}` : ""}</div>` : ""; })()}
          </td>
          <td>${ageLocked ? U.badge("طعن معلّق", "danger") : U.badge(r.documentKind === "NO_QUORUM" ? "محضر عدم نصاب" : "بانتظار التدقيق", "warn")}</td>
          <td><div class="row-actions">
            ${canAcc ? `<button type="button" class="btn btn-sm btn-primary" onclick="AT_FLOWS.openInspectionWorkbench('${U.esc(r.id)}')"><i class="fas fa-clipboard-check"></i> ${r.documentKind === "NO_QUORUM" ? "تدقيق محضر عدم النصاب" : "تدقيق واعتماد"}</button>` : U.badge("بانتظار المفتشية", "gray")}
          </div></td>
        </tr>`;
      });

      return window.UI.head(
        "التدقيق والاعتماد",
        "",
        ""
      ) + `<div class="panel"><h3>محاضر بانتظار التدقيق (${pend.length})</h3>${window.UI.table(["الجمعية", "النوع", "المكان", "الحضور/النصاب", "الحالة", "إجراء"], pr, "لا توجد محاضر بانتظار الاعتماد.")}</div>`;
    },

    archive() {
      const rows = buildArchiveRows(archiveQ);
      return window.UI.head(
        "الأرشيف الدائم",
        "",
        `<input class="form-input" id="arcq" aria-label="بحث في الأرشيف" placeholder="بحث في الأرشيف…" value="${U.esc(archiveQ)}" oninput="AT_PAGES.filterArchive(this.value)"><button type="button" class="btn" onclick="window.print()"><i class="fas fa-print"></i> طباعة</button>`
      ) + `<div class="panel" id="archiveTableRegion">${window.UI.table(["الجمعية", "الولاية", "النوع", "التأشيرة", "تاريخ الاعتماد", "الرئيس / NIN", "المحاضر"], rows, "لا توجد سجلات مؤرشفة بعد.")}</div>`;
    },

    "rep-requests"() {
      const reps = window.App.vis(window.state.representatives);
      const pendingReps = reps.filter(r => r.status === "PENDING");
      const approvedReps = reps.filter(r => r.status === "APPROVED");
      const rejectedReps = reps.filter(r => r.status === "REJECTED");
      const hideRepCodes = true;
      const pendingRows = rowsFor("pending-reps",pendingReps,r => `<tr>
        <td><b>${U.esc(r.fullName)}</b></td>
        <td>${U.esc(r.grade || "—")}</td>
        <td>${U.esc(U.wName(r.wilaya))}</td>
        <td class="ltr">${U.esc(r.email || "—")}</td>
        <td>${U.badge("بانتظار الاعتماد", "warn")}</td>
        <td><div class="row-actions">
          ${P.hasPerm("rep.register") ? `<button type="button" class="btn btn-sm btn-primary" onclick="AT_FLOWS.approveRepresentativeRequest('${U.esc(r.id)}')">اعتماد</button><button type="button" class="btn btn-sm btn-danger" onclick="AT_FLOWS.rejectRepresentativeRequest('${U.esc(r.id)}')">رفض بتعليل</button>` : U.badge("بانتظار الاعتماد", "gray")}
        </div></td>
      </tr>`);
      const canManageReps = P.hasPerm("rep.register") || P.hasPerm("entities.manage");
      const approvedRows = rowsFor("approved-reps",approvedReps,r => `<tr>
        <td><b>${U.esc(r.fullName)}</b></td>
        <td>${U.esc(r.grade || "—")}</td>
        <td>${U.esc(U.wName(r.wilaya))}</td>
        <td class="ltr">${U.esc(r.email || "—")}<br><bdi>${U.esc(r.phone||r.mobile||r.telephone||"")}</bdi></td>
        <td class="ltr">${hideRepCodes ? U.badge("مخفي", "gray") : `<code>${U.esc(r.accessCode || "—")}</code>`}</td>
        <td>${U.badge("معتمد للتطبيق", "ok")}</td>
        ${canManageReps ? `<td><div class="row-actions">
          <button type="button" class="btn btn-sm btn-blue" onclick="AT_FLOWS.regenRepresentative('${U.esc(r.id)}')">إعادة توليد الكود</button>
          <button type="button" class="btn btn-sm btn-danger" onclick="AT_FLOWS.deleteRepresentative('${U.esc(r.id)}')">حذف الممثل</button>
          <button type="button" class="btn btn-sm" onclick="AT_FLOWS.editRegisteredEmail('representative','${U.esc(r.id)}')">تعديل البريد والهاتف</button>
        </div></td>` : ""}
      </tr>`);
      const rejectedRows = rowsFor("rejected-reps",rejectedReps,r => `<tr>
        <td><b>${U.esc(r.fullName)}</b></td><td>${U.esc(r.grade || "—")}</td><td>${U.esc(U.wName(r.wilaya))}</td>
        <td class="ltr">${U.esc(r.email || "—")}</td><td>${U.badge("مرفوض", "danger")}</td><td>${U.esc(r.decisionNote || "—")}</td>
      </tr>`);

      return window.UI.head(
        "ممثلو المديرية",
        "",
        P.hasPerm("rep.register") ? `<button type="button" class="btn btn-primary" onclick="AT_FLOWS.registerRepresentative()"><i class="fas fa-user-plus"></i> تسجيل ممثل جديد</button>` : ""
      )
      + `<div class="panel"><h3>طلبات التسجيل بانتظار الاعتماد (${pendingReps.length})</h3>${window.UI.table(["الاسم واللقب", "الرتبة / الصفة", "الولاية", "البريد", "الحالة", "الإجراء"], pendingRows, "لا توجد طلبات تسجيل معلقة.")}</div>`
      + `<div class="panel"><h3>الممثلون المعتمدون (${approvedReps.length})</h3>${window.UI.table(["الاسم واللقب", "الرتبة", "الولاية", "البريد", "رمز تطبيق الممثل", "الحالة", ...(canManageReps ? ["إجراء"] : [])], approvedRows, "لا يوجد ممثلون معتمدون بعد.")}</div>`
      + `${rejectedReps.length ? `<div class="panel"><h3>الطلبات المرفوضة (${rejectedReps.length})</h3>${window.UI.table(["الاسم واللقب", "الرتبة / الصفة", "الولاية", "البريد", "الحالة", "التعليل"], rejectedRows)}</div>` : ""}`;
    },

    notifications() {
      const u = window.currentUser;
      const mine = window.state.notifications.filter(n => {
        const target = n.target || "ALL";
        if (target === "ALL" || window.App.isNat()) return true;
        if (target.startsWith("ROLE:")) {
          const [targetRole, scope] = target.slice(5).split(":W:");
          return targetRole === window.App.role() && (!scope || scope === String(u.wilaya));
        }
        if (target.startsWith("ASSOC:")) return target.slice(6) === u.assocId || target.slice(6) === u.entityId;
        if (target.startsWith("ENTITY:")) return target.slice(7) === u.entityId;
        if (target === "ASSOCIATIONS") return window.App.role() === "CLUB";
        if (target === "MEMBERS") return window.App.role() === "CLUB";
        return target === u.wilaya || target === `W:${u.wilaya}`;
      });
      if(window.AT_DELIVERY)return window.AT_DELIVERY.center(mine);
      const drawNotice=n => `<div class="alert alert-info" style="border-inline-start:4px solid #08734f;padding:16px;line-height:1.85;overflow-wrap:anywhere"><b style="display:block;color:#065f3b">${U.esc(U.maskSensitiveText(n.title))}</b> <span class="small muted">— ${U.esc(n.sentAt)} • ${U.esc(n.by || "")}</span><div style="white-space:pre-line">${U.esc(U.maskSensitiveText(n.body))}</div></div>`;
      return window.UI.head(
        "الإشعارات",
        "",
        P.hasPerm("notices.send") ? `<button type="button" class="btn btn-primary" onclick="AT_FLOWS.sendNotice()"><i class="fas fa-paper-plane"></i> إشعار جديد</button>` : ""
      ) + '<div class="panel">'+(G ? G.render(null,G.rows("notifications",mine,drawNotice,{size:50})) :
        mine.map(drawNotice).join("")||'<div class="empty">لا توجد إشعارات.</div>')+'</div>';
    },

    files() {
      const rows = buildFilesRows();
      return window.UI.head(
        "الملفات والبريد الإلكتروني",
        "",
        `${P.hasPerm("files.sync_inbox") && !M.isDriveOnly() ? `<button type="button" class="btn btn-blue" onclick="AT_MAIL.syncInbox()"><i class="fas fa-rotate"></i> مزامنة البريد الوارد</button>` : ""}
         ${P.hasPerm("files.upload") ? `<button type="button" class="btn btn-primary" onclick="AT_MAIL.uploadFile()"><i class="fas fa-upload"></i> رفع ملف</button>` : ""}`
      )
      + `         <div class="toolbar">
           <input class="form-input" id="fsq" aria-label="بحث في الملفات" placeholder="بحث في الملفات…" value="${U.esc(filesQ)}" oninput="AT_PAGES.setFilesQ(this.value)">
        <select class="form-input" aria-label="صندوق البريد" onchange="AT_PAGES.setFilesBox(this.value)">
          <option value="all" ${filesBox === "all" ? "selected" : ""}>كل الملفات المتاحة لي</option>
          <option value="inbox" ${filesBox === "inbox" ? "selected" : ""}>البريد الوارد</option>
          <option value="sent" ${filesBox === "sent" ? "selected" : ""}>البريد الصادر</option>
        </select>
           <select class="form-input" aria-label="تصفية حسب التصنيف" onchange="AT_PAGES.setFilesC(this.value)">
             <option value="">كل التصنيفات</option>
             ${[...new Set([...window.AT_CONST.FILE_CATS, ...window.AT_CONST.INSPECTION_ATTACHMENTS, "مستند تصحيحي"])].map(c => `<option value="${U.esc(c)}" ${c === filesC ? "selected" : ""}>${U.esc(c)}</option>`).join("")}
           </select>
         </div>
         <div class="panel" id="filesTableRegion">${window.UI.table(["الملف", "التصنيف", "من", "إلى", "التاريخ والحجم", "الحالة", "إجراءات"], rows, "لا توجد ملفات مطابقة.")}</div>`;
    }
  };

  return {
    PAGES:Object.fromEntries(Object.entries(PAGES).map(([key,render])=>[key,(...args)=>{
      if(!S.clubRestricted())return render(...args);
      return '<section class="panel"><h2>دخول الجمعية</h2><p>تغيّر رمز الجمعية أو تعذّر التحقق منه. أعد تسجيل الدخول بالرمز الحالي.</p></section>';
    }])),
    setAssembliesView,
    setCalendarMonth,
    selectOverviewCard,
    getOverviewDatasets,
    setAdminOverviewWilaya, setDirectorScope,
    toggleCalGroup,
    filterAssocs,
    filterArchive,
    setFilesQ,
    setFilesC,
    setFilesBox,
    resetViewState: () => {
      directorScope="local";
      selectedOverviewCard = null;
      adminOverviewWilaya = DEFAULT_ADMIN_OVERVIEW_WILAYA;
      assocQ = "";
      archiveQ = "";
      filesQ = "";
      filesC = "";
      filesBox = "all";
    }
  };
})();