/* ===================== مسارات العمل والعمليات الإدارية والرقابية ===================== */
window.AT_FLOWS = (() => {
  const U = window.AT_UTILS;
  const P = window.AT_PERMS;
  const S = window.AT_STATE;
  const M = window.AT_MAIL;
  let noticeSelection = new Set();

  const findA = id => window.state.associations.find(a => a.id === id);

  /* ------------ 1. إدارة الجمعيات ------------ */
  async function createAssoc() {
    if (!P.hasPerm("assoc.create")) return window.UI.toast("غير مخوّل لإنشاء جمعية.", "err");
    const isNat = window.App.isNat();
    const v = await window.UI.formModal({
      title: "تسجيل جمعية رياضية جديدة",
      ok: "تسجيل وتوليد الرمز",
      fields: [
        { id: "name", label: "اسم الجمعية", required: true },
        { id: "w", label: "الولاية", type: "select", options: U.getWilayasList().map(w => [w.slice(0, 2), w]), required: true, value: isNat ? "" : U.wCode(window.currentUser.wilaya) },
        { id: "level", label: "الصفة / المستوى", type: "select", options: [["بلدية", "بلدية"], ["ولائية", "ولائية"], ["رابطة", "رابطة"]] },
        { id: "acc", label: "رقم الاعتماد", required: true },
        { id: "email", label: "البريد الإلكتروني للجمعية", type: "email", required: true }
      ]
    });
    if (!v) return;

    const w = isNat ? U.wCode(v.w) : window.currentUser.wilaya;
    const n = window.state.associations.filter(a => a.wilaya === w).length + 1;
    const id = `club-${w}-${String(n).padStart(2, "0")}-${Math.random().toString(36).slice(2, 4)}`;
    const code = U.genCode(`CLB${w}`);

    window.state.associations.push({
      id, wilaya: w, name: v.name, level: v.level, accreditation: v.acc,
      accessCode: code, email: v.email, status: "نشطة", driveAttachments: []
    });
    window.state.accounts.push({
      username: id, code, role: "CLUB", wilaya: w, name: `جمعية ${v.name}`, assocId: id
    });

    S.logAudit("تسجيل جمعية", `${v.name} (${U.wName(w)})`, w);
    M.sendMail(
      `تأكيد تسجيل جمعيتكم وبيانات الدخول — ${v.name}`,
      {
        wilaya: w,
        greeting: `السيد(ة) رئيس(ة) ${v.name}، تحية طيبة وبعد،`,
        intro: "نرحب بكم في البوابة الرقمية AssociaTech-DZ. تم تسجيل جمعيتكم بنجاح وتوليد رمز الدخول السري الخاص بكم:",
        details: [
          ["الجمعية", v.name],
          ["الصفة / المستوى", v.level],
          ["رقم الاعتماد", v.acc],
          ["رمز الدخول السري لتطبيق الجمعيات", code]
        ],
        footerNote: "يُرجى الحفاظ على سرية رمز الدخول وعدم مشاركته خارج المكتب التنفيذي."
      },
      { email: v.email, wilaya: w, routeKind: "association" },
      "ENTITY_REGISTERED"
    );
    await S.saveState({ clubId: id, wilaya: w, governance: true, audit: true });
    window.App.render();
    window.UI.openModal(
      "تم تسجيل الجمعية بنجاح",
      `<div class="alert alert-ok">المعرّف: <b class="ltr">${U.esc(id)}</b><br>تم إخفاء رمز الدخول وإرساله إلى البريد المسجل.</div>
       <p class="small muted">أُرسلت بيانات الدخول إلى <b class="ltr">${U.esc(M.effectiveMail({ email: v.email }))}</b>.</p>`
    );
  }

  async function setAssocStatus(id) {
    if (!P.hasPerm("assoc.status")) return window.UI.toast("غير مخوّل لتعديل حالة الجمعية.", "err");
    const a = findA(id);
    if (!a) return;
    const enforce = P.getSettings().enforceReasonRequired !== false;
    const v = await window.UI.formModal({
      title: `تغيير الحالة الإدارية — ${a.name}`,
      ok: "تطبيق",
      fields: [
        { id: "s", label: "الحالة الجديدة", type: "select", options: [["نشطة", "نشطة"], ["متوقفة", "متوقفة"], ["معاقبة", "معاقبة"]], value: a.status },
        { id: "r", label: "التعليل الكتابي (إجباري)", type: "textarea", required: enforce }
      ]
    });
    if (!v) return;
    a.status = v.s;
    S.logAudit("تغيير حالة جمعية", `${a.name} ← ${v.s}`, a.wilaya, v.r);
    S.notify("تغيير حالة الجمعية", `${a.name}: ${v.s} — ${v.r}`, a.id);
    await S.saveState({ clubId: id, audit: true });
    window.App.render();
    window.UI.toast("تم تحديث الحالة الإدارية وحفظ التعليل.", "ok");
  }

  async function regenCode(id) {
    if (!P.hasPerm("assoc.regen")) return window.UI.toast("غير مخوّل لتجديد الرمز.", "err");
    const a = findA(id);
    if (!a) return;
    const code = U.genCode(`CLB${a.wilaya}`);
    a.accessCode = code;
    const acc = window.state.accounts.find(x => x.assocId === id);
    if (acc) acc.code = code;
    S.logAudit("تجديد رمز جمعية", a.name, a.wilaya);
    M.sendMail(
      `تجديد رمز الدخول السري — ${a.name}`,
      {
        wilaya: a.wilaya,
        greeting: `السيد(ة) رئيس(ة) ${a.name}، تحية طيبة وبعد،`,
        intro: "تم تجديد رمز الدخول السري الخاص بجمعيتكم في منصة AssociaTech-DZ وإلغاء الرمز السابق:",
        details: [
          ["الجمعية", a.name],
          ["رقم الاعتماد", a.accreditation],
          ["رمز الدخول الجديد", code]
        ]
      },
      { email: a.email, wilaya: a.wilaya, routeKind: "association" },
      "CODE_REGEN"
    );
    await S.saveState({ clubId: id, wilaya: a.wilaya, governance: true, audit: true });
    window.App.render();
    window.UI.openModal("تم تجديد رمز الدخول", `<div class="alert alert-ok">تم توليد رمز جديد وإرساله إلى البريد المسجل للجمعية.</div>`);
  }

  async function deleteAssoc(id) {
    if (!P.hasPerm("assoc.delete")) return window.UI.toast("غير مخوّل لحذف جمعية.", "err");
    const a = findA(id);
    if (!a) return;
    const r = await window.UI.askReason(`حذف الجمعية نهائياً: ${a.name}`, "يمنع حذف جمعية دون تعليل كتابي يُحفظ في السجل الرقمي.");
    if (r === null) return;
    ["associations", "dossiers", "candidates", "appeals", "results"].forEach(k => {
      window.state[k] = window.state[k].filter(x => (x.assocId || x.id) !== id);
    });
    window.state.accounts = window.state.accounts.filter(x => x.assocId !== id);
    S.logAudit("حذف جمعية", a.name, a.wilaya, r);
    await S.saveState({ deletedClubId: id, wilaya: a.wilaya, governance: true, audit: true });
    window.App.render();
    window.UI.toast("تم حذف الجمعية وتسجيل التعليل في سجل التدقيق.", "ok");
  }

  function viewAssoc(id) {
    const a = findA(id);
    if (!a) return;
    const ds = window.state.dossiers.filter(x => x.assocId === id);
    const fs = M.visibleFiles().filter(f => f.assocId === id);
    const [sl, sc] = U.assocStatus(a.status);
    const lastD = ds.slice(-1)[0];
    const membersEditable = lastD && !["HELD", "ARCHIVED", "ACCREDITED", "CANCELED"].includes(lastD.status);
    const q = S.calculateQuorum(lastD);
    const members = lastD?.members || [];
    const memberRows = members.map((m, index) => {
      const category = window.AT_CONST.MEMBER_CATEGORIES[m.category] || window.AT_CONST.MEMBER_CATEGORIES.GENERAL;
      const paid = m.category === "NON_VOTING"
        ? U.badge("مستثنى من التصويت", "gray")
        : P.hasPerm("members.paid") && membersEditable
          ? `<button type="button" class="paid-toggle-btn ${m.paid ? "is-paid" : "is-unpaid"}" onclick="AT_FLOWS.togglePaid('${U.esc(lastD.id)}',${index})">${m.paid ? "مسدد" : "غير مسدد"}</button>`
          : U.badge(m.paid ? "مسدد" : "غير مسدد", m.paid ? "ok" : "danger");
      return `<tr>
        <td>${P.hasPerm("members.remove") && membersEditable ? `<button type="button" class="btn btn-sm btn-danger" onclick="AT_FLOWS.removeMember('${U.esc(lastD.id)}',${index})">شطب مسبب</button>` : "—"}</td>
        <td><b>${U.esc(m.name)}</b></td>
        <td class="ltr">${U.esc(U.maskNin(m.nin))}</td>
        <td>${U.esc(m.position)} ${U.badge(category.label.split("(")[0].trim(), category.badgeClass)}</td>
        <td>${paid}${m.paymentReceipt?.id ? `<div class="small" style="margin-top:4px"><button type="button" class="btn btn-sm" onclick="AT_MAIL.openFile('${U.esc(m.paymentReceipt.id)}')">عرض وصل التسديد</button></div>` : ""}</td>
      </tr>`;
    });
    const memberActions = `${P.hasPerm("members.import") ? `<button type="button" class="btn btn-blue" onclick="AT_FLOWS.importMembers('${U.esc(id)}')"><i class="fas fa-file-import"></i> استيراد قائمة</button>` : ""}
      ${P.hasPerm("members.add") ? `<button type="button" class="btn btn-primary" onclick="AT_FLOWS.addMember('${U.esc(id)}')"><i class="fas fa-user-plus"></i> إضافة عضو</button>` : ""}`;
    const paidPct = q.votingCount ? Math.round((q.paidVotingCount / q.votingCount) * 100) : 0;
    window.UI.openModal(
      a.name,
      `<dl class="kv">
        <dt>الولاية</dt><dd>${U.esc(U.wName(a.wilaya))}</dd>
        <dt>الصفة</dt><dd>${U.esc(a.level)}</dd>
        <dt>الاعتماد</dt><dd class="ltr">${U.esc(a.accreditation)}</dd>
        <dt>الحالة</dt><dd>${U.badge(sl, sc)}</dd>
        ${a.electionRequired ? `<dt>وضع المكتب المسير</dt><dd>${U.badge("استقالة واجبة — جمعية انتخابية مطلوبة", "danger")}</dd>` : a.executiveBoardStatus === "RENEWED" ? `<dt>وضع المكتب المسير</dt><dd>${U.badge("مكتب جديد معتمد", "ok")}</dd>` : ""}
        <dt>البريد</dt><dd class="ltr">${U.esc(a.email)}</dd>
      </dl>
      <div class="quorum-box" style="margin-top:12px">
        <b>ملخص النصاب (${q.ratioLabel}):</b> مصوّتون مسددون: <b>${q.paidVotingCount}</b> / ${q.votingCount} — النصاب المطلوب: <b>${q.quorumRequired}</b> (حاضرون دون تصويت مستثنون: ${q.nonVotingCount})
        <div class="quorum-bar"><div class="quorum-fill" style="width:${paidPct}%"></div></div>
      </div>
      <div class="panel" style="margin-top:12px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap"><h3>الأعضاء وحساب النصاب (${members.length})</h3><div class="toolbar no-print">${memberActions}</div></div>
        ${window.UI.table(["العمليات", "العضو", "رقم التعريف (NIN)", "الصفة والفئة", "الاشتراك والتصويت"], memberRows, "لا توجد قائمة أعضاء مرتبطة بهذه الجمعية بعد.")}
      </div>
      <h3 style="margin:14px 0 6px">الجمعيات العامة</h3>
      ${window.UI.table(["النوع", "الحالة", "الموعد"], ds.map(x => { const [l, c] = U.gaStatus(x.status); return `<tr><td>${U.gaType(x.type)}</td><td>${U.badge(l, c)}</td><td>${U.esc(x.submittedAt)}</td></tr>`; }), "لا توجد جمعيات عامة.")}
      <h3 style="margin:14px 0 6px">الملفات المرتبطة</h3>
      ${window.UI.table(["الملف", "التصنيف", ""], fs.map(f => `<tr><td>${U.esc(f.name)}</td><td>${U.esc(f.category)}</td><td><button class="btn btn-sm" onclick="AT_MAIL.openFile('${f.id}')">معاينة</button></td></tr>`), "لا توجد ملفات.")}`,
      true
    );
  }

  function viewAssocAdminFile(assocId, archiveId) {
    if (!P.hasPerm("archive.admin_file.view")) {
      return window.UI.toast("غير مخوّل للاطلاع على الملف الإداري للجمعيات.", "err");
    }
    const a = findA(assocId);
    const arc = archiveId ? (window.state.archive || []).find(x => x.id === archiveId) : null;
    const assocName = a?.name || arc?.assocName || "جمعية رياضية";
    const wilaya = a?.wilaya || arc?.wilaya || "00";
    const [sl, sc] = U.assocStatus(a?.status || "نشطة");
    const assocArchives = (window.state.archive || []).filter(x => x.assocId === assocId);
    const assocDossiers = window.state.dossiers.filter(x => x.assocId === assocId);
    const portalFiles = M.visibleFiles().filter(f => f.assocId === assocId);
    const dossierAtts = assocDossiers.flatMap(d => (d.attachments || []).map(att => ({ ...att, dossierDate: d.submittedAt, dossierType: d.type })));
    const extraFiles = assocArchives.flatMap(x => x.extraFiles || []);

    const portalRows = portalFiles.map(f => `<tr>
      <td><b>${U.esc(f.name)}</b><div class="small muted">${U.esc(f.subject || "")}</div></td>
      <td>${U.esc(f.category || "—")}</td>
      <td class="small">${U.esc(f.createdAt || "—")} (${U.fmtSize(f.size || 0)})</td>
      <td><div class="row-actions">
        <button type="button" class="btn btn-sm" onclick="AT_MAIL.openFile('${U.esc(f.id)}')">معاينة</button>
        <button type="button" class="btn btn-sm btn-blue" onclick="AT_MAIL.downloadFile('${U.esc(f.id)}')">تحميل</button>
      </div></td>
    </tr>`);

    const attRows = [
      ...dossierAtts.map(att => `<tr>
        <td><b>${U.esc(att.name)}</b></td>
        <td>${U.esc(att.category || "وثيقة إدارية")}</td>
        <td class="small">${U.esc(att.date || att.dossierDate || "—")} (${U.fmtSize(att.size || 0)})</td>
        <td>${att.id && window.state.files.some(f => f.id === att.id) ? `<button type="button" class="btn btn-sm" onclick="AT_MAIL.openFile('${U.esc(att.id)}')">معاينة</button>` : U.badge("مرفق ملف", "info")}</td>
      </tr>`),
      ...extraFiles.map(ef => `<tr>
        <td><b>${U.esc(ef.name)}</b></td>
        <td>مرفق تدقيق المفتشية</td>
        <td class="small">${U.fmtSize(ef.size || 0)}</td>
        <td>${ef.id ? `<button type="button" class="btn btn-sm" onclick="AT_MAIL.openFile('${U.esc(ef.id)}')">معاينة</button>` : "—"}</td>
      </tr>`)
    ];

    const arcRows = assocArchives.map(x => `<tr>
      <td>${x.documentKind === "NO_QUORUM" ? "محضر عدم اكتمال النصاب" : U.esc(U.gaType(x.type))}</td>
      <td class="ltr"><b>${U.esc(x.inspectionVisa || "—")}</b></td>
      <td>${U.esc(x.heldAt || "—")}</td>
      <td>${U.esc(x.accreditedAt || "—")}</td>
      <td><button type="button" class="btn btn-sm" onclick="AT_FLOWS.viewPV('${U.esc(x.id)}')">عرض المحضر</button></td>
    </tr>`);

    window.UI.openModal(
      `الملف الإداري للجمعية — ${assocName}`,
      `<dl class="kv">
        <dt>الجمعية</dt><dd><b>${U.esc(assocName)}</b></dd>
        <dt>الولاية</dt><dd>${U.esc(U.wName(wilaya))}</dd>
        <dt>الصفة / المستوى</dt><dd>${U.esc(a?.level || "—")}</dd>
        <dt>رقم الاعتماد</dt><dd class="ltr">${U.esc(a?.accreditation || "—")}</dd>
        <dt>الحالة الإدارية</dt><dd>${U.badge(sl, sc)}</dd>
        <dt>البريد الإلكتروني</dt><dd class="ltr">${U.esc(a?.email || "—")}</dd>
        ${arc?.presidentName ? `<dt>الرئيس المسجّل</dt><dd>${U.esc(arc.presidentName)} (<span class="ltr">${U.esc(U.maskNin(arc.presidentNin))}</span>)</dd>` : ""}
      </dl>
      <div class="panel" style="margin-top:12px">
        <h3><i class="fas fa-folder-open"></i> الوثائق والملفات الإدارية (${portalRows.length})</h3>
        ${window.UI.table(["الملف", "التصنيف", "التاريخ والحجم", "إجراء"], portalRows, "لا توجد ملفات مرفوعة في البوابة لهذه الجمعية.")}
      </div>
      <div class="panel">
        <h3><i class="fas fa-paperclip"></i> مرفقات الملفات والتدقيق (${attRows.length})</h3>
        ${window.UI.table(["الوثيقة", "التصنيف", "التاريخ والحجم", "معاينة"], attRows, "لا توجد مرفقات إضافية.")}
      </div>
      <div class="panel">
        <h3><i class="fas fa-box-archive"></i> سجل الأرشيف والتأشيرات (${arcRows.length})</h3>
        ${window.UI.table(["النوع", "تأشيرة المفتشية", "تاريخ الانعقاد", "تاريخ الاعتماد", "المحضر"], arcRows, "لا توجد سجلات مؤرشفة.")}
      </div>`,
      true
    );
  }

  /* ------------ 2. الأعضاء واستيراد القوائم والنصاب ------------ */
  function ensureActiveDossier(aid) {
    const a = findA(aid);
    if (!a) return null;
    let d = window.state.dossiers.filter(x => x.assocId === aid && !["HELD", "ARCHIVED", "ACCREDITED", "CANCELED"].includes(x.status)).slice(-1)[0];
    if (!d) {
      d = {
        id: `DOS-${aid}-${Date.now().toString(36)}`,
        wilaya: a.wilaya, assocId: a.id, assocName: a.name,
        type: "AGO", status: "PENDING", initialInviteSent: false,
        submittedAt: U.today(), time: "09:30", place: `مقر ${a.name}`,
        agenda: [...window.AT_CONST.MANDATORY_AGENDA_DEFAULTS.AGO],
        members: []
      };
      window.state.dossiers.push(d);
    }
    return d;
  }

  async function addMember(aid) {
    if (!P.hasPerm("members.add")) return window.UI.toast("غير مخوّل لإضافة الأعضاء.", "err");
    const d = ensureActiveDossier(aid);
    if (!d) return;
    const enforce = P.getSettings().enforceReasonRequired !== false;
    const v = await window.UI.formModal({
      title: `إضافة عضو — ${d.assocName}`,
      desc: "الحاضرون دون تصويت (مدرب، طبيب، ممثل الأنصار) يُستثنون تلقائياً من حساب النصاب القانوني.",
      fields: [
        { id: "n", label: "الاسم الكامل", required: true },
        { id: "nin", label: "رقم التعريف الوطني (NIN)", required: true },
        { id: "cat", label: "الفئة", type: "select", options: [
          ["GENERAL", "عضو جمعية عامة (مصوّت)"],
          ["EXECUTIVE", "عضو مكتب تنفيذي (مصوّت)"],
          ["NON_VOTING", "حاضر دون تصويت (مدرب / طبيب / ممثل الأنصار)"]
        ] },
        { id: "p", label: "الصفة / المنصب الدقيق", value: "عضو جمعية عامة", required: true },
        { id: "paid", label: "الاشتراك", type: "checkbox", checkLabel: "مسدد للاشتراك السنوي", value: false },
        { id: "r", label: "التعليل الكتابي للإضافة (إجباري)", type: "textarea", required: enforce }
      ]
    });
    if (!v) return;
    d.members.push({ name: v.n, nin: v.nin, category: v.cat, position: v.p, paid: v.paid });
    S.logAudit("إضافة عضو", `${v.n} (${v.cat}) — ${d.assocName}`, d.wilaya, v.r);
    await S.saveState({ clubId: aid, dossierId: d.id, audit: true });
    window.App.render();
    viewAssoc(aid);
    window.UI.toast("تمت إضافة العضو وتحديث النصاب القانوني.", "ok");
  }

  async function removeMember(did, idx) {
    if (!P.hasPerm("members.remove")) return window.UI.toast("غير مخوّل لشطب الأعضاء.", "err");
    const d = window.state.dossiers.find(x => x.id === did);
    if (!d || !d.members[idx]) return;
    const m = d.members[idx];
    const reason = await window.UI.askReason(`شطب العضو: ${m.name}`, "يمنع شطب أي عضو دون تعليل كتابي يُسجل في سجل العمليات الحساسة.");
    if (reason === null) return;
    d.members.splice(idx, 1);
    S.logAudit("شطب عضو", `${m.name} (${U.maskNin(m.nin)}) — ${d.assocName}`, d.wilaya, reason);
    await S.saveState({ clubId: d.assocId, dossierId: d.id, audit: true });
    window.App.render();
    viewAssoc(d.assocId);
    window.UI.toast("تم شطب العضو وتسجيل التعليل.", "ok");
  }

  async function togglePaid(did, i) {
    if (window.App.role() !== "DJS-BUREAU" || !P.hasPerm("members.paid")) return window.UI.toast("تعديل حالة التسديد من اختصاص مكتب الجمعيات فقط.", "err");
    const d = window.state.dossiers.find(x => x.id === did);
    if (!d || !d.members[i]) return;
    const m = d.members[i];
    const nextPaid = !m.paid;
    const fields = [{ id: "reason", label: `تعليل تغيير حالة التسديد إلى «${nextPaid ? "مسدد" : "غير مسدد"}»`, type: "textarea", required: true }];
    if (nextPaid) fields.push({ id: "receipt", label: "وصل التسديد (إجباري عند اعتماد التسديد)", type: "file", accept: ".pdf,.png,.jpg,.jpeg", required: true });
    const v = await window.UI.formModal({ title: `تحديث تسديد العضو — ${m.name}`, desc: nextPaid ? "أرفق وصل التسديد حتى تُعتمد الحالة كمسدد." : "سيُحفظ التعليل في سجل التدقيق." , ok: "حفظ الحالة", fields });
    if (!v) return;
    let receipt = m.paymentReceipt || null;
    if (nextPaid) {
      const up = await M.uploadCore(v.receipt, {
        subject: `وصل تسديد اشتراك — ${m.name} — ${d.assocName}`,
        category: "وصل تسديد اشتراك",
        toKey: "central",
        assocId: d.assocId,
        dossierId: d.id
      });
      if (up === false) return;
      receipt = up ? { id: up.id, name: up.name, driveId: up.driveId || "" } : null;
      if (!receipt) return window.UI.toast("تعذر إرفاق وصل التسديد، لم تتغير الحالة.", "err");
    }
    m.paid = nextPaid;
    m.paymentReceipt = nextPaid ? receipt : null;
    S.logAudit("تحديث حالة تسديد عضو", `${m.name}: ${m.paid ? "مسدد" : "غير مسدد"} — ${d.assocName}`, d.wilaya, v.reason);
    await S.saveState({ clubId: d.assocId, dossierId: d.id, audit: true });
    window.App.render();
    viewAssoc(d.assocId);
  }

  async function importMembers(aid) {
    if (!P.hasPerm("members.import")) return window.UI.toast("غير مخوّل لاستيراد القوائم.", "err");
    const d = ensureActiveDossier(aid);
    if (!d) return;
    const v = await window.UI.formModal({
      title: `استيراد قائمة أعضاء — ${d.assocName}`,
      desc: "ارفع ملف CSV أو JSON، أو الصق الأسطر بالصيغة: الاسم,NIN,الفئة(EXECUTIVE/GENERAL/NON_VOTING),الصفة,مسدد(1/0)",
      ok: "استيراد وتحديث النصاب",
      fields: [
        { id: "file", label: "ملف CSV أو JSON (اختياري)", type: "file", accept: ".csv,.txt,.json" },
        { id: "text", label: "أو لصق القائمة مباشرة", type: "textarea", placeholder: "أحمد بن صالح,19850401000123456,EXECUTIVE,رئيس الجمعية,1\nكريم مدرب,19800401000555555,NON_VOTING,مدرب,1" },
        { id: "replace", label: "وضع الاستيراد", type: "checkbox", checkLabel: "استبدال القائمة الحالية بدلاً من الإضافة عليها", value: false },
        { id: "r", label: "التعليل / مرجع الإيداع (إجباري)", type: "textarea", required: P.getSettings().enforceReasonRequired !== false }
      ]
    });
    if (!v) return;

    let rawText = v.text || "";
    if (v.file) {
      rawText = await v.file.text();
    }
    if (!rawText.trim()) return window.UI.toast("يرجى إرفاق ملف أو إدخال بيانات الأعضاء.", "err");

    let parsed = [];
    try {
      if (rawText.trim().startsWith("[")) {
        const arr = JSON.parse(rawText);
        parsed = arr.map(x => ({
          name: String(x.name || "").trim(),
          nin: String(x.nin || "").trim(),
          category: ["EXECUTIVE", "GENERAL", "NON_VOTING"].includes(x.category) ? x.category : "GENERAL",
          position: String(x.position || "عضو جمعية عامة").trim(),
          paid: Boolean(x.paid)
        }));
      } else {
        rawText.split(/\r?\n/).map(l => l.trim()).filter(Boolean).forEach((line, idx) => {
          if (idx === 0 && /nin|الاسم|name/i.test(line)) return;
          const cols = line.split(/[;,|\t]/).map(c => c.trim());
          if (!cols[0]) return;
          const catRaw = (cols[2] || "GENERAL").toUpperCase();
          const category = ["EXECUTIVE", "GENERAL", "NON_VOTING"].includes(catRaw) ? catRaw : "GENERAL";
          const paidRaw = String(cols[4] || "").toLowerCase();
          parsed.push({
            name: cols[0],
            nin: cols[1] || "—",
            category,
            position: cols[3] || (category === "NON_VOTING" ? "حاضر دون تصويت" : "عضو جمعية عامة"),
            paid: ["1", "true", "yes", "نعم", "مسدد"].includes(paidRaw)
          });
        });
      }
    } catch {
      return window.UI.toast("تعذر قراءة تنسيق الملف. تأكد من سلامة CSV أو JSON.", "err");
    }

    parsed = parsed.filter(m => m.name);
    if (!parsed.length) return window.UI.toast("لم يتم العثور على أي عضو صالح للاستيراد.", "err");

    if (v.replace) d.members = parsed;
    else d.members.push(...parsed);

    S.logAudit("استيراد قائمة أعضاء", `${d.assocName}: ${parsed.length} عضو`, d.wilaya, v.r);
    await S.saveState({ clubId: aid, dossierId: d.id, audit: true });
    window.App.render();
    viewAssoc(aid);
    window.UI.toast(`تم استيراد ${parsed.length} عضو بنجاح.`, "ok");
  }

  /* ------------ 3. بوابة الجمعيات العامة والتقويم ------------ */
  function renderDossierAttachmentsHtml(assocId, dossier) {
    const dAtts = Array.isArray(dossier?.attachments) ? dossier.attachments : [];
    const portalFiles = (window.state.files || []).filter(f =>
      (dossier?.id && f.dossierId === dossier.id) || f.assocId === assocId
    );
    if (!dAtts.length && !portalFiles.length) {
      return `<div class="small muted">لا توجد وثائق مرفقة بعد.</div>`;
    }
    const items = [
      ...dAtts.map(att => `<li><b>${U.esc(U.maskSensitiveText(att.name))}</b> <span class="badge b-info">${U.esc(att.category || "مرفق التطبيق")}</span> <span class="small muted">(${U.fmtSize(att.size || 0)})</span></li>`),
      ...portalFiles.map(f => `<li><b>${U.esc(U.maskSensitiveText(f.name))}</b> <span class="badge b-ok">${U.esc(f.category)}</span> <button type="button" class="btn btn-sm" onclick="AT_MAIL.openFile('${f.id}')">معاينة</button></li>`)
    ];
    return `<ul style="padding-right:18px;margin:6px 0">${items.join("")}</ul>`;
  }

  async function addDossierFiles(id) {
    if (!P.hasPerm("ga.request")) return window.UI.toast("غير مخوّل لإضافة ملفات إلى الطلب.", "err");
    const d = window.state.dossiers.find(x => x.id === id);
    if (!d) return;
    const v = await window.UI.formModal({ title: `إضافة ملف — ${d.assocName}`, desc: "يُضاف الملف إلى مرفقات طلب الجمعية العامة.", ok: "رفع الملف", fields: [{ id: "file", label: "اختر ملفاً", type: "file", required: true }] });
    if (!v?.file) return;
    const up = await M.uploadCore(v.file, { subject: `مرفق طلب جمعية عامة — ${d.assocName}`, category: "وثيقة إدارية", toKey: "central", assocId: d.assocId, dossierId: d.id });
    if (up === false) return;
    if (up) {
      d.attachments ||= [];
      d.attachments.push({ id: up.id, name: up.name, source: "PORTAL", category: "وثيقة إدارية", size: up.size, date: U.today() });
    }
    await S.saveState({ clubId: d.assocId, dossierId: d.id, files: true });
    window.App.render();
    viewDossier(id);
  }

  async function requestGA() {
    if (!P.hasPerm("ga.request")) return window.UI.toast("غير مخوّل لإيداع طلب جمعية عامة.", "err");
    const opts = window.App.assocOptions();
    if (!opts.length) return window.UI.toast("لا توجد جمعيات متاحة في نطاقك.", "err");
    const v = await window.UI.formModal({
      title: "إيداع طلب عقد جمعية عامة",
      desc: "في التشغيل الفعلي تصل الطلبات مع وثائقها تلقائياً من تطبيق الجمعية. يجب إرفاق ملف الوثائق مع الطلب.",
      ok: "إيداع الطلب",
      fields: [
        { id: "a", label: "الجمعية", type: "select", options: opts, required: true },
        { id: "t", label: "النوع", type: "select", options: [["AGO", "عادية (AGO)"], ["AGEx", "استثنائية (AGEx)"], ["AGE", "انتخابية (AGE)"]] },
        { id: "d", label: "التاريخ المقترح", type: "date", value: U.today(), required: true },
        { id: "tm", label: "الساعة", type: "time", value: "09:30", required: true },
        { id: "p", label: "المكان", required: true },
        { id: "f", label: "وثيقة الطلب والملف المرفق (إجباري، <= 700 KB)", type: "file", required: true },
        { id: "ag", label: "نقاط إضافية لجدول الأعمال (اختياري)", type: "textarea" }
      ]
    });
    if (!v) return;
    const a = findA(v.a);
    const last = window.state.dossiers.filter(x => x.assocId === a.id).slice(-1)[0];
    const id = `DOS-${a.id}-${Date.now().toString(36)}`;
    const agenda = [...(window.AT_CONST.MANDATORY_AGENDA_DEFAULTS[v.t] || [])];
    if (v.ag) agenda.push(...v.ag.split("\n").map(x => x.trim()).filter(Boolean));

    const up = await M.uploadCore(v.f, {
      subject: `طلب جمعية عامة (${U.gaType(v.t)}) — ${a.name}`,
      category: "طلب جمعية عامة",
      toKey: "central",
      assocId: a.id,
      dossierId: id
    });
    if (up === false) return;

    const attachments = up ? [{ id: up.id, name: up.name, source: "PORTAL", category: up.category, size: up.size, date: U.today() }] : [];

    window.state.dossiers.push({
      id, wilaya: a.wilaya, assocId: a.id, assocName: a.name,
      type: v.t, status: "PENDING", initialInviteSent: false,
      submittedAt: v.d, time: v.tm, place: v.p, agenda,
      attachments, source: "PORTAL",
      members: last ? JSON.parse(JSON.stringify(last.members)) : []
    });

    const q = S.calculateQuorum(last?.members || []);
    S.notify("طلب جمعية عامة جديد", `${a.name} — ${U.gaType(v.t)} بتاريخ ${v.d} (النصاب المطلوب: ${q.quorumRequired})`, a.wilaya);
    S.logAudit("طلب جمعية عامة", `${a.name}: ${U.gaType(v.t)}`, a.wilaya);
    M.sendMail(
      `استلام طلب جمعية عامة (${U.gaType(v.t)}) — ${a.name}`,
      {
        wilaya: a.wilaya,
        intro: `تم تسجيل وإيداع طلب عقد الجمعية العامة (${U.gaType(v.t)}) الخاص بـ ${a.name} للدراسة والبرمجة:`,
        details: [
          ["الجمعية", a.name],
          ["نوع الجمعية", U.gaType(v.t)],
          ["التاريخ المقترح", U.formatArabicDate(v.d)],
          ["الساعة", v.tm],
          ["المكان", v.p],
          ["النصاب القانوني المطلوب", `${q.quorumRequired} عضو مصوّت مسدد`]
        ],
        footerNote: "سيتم إشعاركم فور اعتماد الموعد وتعيين ممثل المديرية."
      },
      { ...a, routeKind: "association" },
      "GA_REQUEST"
    );
    await S.saveState({ clubId: a.id, dossierId: id, files: Boolean(up), audit: true });
    window.App.render();
    window.UI.toast("تم إيداع طلب الجمعية العامة مع الوثائق المرفقة.", "ok");
  }

  async function approveGA(id) {
    if (!P.hasPerm("ga.approve")) return window.UI.toast("غير مخوّل لقبول طلبات الجمعيات العامة.", "err");
    const d = window.state.dossiers.find(x => x.id === id);
    if (!d) return;
    if (S.hasPendingAgeAppeal(d.assocId, d.id)) {
      return window.UI.toast(`الجمعية الانتخابية (AGE) مقفلة تقنياً لوجود طعن قيد الانتظار لدى ${U.roleLabel("DJS-DIRECTOR", d.wilaya)}.`, "err");
    }
    const reps = window.state.representatives.filter(r => r.status === "APPROVED" && (window.App.isNat() || r.wilaya === d.wilaya));
    const attsBox = `<div class="alert alert-info"><b>الوثائق المرفقة مع الطلب (${d.source === "APP" ? "واردة من تطبيق الجمعية" : "مرفوعة عبر البوابة"}):</b>${renderDossierAttachmentsHtml(d.assocId, d)}</div>`;
    const v = await window.UI.formModal({
      title: `اعتماد وقبول طلب الجمعية العامة — ${d.assocName}`,
      desc: d.type === "AGE" ? "جمعية انتخابية: راجع الوثائق المرفقة واضبط تاريخ الانتخاب ونقاط جدول الأعمال." : "راجع الوثائق المرفقة من التطبيق، ثم اعتمد الطلب وعيّن ممثل المديرية.",
      alertHtml: attsBox,
      ok: "اعتماد وتعيين الممثل",
      fields: [
        { id: "d", label: d.type === "AGE" ? "تاريخ الجمعية الانتخابية" : "تاريخ الانعقاد", type: "date", value: d.submittedAt, required: true },
        { id: "tm", label: "الساعة", type: "time", value: d.time || "09:30", required: true },
        { id: "p", label: "المكان", value: d.place, required: true },
        { id: "rep", label: "ممثل المديرية المعتمد", type: "select", options: [["", "— اختيار لاحقاً —"], ...reps.map(r => [r.id, `${r.fullName} (${r.grade || ""})`])] },
        { id: "mandAg", label: "نقطة إلزامية إضافية في جدول الأعمال (اختياري)", placeholder: "مثال: تسوية الوضعية المالية العالقة" }
      ]
    });
    if (!v) return;
    const rep = reps.find(r => r.id === v.rep);
    if (v.mandAg && !d.agenda.includes(v.mandAg)) d.agenda.push(`[إلزامي] ${v.mandAg}`);
    Object.assign(d, { status: "APPROVED", submittedAt: v.d, time: v.tm, place: v.p, repId: rep?.id || "", repName: rep?.fullName || "" });

    S.notify("قبول وبرمجة جمعية عامة", `${d.assocName}: ${v.d} ${v.tm} — ${v.p}`, d.assocId);
    if (rep) {
      const qAssign = S.calculateQuorum(d);
      const assocAssign = findA(d.assocId);
      M.sendMail(
        `تكليف رسمي بحضور جمعية عامة (${U.gaType(d.type)}) — ${d.assocName}`,
        {
          wilaya: d.wilaya,
          officeLabel: "مكتب الجمعيات الرياضية",
          greeting: `السيد(ة): ${rep.fullName}${rep.grade ? ` (${rep.grade})` : ""}، تحية طيبة وبعد،`,
          intro: `يشرفني أن أعلمكم أنه تم تكليفكم رسمياً بتمثيل مديرية الشباب والرياضة ومتابعة أشغال الجمعية العامة (${U.gaType(d.type)}) الخاصة بـ ${d.assocName}، وفق المعطيات التالية:`,
          details: [
            ["الجمعية / النادي", d.assocName],
            ["رقم الاعتماد", assocAssign?.accreditation || "—"],
            ["التاريخ", U.formatArabicDate(v.d)],
            ["الساعة", v.tm],
            ["المكان", v.p],
            ["المصوتون المسددون", `${qAssign.paidVotingCount} عضو`],
            ["النصاب القانوني المطلوب", `${qAssign.quorumRequired} عضو (${qAssign.ratioLabel})`]
          ],
          listTitle: "جدول الأعمال المعتمد",
          listItems: d.agenda || [],
          footerNote: "نرجو منكم التأكد من اكتمال النصاب القانوني عند افتتاح الجلسة وتدوين المحضر وبطاقة الحضور عبر تطبيق ممثل المديرية فور انتهاء الأشغال."
        },
        rep,
        "REP_ASSIGN"
      );
    }
    S.logAudit("قبول جمعية عامة", `${d.assocName} (${v.d})`, d.wilaya);
    await S.saveState({ clubId: d.assocId, dossierId: d.id, audit: true });
    window.App.render();
    window.UI.toast("تمت البرمجة وتفويض الممثل وإخطار الجمعية.", "ok");
    await sendInvites(id);
  }

  async function rescheduleGA(id) {
    if (!P.hasPerm("ga.reschedule")) return window.UI.toast("غير مخوّل لتعديل الموعد.", "err");
    const d = window.state.dossiers.find(x => x.id === id);
    if (!d) return;
    const v = await window.UI.formModal({
      title: `تعديل موعد الجمعية العامة — ${d.assocName}`,
      ok: "حفظ الموعد الجديد",
      fields: [
        { id: "d", label: "التاريخ الجديد", type: "date", value: d.secondConvocationDate || d.submittedAt, required: true },
        { id: "tm", label: "الساعة", type: "time", value: d.time || "09:30", required: true },
        { id: "p", label: "المكان", value: d.place, required: true },
        { id: "r", label: "التعليل الكتابي لتعديل الموعد (إجباري)", type: "textarea", required: P.getSettings().enforceReasonRequired !== false }
      ]
    });
    if (!v) return;
    const oldDate = d.submittedAt;
    if (d.status === "POSTPONED" && d.outcome === "NO_QUORUM" && Number(d.convocationRound || 1) === 1) {
      const [year, month, day] = String(oldDate).split("-").map(Number);
      const expected = new Date(year, month - 1, day + 8);
      const expectedDate = `${expected.getFullYear()}-${String(expected.getMonth() + 1).padStart(2, "0")}-${String(expected.getDate()).padStart(2, "0")}`;
      if (v.d !== expectedDate) return window.UI.toast(`يجب برمجة الجلسة الثانية بعد ثمانية أيام، بتاريخ ${expectedDate}.`, "err");
    }
    Object.assign(d, { submittedAt: v.d, time: v.tm, place: v.p });
    if (d.status === "POSTPONED" && d.outcome === "NO_QUORUM" && Number(d.convocationRound || 1) === 1) {
      d.convocationRound = 2;
      d.secondConvocationPreparedAt = U.today();
      d.status = "APPROVED";
    } else if (d.status === "POSTPONED") {
      d.status = "APPROVED";
    }
    S.logAudit("تعديل موعد جمعية عامة", `${d.assocName}: ${oldDate} ← ${v.d}`, d.wilaya, v.r);
    S.notify("تعديل موعد جمعية عامة", `${d.assocName}: الموعد الجديد ${v.d} ${v.tm}`, d.assocId);
    await S.saveState({ clubId: d.assocId, dossierId: d.id, audit: true });
    window.App.render();
    window.UI.toast("تم تعديل الموعد في سجل الجمعية العامة وسجل التدقيق.", "ok");
  }

  async function postponeGA(id) {
    if (!P.hasPerm("ga.reject")) return window.UI.toast("غير مخوّل لتأجيل جمعية عامة.", "err");
    const d = window.state.dossiers.find(x => x.id === id);
    if (!d) return;
    const r = await window.UI.askReason(`تأجيل الجمعية العامة: ${d.assocName}`, "تُضبط حالة الطلب على «مؤجلة» مع تعليل مكتوب إلزامي.");
    if (r === null) return;
    d.status = "POSTPONED";
    d.decisionNote = r;
    S.notify("تأجيل الجمعية العامة", `${d.assocName}: ${r}`, d.assocId);
    S.logAudit("تأجيل جمعية عامة", d.assocName, d.wilaya, r);
    await S.saveState({ clubId: d.assocId, dossierId: d.id, audit: true });
    window.App.render();
    window.UI.toast("تم تسجيل حالة الجمعية العامة كـ «مؤجلة» مع التعليل.", "ok");
  }

  async function cancelGA(id) {
    if (!P.hasPerm("ga.cancel")) return window.UI.toast("غير مخوّل لإلغاء طلب جمعية عامة.", "err");
    const d = window.state.dossiers.find(x => x.id === id);
    if (!d || ["HELD", "ARCHIVED", "ACCREDITED"].includes(d.status)) return;
    const reason = await window.UI.askReason(`إلغاء طلب الجمعية العامة: ${d.assocName}`, "سيبقى الطلب محفوظاً في السجل الرقمي بحالة ملغاة لتعليل الإجراء.");
    if (reason === null) return;
    d.status = "CANCELED";
    d.cancelReason = reason;
    d.canceledAt = U.today();
    S.logAudit("إلغاء طلب جمعية عامة", d.assocName, d.wilaya, reason);
    S.notify("إلغاء طلب جمعية عامة", `${d.assocName}: ${reason}`, d.assocId);
    await S.saveState({ clubId: d.assocId, dossierId: d.id, audit: true });
    window.App.render();
    window.UI.toast("أُلغي الطلب مع الاحتفاظ بتعليله في سجل التدقيق.", "ok");
  }

  async function addAgenda(id) {
    if (!P.hasPerm("ga.agenda")) return window.UI.toast("غير مخوّل لإضافة نقاط جدول الأعمال.", "err");
    const d = window.state.dossiers.find(x => x.id === id);
    if (!d) return;
    const v = await window.UI.formModal({
      title: `إضافة نقطة إلزامية لجدول أعمال ${d.assocName}`,
      fields: [
        { id: "p", label: "النقطة الإلزامية", required: true },
        { id: "mand", label: "تصنيف", type: "checkbox", checkLabel: "وسمها كنقطة إلزامية من طرف مكتب الجمعيات", value: true }
      ]
    });
    if (!v) return;
    d.agenda.push(v.mand ? `[إلزامي] ${v.p}` : v.p);
    S.logAudit("إضافة نقطة جدول أعمال", `${d.assocName}: ${v.p}`, d.wilaya);
    await S.saveState({ clubId: d.assocId, dossierId: d.id, audit: true });
    window.App.render();
  }

  async function sendInvites(id) {
    if (!P.hasPerm("ga.invites")) return window.UI.toast("غير مخوّل لإرسال الاستدعاءات.", "err");
    const d = window.state.dossiers.find(x => x.id === id);
    if (!d) return;
    if (S.hasPendingAgeAppeal(d.assocId, d.id)) {
      return window.UI.toast("قفل الجمعية الانتخابية (AGE): لا يمكن إرسال الاستدعاءات أو حزمة الممثل ما دام هناك طعن قيد الانتظار.", "err");
    }
    const q = S.calculateQuorum(d);
    const a = findA(d.assocId);
    d.initialInviteSent = true;
    if (Number(d.convocationRound || 1) >= 2) d.secondConvocationSentAt = U.today();
    M.sendMail(
      `استدعاء رسمي لحضور الجمعية العامة (${U.gaType(d.type)}) — ${d.assocName}`,
      {
        wilaya: d.wilaya,
        intro: `تُعلم إدارة ${d.assocName} ومكتب الجمعيات الرياضية جميع الأعضاء ببرمجة الجمعية العامة (${U.gaType(d.type)}) وفق الآتي:`,
        details: [
          ["الموعد", `${U.formatArabicDate(d.submittedAt)} على الساعة ${d.time || "09:30"}`],
          ["المكان", d.place || "مقر الجمعية"],
          ["المصوتون المسددون (استدعاء رسمي)", `${q.paidVotingCount} عضو`],
          ["غير المسددين (تذكير مالي)", `${q.unpaidVotingCount} عضو`],
          ["النصاب القانوني المطلوب", `${q.quorumRequired} عضو (${q.ratioLabel})`]
        ],
        listTitle: "جدول الأعمال",
        listItems: d.agenda || [],
        footerNote: "تنبيه مالي: يُرجى من الأعضاء غير المسددين تسوية اشتراكاتهم قبل انعقاد الجلسة لاحتسابهم في النصاب والتصويت."
      },
      { ...a, routeKind: "association" },
      "INVITES"
    );
    S.notify("استدعاءات وتذكيرات مالية", `${d.assocName}: ${q.paidVotingCount} استدعاء إلكتروني و${q.unpaidVotingCount} تذكير مالي`, d.assocId);
    S.logAudit("إرسال الاستدعاءات والتذكيرات", `${d.assocName} (استدعاء: ${q.paidVotingCount}، تذكير: ${q.unpaidVotingCount})`, d.wilaya);
    await S.saveState({ clubId: d.assocId, dossierId: d.id, audit: true });
    window.App.render();
    window.UI.toast(`أُرسلت ${q.paidVotingCount} دعوة إلكترونية و${q.unpaidVotingCount} تذكير مالي.`, "ok");
  }

  async function completeSession(id) {
    if (!P.hasPerm("ga.complete")) return window.UI.toast("غير مخوّل لإكمال الجلسة وتجهيز المحضر.", "err");
    const d = window.state.dossiers.find(x => x.id === id);
    if (!d) return;
    if (S.hasPendingAgeAppeal(d.assocId, d.id)) {
      return window.UI.toast("قفل الجمعية الانتخابية (AGE): يوجد طعن قيد الانتظار لم يُبت فيه من طرف المدير.", "err");
    }
    const q = S.calculateQuorum(d);
    if (q.paidVotingCount < 1) return window.UI.toast("لا يمكن إعداد محضر قبل ربط قائمة أعضاء قانونيين مصوتين بالجمعية.", "err");
    const pres = d.members.find(m => m.position === "رئيس الجمعية");
    const agendaList = Array.isArray(d.agenda) ? [...d.agenda] : [];
    const existingVotes = Array.isArray(d.voteItems) ? d.voteItems : [];
    const voteFields = agendaList.flatMap((title, index) => {
      const old = existingVotes[index] || {};
      return [
        { id: `vote_yes_${index}`, label: `${index + 1}. ${title} — نعم`, type: "number", value: String(old.yes ?? 0) },
        { id: `vote_no_${index}`, label: `${index + 1}. ${title} — لا`, type: "number", value: String(old.no ?? 0) },
        { id: `vote_abstain_${index}`, label: `${index + 1}. ${title} — ممتنعون`, type: "number", value: String(old.abstain ?? 0) }
      ];
    });
    const priorAttendance = Array.isArray(d.attendanceSheet) ? d.attendanceSheet : [];
    const attendanceFields = d.members.map((member, index) => {
      const category = window.AT_CONST.MEMBER_CATEGORIES[member.category] || window.AT_CONST.MEMBER_CATEGORIES.GENERAL;
      const status = member.category === "NON_VOTING" ? "حاضر دون تصويت" : member.paid ? "مسدد وله حق التصويت" : "غير مسدد؛ حضور فقط";
      return {
        id: `attendee_${index}`,
        label: `حضور: ${member.name}`,
        type: "checkbox",
        checkLabel: `${member.name} — ${member.position || category.label} (${status})`,
        value: Boolean(priorAttendance[index]?.signed)
      };
    });
    const v = await window.UI.formModal({
      title: `تجهيز المحضر وإكمال الجلسة — ${d.assocName}`,
      desc: `النصاب المطلوب: ${q.quorumRequired} من المصوتين المسددين. غير المسددين يمكنهم الحضور لكن لا يدخلون في النصاب أو التصويت. في كل تصويت يجب أن تتجاوز أصوات «نعم» نصف الأصوات المعبر عنها (نعم + لا).`,
      ok: "إكمال وإرسال للمفتشية",
      fields: [
        ...attendanceFields,
        { id: "startTime", label: "ساعة افتتاح الجلسة (من تطبيق الممثل)", type: "time", value: d.time || "16:00", required: true },
        { id: "endTime", label: "ساعة رفع الجلسة", type: "time", value: "19:00", required: true },
        { id: "votingMethod", label: "طريقة التصويت / الاقتراع", value: d.type === "AGE" ? "الاقتراع السري" : "التصويت بالرمز الإلكتروني" },
        { id: "fee", label: "مبلغ الاشتراك السنوي المحدد (دج)", value: "1500", required: true },
        { id: "presName", label: "الرئيس المنتخب / الممارس", value: pres?.name || "", required: true },
        { id: "presNin", label: "رقم التعريف الوطني للرئيس (NIN)", value: pres?.nin || "", required: true },
        { id: "paperOk", label: "تحقق المكتب", type: "checkbox", checkLabel: "أؤكد استلام الوثائق الورقية الأساسية من الجمعية", value: true },
        ...voteFields,
        { id: "summary", label: "خلاصة المحضر ونتائج التصويت / الانتخاب", type: "textarea", value: `انعقدت الجمعية العامة ${U.gaType(d.type)} لـ ${d.assocName} بتاريخ ${d.submittedAt} بحضور النصاب القانوني وتمت المصادقة على جدول الأعمال.` }
      ]
    });
    if (!v) return;
    const attendees = d.members.map((member, index) => ({ ...member, signed: Boolean(v[`attendee_${index}`]) }));
    const presentNum = attendees.filter(m => m.signed && m.category !== "NON_VOTING" && m.paid).length;
    const presentUnpaid = attendees.filter(m => m.signed && m.category !== "NON_VOTING" && !m.paid).length;
    const presentNonVoting = attendees.filter(m => m.signed && m.category === "NON_VOTING").length;
    if (presentNum < q.quorumRequired) {
      const reason = await window.UI.askReason(`تعذر انعقاد ${d.assocName} لعدم اكتمال النصاب`, "سيُحرر محضر يثبت عدم اكتمال النصاب، ويحدد النظام موعد الجلسة الثانية بعد ثمانية أيام.");
      if (reason === null) return;
      const [year, month, day] = String(d.submittedAt).split("-").map(Number);
      const secondDate = new Date(year, month - 1, day + 8);
      const secondDateText = `${secondDate.getFullYear()}-${String(secondDate.getMonth() + 1).padStart(2, "0")}-${String(secondDate.getDate()).padStart(2, "0")}`;
      d.status = "POSTPONED";
      d.postponedReason = reason;
      d.postponedAt = U.today();
      d.secondConvocationDate = secondDateText;
      d.convocationRound = Number(d.convocationRound || 1);
      d.outcome = "NO_QUORUM";
      d.decisionNote = `عدم اكتمال النصاب (${presentNum}/${q.quorumRequired}). ${reason}`;
      const report = {
        id: `PV-NQ-${d.assocId}-${Date.now().toString(36)}`, dossierId: d.id, documentKind: "NO_QUORUM",
        source: d.source || "", wilaya: d.wilaya, repId: d.repId || "", assocId: d.assocId, assocName: d.assocName,
        type: d.type, fiscalYear: String(d.submittedAt).slice(0, 4), accredited: false, heldAt: d.submittedAt,
        startTime: v.startTime || d.time || "09:30", endTime: v.endTime || "", repName: d.repName || "",
        place: d.place, presentCount: presentNum, presentUnpaidCount: presentUnpaid, presentNonVotingCount: presentNonVoting,
        totalVotingCount: q.paidVotingCount, quorumRequired: q.quorumRequired, quorumMet: false,
        attendanceSheet: attendees.map((m, idx) => ({ num: String(idx + 1).padStart(2, "0"), name: m.name, position: m.position, idNumber: m.nin, category: m.category, paid: Boolean(m.paid), signed: Boolean(m.signed) })),
        agenda: [], voteItems: [], checkedDocs: [], outcome: "NO_QUORUM",
        summary: `محضر إثبات عدم اكتمال النصاب: حضر ${presentNum} من المصوتين المسددين، بينما النصاب المطلوب ${q.quorumRequired}. غير المسددين لا يُحتسبون في النصاب ولا يصوتون. سبب التعذر: ${reason}. حُددت الجلسة الثانية بتاريخ ${secondDateText}، وتنعقد بمن حضر.`
      };
      d.noQuorumReportId = report.id;
      window.state.results.push(report);
      S.logAudit("تأجيل جمعية عامة لعدم اكتمال النصاب", d.assocName, d.wilaya, d.decisionNote);
      S.logAudit("تحرير محضر عدم اكتمال النصاب", `${d.assocName}: الجلسة الثانية ${secondDateText}`, d.wilaya);
      S.notify("تأجيل جمعية عامة لعدم اكتمال النصاب", `${d.assocName}: ${d.decisionNote}`, d.assocId);
      await S.saveState({ clubId: d.assocId, dossierId: d.id, governance: true, audit: true });
      window.App.render();
      return window.UI.toast(`حُرر محضر عدم اكتمال النصاب وحدد موعد الجلسة الثانية في ${secondDateText}.`, "warn");
    }
    if (!v.paperOk) return window.UI.toast("يجب التحقق من استلام الوثائق الورقية أولاً.", "err");

    const execCount = d.members.filter(m => m.category === "EXECUTIVE").length;
    const generalCount = d.members.filter(m => m.category === "GENERAL").length;
    const voteItems = agendaList.map((title, index) => {
      const yes = Number(v[`vote_yes_${index}`] || 0);
      const no = Number(v[`vote_no_${index}`] || 0);
      const abstain = Number(v[`vote_abstain_${index}`] || 0);
      return { title, yes, no, abstain, unanimous: no === 0, excludeExecNote: "" };
    });
    let voteDefect = "";
    const rejectedItems = [];
    for (const vote of voteItems) {
      if (![vote.yes, vote.no, vote.abstain].every(Number.isInteger) || [vote.yes, vote.no, vote.abstain].some(n => n < 0)) {
        return window.UI.toast(`عدد الأصوات غير صالح للبند: ${vote.title}.`, "err");
      }
      const cast = vote.yes + vote.no;
      if (cast < 1 || cast + vote.abstain > presentNum) {
        return window.UI.toast(`أدخل نتائج صحيحة لبند «${vote.title}»: الأصوات لا تتجاوز الحاضرين ويجب تسجيل صوت واحد على الأقل.`, "err");
      }
      if (vote.yes * 2 <= cast) rejectedItems.push(vote);
      if (vote.no > vote.yes) voteDefect = voteDefect || vote.title;
    }
    const forcedElection = Boolean(voteDefect);
    const newElectionDossier = forcedElection ? {
      id: U.uid(`DOS-AGE-${d.assocId}`), wilaya: d.wilaya, assocId: d.assocId, assocName: d.assocName,
      type: "AGE", status: "PENDING", initialInviteSent: false, submittedAt: "", time: "", place: d.place,
      agenda: [...(window.AT_CONST.MANDATORY_AGENDA_DEFAULTS.AGE || [])],
      members: d.members.map(m => ({ ...m })), source: "SYSTEM",
      triggeredByDossierId: d.id, decisionNote: `أُنشئت بعد رفض التصويت في «${voteDefect}» بالأغلبية.`
    } : null;
    if (forcedElection) {
      const assoc = findA(d.assocId);
      if (assoc) {
        assoc.executiveBoardStatus = "RESIGNATION_REQUIRED";
        assoc.electionRequired = true;
      }
      window.state.dossiers.push(newElectionDossier);
      d.outcome = "NO_CONFIDENCE";
      d.boardResignationRequired = true;
      d.newElectionDossierId = newElectionDossier.id;
    } else if (rejectedItems.length) {
      d.outcome = "NO_MAJORITY";
    } else {
      d.outcome = "APPROVED_BY_MAJORITY";
    }
    d.status = "HELD";
    const attendanceSheet = attendees.map((m, idx) => ({
      num: String(idx + 1).padStart(2, "0"),
      name: m.name,
      position: m.position,
      idNumber: m.nin,
      category: m.category,
      paid: Boolean(m.paid),
      signed: Boolean(m.signed)
    }));

    window.state.results.push({
      id: `PV-${d.assocId}-${Date.now().toString(36)}`,
      dossierId: d.id,
      source: d.source || "",
      wilaya: d.wilaya,
      repId: d.repId || "",
      assocId: d.assocId,
      assocName: d.assocName,
      type: d.type,
      fiscalYear: String(d.submittedAt || U.today()).slice(0, 4),
      accredited: false,
      heldAt: d.submittedAt,
      startTime: v.startTime || d.time || "16:00",
      endTime: v.endTime || "19:00",
      repName: d.repName || "ممثل مديرية الشباب والرياضة",
      openingNote: d.openingNote || `افتتحت الجلسة من طرف رئيس النادي ${v.presName} مرحباً بالحضور ومذكراً بجدول الأعمال.`,
      place: d.place,
      subscriptionFee: v.fee,
      presidentName: v.presName,
      presidentNin: v.presNin,
      presentCount: presentNum,
      presentUnpaidCount: presentUnpaid,
      presentNonVotingCount: presentNonVoting,
      totalVotingCount: q.paidVotingCount,
      execPresentCount: attendees.filter(m => m.signed && m.paid && m.category === "EXECUTIVE").length,
      generalPresentCount: attendees.filter(m => m.signed && m.paid && m.category === "GENERAL").length,
      quorumRequired: q.quorumRequired,
      quorumMet: presentNum >= q.quorumRequired,
      votingMethod: v.votingMethod || "الاقتراع السري",
      agenda: agendaList,
      voteItems,
      outcome: d.outcome,
      boardResignationRequired: Boolean(d.boardResignationRequired),
      newElectionDossierId: d.newElectionDossierId || "",
      attendanceSheet,
      voteCodesSheet: Array.isArray(d.voteCodesSheet) ? d.voteCodesSheet : [],
      checkedDocs: [],
      summary: `${v.summary}${forcedElection ? `\n\nنتيجة التصويت: رُفض بند «${voteDefect}» بأصوات «لا» أكثر من «نعم». يسجل المحضر وجوب استقالة المكتب المسير، وقد فُتح طلب جمعية انتخابية جديدة برقم ${newElectionDossier.id}. الإجراءات القانونية خارج المنصة.` : rejectedItems.length ? `\n\nنتيجة التصويت: لم تحصل البنود التالية على أغلبية تتجاوز 50٪: ${rejectedItems.map(x => x.title).join("، ")}.` : ""}`
    });

    if (forcedElection) {
      S.notify("رفض تصويت وفتح جمعية انتخابية", `${d.assocName}: أصوات «لا» أكثر من «نعم» في «${voteDefect}». يسجل المحضر استقالة المكتب المسير المطلوبة، ويفتح ملف جمعية انتخابية جديدة.`, d.assocId);
      S.logAudit("فتح جمعية انتخابية بعد رفض التصويت", `${d.assocName}: ${newElectionDossier.id}`, d.wilaya, `البند: ${voteDefect}`);
    }
    S.notify("محضر جاهز للتدقيق الرقابي", `أُحيل محضر ${d.assocName} إلى ${U.roleLabel("INSPECTION", d.wilaya)} للاعتماد.`, d.wilaya);
    S.logAudit("تجهيز المحضر وإكمال الجلسة", `${d.assocName} (الحضور: ${presentNum}/${q.quorumRequired})`, d.wilaya);
    await S.saveState({ clubId: d.assocId, dossierId: d.id, governance: true, audit: true });
    window.App.render();
    window.UI.toast("تم إكمال الجلسة، تنظيف الترشيحات المؤقتة، وإحالة المحضر للمفتشية.", "ok");
  }

  function viewDossier(id) {
    const d = window.state.dossiers.find(x => x.id === id);
    if (!d) return;
    const [l, c] = U.gaStatus(d.status);
    const q = S.calculateQuorum(d);
    const ageLocked = S.hasPendingAgeAppeal(d.assocId, d.id);
    const editable = !["HELD", "ARCHIVED", "ACCREDITED", "CANCELED"].includes(d.status);
    const actions = `<section class="panel" style="margin-top:14px"><h3>إجراءات الطلب</h3>
      <p class="small muted">تُنفذ الخطوات من هنا وفق حالة الطلب وصلاحيات حسابك.</p><div class="row-actions">
      ${P.hasPerm("ga.request") && editable ? `<button type="button" class="btn btn-sm" onclick="AT_FLOWS.addDossierFiles('${U.esc(d.id)}')">إضافة ملفات</button>` : ""}
      ${P.hasPerm("ga.agenda") && editable ? `<button type="button" class="btn btn-sm" onclick="AT_FLOWS.addAgenda('${U.esc(d.id)}')">إضافة نقطة لجدول الأعمال</button>` : ""}
      ${P.hasPerm("ga.approve") && d.status === "PENDING" ? `<button type="button" class="btn btn-sm btn-primary" ${ageLocked ? "disabled" : ""} onclick="AT_FLOWS.approveGA('${U.esc(d.id)}')">اعتماد الطلب وتعيين ممثل</button>` : ""}
      ${P.hasPerm("ga.reject") && ["PENDING", "APPROVED"].includes(d.status) ? `<button type="button" class="btn btn-sm btn-warn" onclick="AT_FLOWS.postponeGA('${U.esc(d.id)}')">تأجيل بتعليل</button>` : ""}
      ${P.hasPerm("ga.reschedule") && editable ? `<button type="button" class="btn btn-sm" onclick="AT_FLOWS.rescheduleGA('${U.esc(d.id)}')">تعديل الموعد</button>` : ""}
      ${P.hasPerm("ga.invites") && d.status === "APPROVED" ? `<button type="button" class="btn btn-sm btn-blue" ${ageLocked ? "disabled" : ""} onclick="AT_FLOWS.sendInvites('${U.esc(d.id)}')">${d.initialInviteSent ? "إعادة الاستدعاءات / تأكيد الموعد" : "إرسال الاستدعاءات والتذكيرات"}</button>` : ""}
      ${P.hasPerm("ga.complete") && d.status === "APPROVED" ? `<button type="button" class="btn btn-sm btn-primary" ${ageLocked ? "disabled" : ""} onclick="AT_FLOWS.completeSession('${U.esc(d.id)}')">إكمال الجلسة وإصدار المحضر</button>` : ""}
      ${P.hasPerm("ga.cancel") && editable ? `<button type="button" class="btn btn-sm btn-danger" onclick="AT_FLOWS.cancelGA('${U.esc(d.id)}')">إلغاء الطلب بتعليل</button>` : ""}
      </div></section>`;
    window.UI.openModal(
      `${d.assocName} — ${U.gaType(d.type)}`,
      `<p>${U.badge(l, c)} ${ageLocked ? U.badge("مقفلة بسبب طعن معلق", "danger") : ""} &nbsp; ${U.esc(d.submittedAt)} ${U.esc(d.time || "")} — ${U.esc(d.place || "")}</p>
       ${d.repName ? `<p class="small muted" style="margin-top:4px">ممثل المديرية المكلّف: <b>${U.esc(d.repName)}</b></p>` : ""}
       ${d.decisionNote ? `<div class="alert alert-warn" style="margin-top:8px">${U.esc(U.maskSensitiveText(d.decisionNote))}</div>` : ""}
       <div class="quorum-box" style="margin-top:10px">
         <b>النصاب القانوني (${q.ratioLabel}):</b> مصوّتون مسددون: <b>${q.paidVotingCount}</b> / ${q.votingCount} — النصاب: <b>${q.quorumRequired}</b> — مستثنون دون تصويت: ${q.nonVotingCount}
       </div>
       <h3 style="margin:10px 0 4px">الوثائق المرفقة بالطلب (${d.source === "APP" ? "من تطبيق الجمعية" : "من البوابة"})</h3>
       ${renderDossierAttachmentsHtml(d.assocId, d)}
       <h3 style="margin:10px 0 4px">جدول الأعمال</h3>
       <ol style="padding-right:20px">${(d.agenda || []).map(a => `<li>${U.esc(U.maskSensitiveText(a))}</li>`).join("") || "<li>—</li>"}</ol>${actions}`
      , true
    );
  }

  /* ------------ 4. الترشحات والطعون ------------ */
  async function addCand() {
    if (!P.hasPerm("cand.submit")) return window.UI.toast("غير مخوّل لتقديم أو تسجيل ترشح.", "err");
    const v = await window.UI.formModal({
      title: "تسجيل ملف ترشح",
      desc: "إرفاق ملف الوثائق إجباري (بحد أقصى 700 كيلوبايت للملف).",
      ok: "حفظ الترشح",
      fields: [
        { id: "a", label: "الجمعية", type: "select", options: window.App.assocOptions(), required: true },
        { id: "n", label: "اسم المترشح", required: true },
        { id: "nin", label: "رقم التعريف الوطني (NIN)", required: true },
        { id: "p", label: "المنصب", type: "select", options: window.AT_CONST.EXEC_TITLES.map(t => [t, t]) },
        { id: "f", label: "ملف الوثائق (إجباري)", type: "file", required: true }
      ]
    });
    if (!v) return;
    const a = findA(v.a);
    const d = window.state.dossiers.filter(x => x.assocId === a.id).slice(-1)[0];
    const f = await M.uploadCore(v.f, { subject: `ملف ترشح — ${v.n}`, category: "ملف ترشح", toKey: "central", assocId: a.id, dossierId: d?.id || "" });
    if (f === false) return;

    window.state.candidates.push({
      id: U.uid("CND"), wilaya: a.wilaya, dossierId: d?.id || "", assocId: a.id,
      assocName: a.name, name: v.n, nin: v.nin, position: v.p, status: "PENDING",
      decisionNote: "", fileId: f?.id || "", driveUrl: ""
    });
    S.notify("ترشح جديد", `${v.n} (${v.p}) — ${a.name}`, a.wilaya);
    S.logAudit("تقديم ترشح", `${v.n} — ${a.name}`, a.wilaya);
    await S.saveState({ clubId: a.id, dossierId: d?.id || "", files: true, audit: true });
    window.App.render();
  }

  async function decideCand(id, ok) {
    if (!P.hasPerm("cand.decide")) return window.UI.toast("غير مخوّل للتأشير على الترشحات.", "err");
    const c = window.state.candidates.find(x => x.id === id);
    if (!c) return;
    let note = "";
    if (!ok) {
      note = await window.UI.askReason(`رفض ترشح: ${c.name}`, "الرفض يتطلب تعليلاً كتابياً إلزامياً.");
      if (note === null) return;
    } else {
      note = "ملف مستوفٍ للشروط القانونية";
    }
    c.status = ok ? "APPROVED" : "REJECTED";
    c.decisionNote = note;
    S.notify(ok ? "قبول ترشح" : "رفض ترشح", `${c.name}: ${ok ? "مقبول" : "مرفوض — " + note}`, c.assocId);
    S.logAudit(ok ? "قبول ترشح" : "رفض ترشح", `${c.name} (${c.assocName})`, c.wilaya, ok ? "" : note);
    await S.saveState({ clubId: c.assocId, audit: true });
    window.App.render();
  }

  async function referCandAsAppeal(id) {
    if (!P.hasPerm("cand.refer_appeal")) return window.UI.toast("غير مخوّل لإحالة الملفات كطعون.", "err");
    const c = window.state.candidates.find(x => x.id === id);
    if (!c) return;
    const v = await window.UI.formModal({
      title: `إحالة ترشح مرفوض كطعن — ${c.name}`,
      desc: "يُحال الطعن حصرياً إلى مدير الشباب والرياضة للبت فيه. إذا كانت الجمعية انتخابية فسيُفعّل القفل التلقائي.",
      ok: "إحالة لمدير الشباب والرياضة",
      fields: [
        { id: "email", label: "البريد الإلكتروني للمعني (للتبليغ)", type: "email", required: true },
        { id: "subj", label: "مبررات الطعن المحالة", type: "textarea", value: `طعن في رفض الترشح لمنصب ${c.position}. سبب الرفض السابق: ${c.decisionNote}`, required: true }
      ]
    });
    if (!v) return;
    window.state.appeals.push({
      id: U.uid("APP"), wilaya: c.wilaya, dossierId: c.dossierId, assocId: c.assocId, assocName: c.assocName,
      appellant: c.name, nin: c.nin, email: v.email, appealType: "CANDIDACY", position: c.position,
      subject: v.subj, status: "PENDING", decisionNote: "", createdAt: U.today()
    });
    S.notify("إحالة طعن جديد للمدير", `طعن ${c.name} (${c.assocName}) قيد الانتظار`, c.wilaya);
    S.logAudit("إحالة ترشح مرفوض كطعن", `${c.name} — ${c.assocName}`, c.wilaya);
    await S.saveState({ clubId: c.assocId, audit: true });
    window.App.render();
    window.UI.toast("أُحيل الملف كطعن إلى مدير الشباب والرياضة.", "ok");
  }

  async function addAppeal() {
    if (!P.hasPerm("appeal.register")) return window.UI.toast("غير مخوّل لتسجيل الطعون.", "err");
    const v = await window.UI.formModal({
      title: "تسجيل طعن وإحالته لمدير الشباب والرياضة",
      desc: "مكتب الجمعيات يسجل الطعن ويحيله فقط دون البت فيه. في الجمعية الانتخابية يُغلق الاعتماد حتى يفصل المدير.",
      ok: "تسجيل وإحالة",
      fields: [
        { id: "a", label: "الجمعية", type: "select", options: window.App.assocOptions(), required: true },
        { id: "type", label: "طبيعة الطعن", type: "select", options: [["CANDIDACY", "طعن في الترشح (إدراج كمترشح مقبول عند القبول)"], ["MEMBERSHIP", "طعن في قائمة الأعضاء (إدراج كعضو عند القبول)"]] },
        { id: "n", label: "اسم الطاعن", required: true },
        { id: "nin", label: "رقم التعريف الوطني (NIN)", required: true },
        { id: "pos", label: "المنصب / الصفة", value: "رئيس الجمعية" },
        { id: "e", label: "البريد الإلكتروني للتبليغ", type: "email", required: true },
        { id: "s", label: "موضوع الطعن وتعليله", type: "textarea", required: true },
        { id: "f", label: "مرفق (اختياري، <= 700 KB)", type: "file" }
      ]
    });
    if (!v) return;
    const a = findA(v.a);
    const d = window.state.dossiers.filter(x => x.assocId === a.id).slice(-1)[0];
    let fileId = "";
    if (v.f) {
      const up = await M.uploadCore(v.f, { subject: `طعن — ${v.n}`, category: "طعن", toKey: "central", assocId: a.id, dossierId: d?.id || "" });
      if (up === false) return;
      fileId = up?.id || "";
    }
    window.state.appeals.push({
      id: U.uid("APP"), wilaya: a.wilaya, dossierId: d?.id || "", assocId: a.id, assocName: a.name,
      appellant: v.n, nin: v.nin, email: v.e, appealType: v.type, position: v.pos,
      subject: v.s, status: "PENDING", decisionNote: "", fileId, createdAt: U.today()
    });
    S.notify("طعن جديد محال للمدير", `${v.n} — ${a.name}`, a.wilaya);
    S.logAudit("تسجيل طعن وإحالته", `${v.n} — ${a.name}`, a.wilaya);
    await S.saveState({ clubId: a.id, files: Boolean(fileId), audit: true });
    window.App.render();
  }

  async function decideAppeal(id, ok) {
    if (!P.hasPerm("appeal.decide")) return window.UI.toast("البت في الطعون صلاحية حصرية لمدير الشباب والرياضة لولاية المعني.", "err");
    const p = window.state.appeals.find(x => x.id === id);
    if (!p) return;
    const note = await window.UI.askReason(
      `${ok ? "قبول" : "رفض"} طعن: ${p.appellant}`,
      ok
        ? "قبول الطعن يُدرج المعني آلياً في القائمة ويرفع القفل عن الانتخابية. التعليل الرسمي إجباري."
        : "رفض الطعن يتطلب تعليلاً مكتوباً يُبلّغ لصاحب الطعن عبر البريد والإشعارات."
    );
    if (note === null) return;

    p.status = ok ? "ACCEPTED" : "REJECTED";
    p.decisionNote = note;
    p.decidedBy = U.roleLabel("DJS-DIRECTOR", p.wilaya);
    p.decidedAt = U.today();

    // الأثر الآلي لقبول الطعن
    if (ok) {
      if (p.appealType === "MEMBERSHIP") {
        const d = window.state.dossiers.find(x => x.id === p.dossierId) || window.state.dossiers.filter(x => x.assocId === p.assocId).slice(-1)[0];
        if (d) {
          const exists = d.members.find(m => m.nin === p.nin);
          if (!exists) {
            d.members.push({ name: p.appellant, nin: p.nin, category: "GENERAL", position: p.position || "عضو جمعية عامة", paid: true });
          } else {
            exists.paid = true;
          }
        }
      } else {
        const existingCand = window.state.candidates.find(c => c.assocId === p.assocId && c.nin === p.nin);
        if (existingCand) {
          existingCand.status = "APPROVED";
          existingCand.decisionNote = `مقبول آلياً بقرار المدير: ${note}`;
        } else {
          window.state.candidates.push({
            id: U.uid("CND"), wilaya: p.wilaya, dossierId: p.dossierId, assocId: p.assocId,
            assocName: p.assocName, name: p.appellant, nin: p.nin,
            position: p.position || "رئيس الجمعية", status: "APPROVED",
            decisionNote: `أُدرج آلياً بعد قبول الطعن: ${note}`, driveUrl: ""
          });
        }
      }
    }

    const stillLocked = S.hasPendingAgeAppeal(p.assocId, p.dossierId);
    const lockMsg = stillLocked ? "توجد طعون أخرى قيد الانتظار." : "تم رفع القفل التلقائي عن الجمعية الانتخابية.";
    M.sendMail(
      `قرار تحكيمي في الطعن — ${p.appellant} (${p.assocName})`,
      {
        wilaya: p.wilaya,
        officeLabel: "مكتب مدير الشباب والرياضة",
        greeting: `السيد(ة) ${p.appellant}، تحية طيبة وبعد،`,
        intro: `بناءً على دراسة ملف الطعن المقدم بخصوص ${p.assocName}، تقرر من طرف ${U.roleLabel("DJS-DIRECTOR", p.wilaya)} ما يلي:`,
        details: [
          ["القرار", ok ? "مقبول (تم الإدراج الآلي في القائمة)" : "مرفوض"],
          ["التعليل الرسمي", note],
          ["وضعية الجمعية الانتخابية", lockMsg]
        ]
      },
      { email: p.email, wilaya: p.wilaya, routeKind: "members" },
      "APPEAL_DECISION"
    );
    S.notify(`قرار تحكيمي في طعن (${ok ? "مقبول" : "مرفوض"})`, `${p.appellant} — ${p.assocName}: ${note}. ${lockMsg}`, p.assocId);
    S.logAudit(`بت المدير في طعن (${ok ? "قبول" : "رفض"})`, `${p.appellant} — ${p.assocName}`, p.wilaya, note);
    await S.saveState({ clubId: p.assocId, dossierId: p.dossierId, audit: true });
    window.App.render();
    window.UI.toast(`تم البت في الطعن وإرسال التبليغ الآلي. ${lockMsg}`, "ok");
  }

  /* ------------ 5. المفتشية: التدقيق والاعتماد والأرشفة والتنظيف ------------ */
  function openInspectionWorkbench(pvId) {
    if (!P.hasPerm("pv.accredit")) return window.UI.toast(`الاعتماد النهائي للمحضر من صلاحية ${U.roleLabel("INSPECTION", window.currentUser?.wilaya)}.`, "err");
    const r = window.state.results.find(x => x.id === pvId);
    if (!r) return;
    if (!window.App.isNat() && r.wilaya !== window.currentUser.wilaya) {
      return window.UI.toast("هذا الملف خارج النطاق الولائي للمفتشية.", "err");
    }

    const assoc = findA(r.assocId);
    const dossier = window.state.dossiers.find(d => d.id === r.dossierId) || window.state.dossiers.find(d => d.assocId === r.assocId);
    const ageLocked = r.documentKind !== "NO_QUORUM" && S.hasPendingAgeAppeal(r.assocId, r.dossierId);
    const minLen = Number(P.getSettings().minVisaLength || 3);
    const enforceSix = r.documentKind !== "NO_QUORUM" && P.getSettings().enforceSixDocsLock !== false;
    const preChecked = new Set(r.checkedDocs || []);
    const defaultDate = U.today();
    const autoVisa = r.inspectionVisa || U.generateAutoVisa(r.wilaya, assoc?.accreditation, defaultDate);

    const docsHtml = window.AT_CONST.MANDATORY_SIX_DOCS.map(doc => `
      <label class="doc-check-item">
        <input type="checkbox" class="insp-doc-chk" value="${doc.key}" ${preChecked.has(doc.key) ? "checked" : ""}>
        <span>${U.esc(doc.label)}</span>
      </label>
    `).join("");

    const allDossierAtts = [
      ...(Array.isArray(r.attachments) ? r.attachments : []),
      ...(Array.isArray(dossier?.attachments) ? dossier.attachments : [])
    ];
    const uniqueAtts = Array.from(new Map(allDossierAtts.map(a => [a.id || a.name, a])).values());
    const portalFiles = (window.state.files || []).filter(f =>
      (r.dossierId && f.dossierId === r.dossierId) || f.assocId === r.assocId
    );

    const attachedListHtml = (uniqueAtts.length || portalFiles.length)
      ? `<ul style="padding-right:18px;margin:6px 0">
          ${uniqueAtts.map(a => `<li><b>${U.esc(a.name)}</b> <span class="badge b-info">${U.esc(a.category || "وثيقة التطبيق / الجمعية")}</span> <span class="small muted">(${U.fmtSize(a.size || 0)})</span></li>`).join("")}
          ${portalFiles.map(f => `<li><b>${U.esc(f.name)}</b> <span class="badge b-ok">${U.esc(f.category)}</span> <button type="button" class="btn btn-sm" onclick="AT_MAIL.openFile('${f.id}')">معاينة الملف</button></li>`).join("")}
        </ul>`
      : `<div class="small muted">لا توجد ملفات مرفقة مسجلة لهذا المحضر.</div>`;

    window.UI.openModal(
      `تدقيق واعتماد محضر — ${r.assocName}`,
      `
      ${ageLocked ? `<div class="alert alert-danger"><i class="fas fa-lock"></i> <b>قفل الانتخابية مفعل:</b> لا يمكن اعتماد النتائج لوجود طعن قيد الانتظار لدى ${U.esc(U.roleLabel("DJS-DIRECTOR", r.wilaya))}.</div>` : ""}
      <div class="pv-header-grid">
        <div class="alert alert-info" style="flex:1;margin:0">
          <b>الجمعية:</b> ${U.esc(r.assocName)} (${U.esc(U.wName(r.wilaya))}) — ${U.gaType(r.type)}<br>
          <b>رقم الاعتماد:</b> <span class="ltr">${U.esc(assoc?.accreditation || "—")}</span> • <b>تاريخ ومكان الانعقاد:</b> ${U.esc(r.heldAt || dossier?.submittedAt || "—")} — ${U.esc(r.place || "—")}<br>
          <b>الحضور المسجّل:</b> ${r.presentCount || "—"} (النصاب: ${r.quorumRequired || "—"}) • <b>الاشتراك:</b> ${U.esc(r.subscriptionFee || "—")} دج<br>
          <b>المحضر الوارد من التطبيق:</b> ${U.esc(r.appReport || r.summary)}
        </div>
        <div id="inspQrPreview">${U.renderQrHtml({ ...r, inspectionVisa: autoVisa, visaDate: defaultDate, heldAt: r.heldAt || dossier?.submittedAt })}</div>
      </div>

      <div class="panel" style="margin-bottom:12px;padding:12px">
        <h3 style="margin-bottom:4px"><i class="fas fa-paperclip"></i> الوثائق المرفقة من التطبيق أو المسلّمة من الجمعية</h3>
        ${attachedListHtml}
        <div class="form-group" style="margin-top:10px;margin-bottom:0">
          <label class="form-label" for="inspExtraFile">إضافة ملفات أخرى من طرف المفتشية (اختياري، <= ${P.getSettings().maxFileKB} KB)</label>
          <input class="form-input" type="file" id="inspExtraFile" multiple>
        </div>
      </div>

      ${r.documentKind === "NO_QUORUM" ? `<div class="alert alert-info">هذا محضر إثبات عدم اكتمال النصاب؛ يُدقق ويؤشر دون قفل الوثائق الست الخاصة بمحضر انعقاد الجمعية.</div>` : `<h3 style="margin-bottom:6px">مطابقة الوثائق الإجبارية الست:</h3><div class="doc-check-list">${docsHtml}</div>`}

      <div class="grid2" style="margin-top:10px">
        <div class="form-group">
          <label class="form-label" for="inspVisa">تأشيرة المفتشية الأوتوماتيكية (تتغير حسب الولاية والسنة والاعتماد) *</label>
          <input class="form-input ltr" id="inspVisa" value="${U.esc(autoVisa)}" readonly style="background:#f4fbf7;font-weight:800;color:var(--primary)">
        </div>
        <div class="form-group">
          <label class="form-label" for="inspDate">تاريخ التأشير *</label>
          <input class="form-input" type="date" id="inspDate" value="${U.esc(defaultDate)}" readonly>
        </div>
      </div>
      <div class="form-group">
        <label class="form-label" for="inspNote">ملاحظات الرقابة الميدانية والمستندية</label>
        <textarea class="form-input" id="inspNote" placeholder="سجل أي ملاحظات تدقيقية...">${U.esc(r.inspectionNote || "")}</textarea>
      </div>
      <div id="inspLockHint" class="alert alert-warn" style="margin-top:6px"></div>
      <div class="modal-actions">
        <button type="button" class="btn btn-primary" id="inspSubmitBtn" onclick="AT_FLOWS.confirmAccreditation('${U.esc(r.id)}')">
          <i class="fas fa-stamp"></i> الاعتماد النهائي (تأشيرة + QR) والرفع والأرشفة
        </button>
        <button class="btn" type="button" onclick="UI.closeModal()">إلغاء</button>
      </div>
      `,
      true
    );

    const evaluateLock = () => {
      const chks = Array.from(document.querySelectorAll(".insp-doc-chk"));
      const checkedCount = chks.filter(c => c.checked).length;
      const dateVal = (U.$("inspDate")?.value || "").trim();
      const visaInput = U.$("inspVisa");
      if (visaInput && !r.inspectionVisa) {
        visaInput.value = U.generateAutoVisa(r.wilaya, assoc?.accreditation, dateVal || U.today());
      }
      const visaVal = (visaInput?.value || "").trim();
      const qrBox = U.$("inspQrPreview");
      if (qrBox && visaVal) {
        qrBox.innerHTML = U.renderQrHtml({
          ...r,
          heldAt: r.heldAt || dossier?.submittedAt || U.today(),
          inspectionVisa: visaVal,
          visaDate: dateVal || U.today()
        });
      }

      const docsOk = !enforceSix || checkedCount === window.AT_CONST.MANDATORY_SIX_DOCS.length;
      const visaOk = visaVal.length >= minLen;
      const ready = docsOk && visaOk && Boolean(dateVal) && !ageLocked;

      const btn = U.$("inspSubmitBtn");
      const hint = U.$("inspLockHint");
      if (btn) btn.disabled = !ready;
      if (hint) {
        if (ready) {
          hint.className = "alert alert-ok";
          hint.innerHTML = `<i class="fas fa-unlock"></i> شروط الاعتماد مستوفاة. التأشيرة الأوتوماتيكية: <b class="ltr">${U.esc(visaVal)}</b> — سيُدرج رمز QR ويُنقل الملف للأرشيف الدائم.`;
        } else {
          hint.className = "alert alert-warn";
          hint.innerHTML = `<i class="fas fa-lock"></i> <b>قفل الاعتماد مفعّل:</b> الوثائق المؤشّرة (${checkedCount}/6)${ageLocked ? " • وجود طعن معلق" : ""}.`;
        }
      }
    };

    document.querySelectorAll(".insp-doc-chk").forEach(el => el.addEventListener("change", evaluateLock));
    U.$("inspDate")?.addEventListener("change", evaluateLock);
    evaluateLock();
  }

  async function confirmAccreditation(pvId) {
    if (!P.hasPerm("pv.accredit")) return;
    const r = window.state.results.find(x => x.id === pvId);
    if (!r) return;
    const assoc = findA(r.assocId);
    const chks = Array.from(document.querySelectorAll(".insp-doc-chk")).filter(c => c.checked).map(c => c.value);
    const visaDate = U.today();
    const visa = (U.$("inspVisa")?.value || "").trim() || U.generateAutoVisa(r.wilaya, assoc?.accreditation, visaDate);
    const note = (U.$("inspNote")?.value || "").trim();
    const minLen = Number(P.getSettings().minVisaLength || 3);

    if (r.documentKind !== "NO_QUORUM" && P.getSettings().enforceSixDocsLock !== false && chks.length < window.AT_CONST.MANDATORY_SIX_DOCS.length) {
      return window.UI.toast("يجب التأشير على جميع الوثائق الإجبارية الست لفتح قفل الاعتماد.", "err");
    }
    if (visa.length < minLen || !visaDate) {
      return window.UI.toast("تعذر توليد التأشيرة أو التاريخ.", "err");
    }
    if (r.documentKind !== "NO_QUORUM" && S.hasPendingAgeAppeal(r.assocId, r.dossierId)) {
      return window.UI.toast("لا يمكن الاعتماد لوجود طعن معلق في الجمعية الانتخابية.", "err");
    }

    // رفع الملفات الإضافية إن وُجدت من المفتشية
    const extraInput = U.$("inspExtraFile");
    const extraFiles = Array.isArray(r.extraFiles) ? [...r.extraFiles] : [];
    if (extraInput && extraInput.files && extraInput.files.length) {
      for (const file of Array.from(extraInput.files)) {
        const up = await M.uploadCore(file, {
          subject: `مرفق تدقيق المفتشية — ${r.assocName} (${visa})`,
          category: "وثيقة إدارية",
          toKey: "central",
          assocId: r.assocId,
          dossierId: r.dossierId || ""
        });
        if (up === false) return;
        if (up) extraFiles.push({ id: up.id, name: up.name, size: up.size });
      }
    }

    const dossier = window.state.dossiers.find(d => d.id === r.dossierId) || window.state.dossiers.find(d => d.assocId === r.assocId && d.status === "HELD");
    const heldAt = r.heldAt || dossier?.submittedAt || U.today();
    const qrPayload = U.buildPvQrText({
      ...r,
      heldAt,
      inspectionVisa: visa,
      visaDate,
      inspectedBy: window.currentUser?.name || U.roleLabel("INSPECTION", r.wilaya),
      issuerRole: U.roleLabel("INSPECTION", r.wilaya),
      repId: dossier?.repId || r.repId || ""
    });

    Object.assign(r, {
      accredited: true,
      accreditedAt: U.today(),
      heldAt,
      inspectionVisa: visa,
      visaDate,
      inspectionNote: note,
      checkedDocs: chks,
      extraFiles,
      qrPayload,
      inspectedBy: window.currentUser?.name || U.roleLabel("INSPECTION", r.wilaya),
      issuerRole: U.roleLabel("INSPECTION", r.wilaya)
    });

    if (dossier && r.documentKind !== "NO_QUORUM") {
      dossier.status = "ARCHIVED";
      dossier.inspectionAccreditedAt = U.today();
      dossier.inspectionVisa = visa;
      if (dossier.type === "AGE" && dossier.triggeredByDossierId && r.outcome === "APPROVED_BY_MAJORITY" && assoc) {
        assoc.executiveBoardStatus = "RENEWED";
        assoc.electionRequired = false;
      }
    }

    if (!window.state.archive.some(arc => arc.pvId === r.id)) {
      window.state.archive.unshift({
        id: U.uid("ARC"),
        pvId: r.id,
        dossierId: dossier?.id || r.dossierId || "",
        source: r.source || dossier?.source || "",
        wilaya: r.wilaya,
        repId: dossier?.repId || r.repId || "",
        assocId: r.assocId,
        assocName: r.assocName,
        documentKind: r.documentKind || "PV",
        outcome: r.outcome || "",
        boardResignationRequired: Boolean(r.boardResignationRequired),
        type: r.type,
        fiscalYear: r.fiscalYear || String(heldAt || U.today()).slice(0, 4),
        heldAt,
        startTime: r.startTime || dossier?.time || "16:00",
        endTime: r.endTime || "19:00",
        repName: r.repName || dossier?.repName || "ممثل مديرية الشباب والرياضة",
        openingNote: r.openingNote || dossier?.openingNote || "",
        accreditedAt: U.today(),
        inspectionVisa: visa,
        visaDate,
        inspectionNote: note,
        inspectedBy: r.inspectedBy,
        issuerRole: r.issuerRole,
        presidentName: r.presidentName || "",
        presidentNin: r.presidentNin || "",
        subscriptionFee: r.subscriptionFee || "",
        place: r.place || "",
        presentCount: r.presentCount || 0,
        presentUnpaidCount: r.presentUnpaidCount || 0,
        presentNonVotingCount: r.presentNonVotingCount || 0,
        totalVotingCount: r.totalVotingCount || 0,
        execPresentCount: r.execPresentCount || 0,
        generalPresentCount: r.generalPresentCount || 0,
        quorumRequired: r.quorumRequired || 0,
        votingMethod: r.votingMethod || "الاقتراع السري",
        agenda: r.agenda || dossier?.agenda || [],
        voteItems: r.voteItems || dossier?.voteItems || [],
        attendanceSheet: r.attendanceSheet || dossier?.attendanceSheet || [],
        voteCodesSheet: r.voteCodesSheet || dossier?.voteCodesSheet || [],
        summary: r.summary,
        extraFiles,
        qrPayload,
        cleanedAt: U.nowStr()
      });
    }

    if (r.documentKind !== "NO_QUORUM") {
      const removedCandidates = window.state.candidates.filter(c => c.assocId === r.assocId);
      const removedAppeals = window.state.appeals.filter(a => a.assocId === r.assocId);
      window.state.candidates = window.state.candidates.filter(c => c.assocId !== r.assocId);
      window.state.appeals = window.state.appeals.filter(a => a.assocId !== r.assocId);
      const removedFileIds = new Set([...removedCandidates, ...removedAppeals].map(x => x.fileId).filter(Boolean));
      window.state.files = window.state.files.filter(f => f.assocId !== r.assocId || (!removedFileIds.has(f.id) && !["ملف ترشح", "طعن"].includes(f.category)));
      window.state.dossiers.filter(x => x.assocId === r.assocId).forEach(x => {
        x.attachments = (x.attachments || []).filter(att => !removedFileIds.has(att.id) && !["ملف ترشح", "طعن"].includes(att.category));
      });
      if (removedAppeals.length) {
        const auditPhrase = `إشعار: أُغلقت ${removedAppeals.length} طعون مرتبطة بالجمعية بعد اعتماد محضرها، وأزيلت ملفاتها التشغيلية.`;
        window.state.auditLogs = window.state.auditLogs.filter(log => !(log.wilaya === r.wilaya && String(log.action || "").match(/طعن|ترشح/) && String(log.details || "").includes(r.assocName)));
        S.logAudit("إشعار طعن بعد اعتماد الجمعية", r.assocName, r.wilaya, auditPhrase);
      }
    }

    M.sendMail(
      `اعتماد وتأشير رسمي لمحضر الجمعية العامة — ${r.assocName} (${visa})`,
      {
        wilaya: r.wilaya,
        officeLabel: "المفتشية الولائية",
        intro: `تُعلمكم المفتشية الولائية بالاعتماد النهائي والأرشفة الدائمة لمحضر الجمعية العامة (${U.gaType(r.type)}) لـ ${r.assocName}:`,
        details: [
          ["رقم التأشيرة", visa],
          ["تاريخ التأشير", U.formatArabicDate(visaDate)],
          ["الخلاصة", r.summary || "—"],
          ["بيانات التحقق (QR)", qrPayload]
        ]
      },
      { ...assoc, wilaya: r.wilaya, routeKind: "association" },
      "PV_ACCREDITED"
    );
    S.notify("اعتماد وأرشفة محضر رسمي", `${r.assocName} — تأشيرة ${visa}. تم توليد رمز QR والرفع للوزارة.`, r.assocId);
    S.logAudit("اعتماد المفتشية وأرشفة المحضر", `${r.assocName} — تأشيرة ${visa}`, r.wilaya);
    await S.saveState({ clubId: r.assocId, dossierId: dossier?.id || "", governance: true, archive: true, files: true, audit: true });

    window.UI.closeModal();
    window.App.render();
    window.UI.toast(`تم الاعتماد بالتأشيرة ${visa} وتوليد رمز QR والأرشفة الدائمة.`, "ok");
  }

  function switchPvSection(mode) {
    document.querySelectorAll(".pv-tab-btn").forEach(btn => {
      const active = btn.dataset.pvTab === mode;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll(".pv-section").forEach(sec => {
      const show = mode === "all" || sec.dataset.pvSec === mode;
      sec.classList.toggle("hidden", !show);
    });
  }

  function printPV(mode) {
    const stamp = U.$("pvPrintAttribution");
    if (stamp) stamp.textContent = stamp.dataset.printLabel;
    document.body.classList.remove("pv-print-doc", "pv-print-all");
    document.body.classList.add(mode === "all" ? "pv-print-all" : "pv-print-doc");
    const clearPrintMode = () => document.body.classList.remove("pv-print-doc", "pv-print-all");
    window.addEventListener("afterprint", clearPrintMode, { once: true });
    window.print();
    window.setTimeout(clearPrintMode, 1000);
  }

  function verifyVoteCode(pvId, codeInput) {
    const out = U.$("pvVoteVerifyResult");
    if (!out) return;
    const q = String(codeInput || "").trim().toUpperCase();
    if (!q) {
      out.innerHTML = "";
      return;
    }
    const r = window.state.results.find(x => x.id === pvId) || window.state.archive.find(x => x.id === pvId);
    const d = r && (window.state.dossiers.find(x => x.id === r.dossierId) || window.state.dossiers.find(x => x.assocId === r.assocId));
    const list = (r?.voteCodesSheet && r.voteCodesSheet.length) ? r.voteCodesSheet : (d?.voteCodesSheet || []);
    const match = list.find(v => String(v.voteCode || "").toUpperCase() === q);
    if (!match) {
      out.innerHTML = `<div class="alert alert-danger" style="margin-top:8px"><i class="fas fa-circle-xmark"></i> كود التصويت <code class="ltr">${U.esc(q)}</code> غير موجود في سجل هذا المحضر.</div>`;
      return;
    }
    const choicesHtml = Object.entries(match.choices || {})
      .map(([k, val]) => `<li><b>${U.esc(k)}:</b> ${U.badge(val, val === "نعم" ? "ok" : val === "لا" ? "danger" : "info")}</li>`)
      .join("");
    out.innerHTML = `<div class="alert alert-ok" style="margin-top:8px">
      <i class="fas fa-circle-check"></i> <b>تم التحقق من الكود <code class="ltr">${U.esc(match.voteCode)}</code></b> (${U.esc(match.method || "تصويت إلكتروني")} — ${U.esc(match.recordedAt || "—")}):
      <ul style="padding-right:18px;margin-top:6px">${choicesHtml}</ul>
    </div>`;
  }

  function viewPV(id) {
    const r = window.state.results.find(x => x.id === id) || window.state.archive.find(x => x.id === id);
    if (!r) return;
    const dossier = window.state.dossiers.find(d => d.id === r.dossierId) || window.state.dossiers.find(d => d.assocId === r.assocId);
    const assoc = findA(r.assocId);
    const noQuorumReport = r.documentKind === "NO_QUORUM";
    const qrHtml = U.renderQrHtml(r);
    const isEmailSource = r.source === "EMAIL" || dossier?.source === "EMAIL";
    const printAttribution = isEmailSource
      ? "مرسلة من طرف المفتشية الولائية"
      : `جهة الطباعة: ${U.roleLabel(window.currentUser?.role, window.currentUser?.wilaya) || "مستخدم المنصة"}`;

    const gaTitleWord = r.type === "AGE" ? "الانتخابية" : r.type === "AGEx" ? "الاستثنائية" : "العادية";
    const fiscalYear = r.fiscalYear || String(r.heldAt || dossier?.submittedAt || U.today()).slice(0, 4);
    const heldAt = r.heldAt || dossier?.submittedAt || "—";
    const formattedHeldAt = U.formatArabicDate(heldAt);
    const startTime = r.startTime || dossier?.time || "16:00";
    const endTime = r.endTime || "19:00";
    const repName = r.repName || dossier?.repName || "ممثل مديرية الشباب والرياضة";
    const presentCount = r.presentCount || 0;
    const membersList = dossier?.members || [];
    const totalVotingCount = r.totalVotingCount || membersList.filter(m => m.category !== "NON_VOTING").length || presentCount;
    const unpaidCount = r.unpaidCount ?? membersList.filter(m => m.category !== "NON_VOTING" && !m.paid).length;
    const proxyCount = Number(r.proxyCount ?? r.proxies ?? dossier?.proxyCount ?? 0);
    const wilayaFull = U.wName(r.wilaya);
    const wilayaOnly = String(wilayaFull || "").replace(/^\d{2}\s*/, "").trim() || wilayaFull;
    const openerName = r.presidentName || membersList.find(m => m.position === "رئيس الجمعية")?.name || "رئيس النادي";
    const openingNote = U.maskSensitiveText(r.openingNote || (noQuorumReport ? "تعذر افتتاح المداولات لعدم اكتمال النصاب القانوني." : `افتتحت الجلسة من طرف السيد: ${openerName} مرحّباً بالحضور ومذكّراً بجدول الأعمال المتمثل في:`));
    const agendaList = (r.agenda && r.agenda.length) ? r.agenda : (dossier?.agenda || []);
    const voteItems = (r.voteItems && r.voteItems.length) ? r.voteItems : (dossier?.voteItems || []);
    const votingMethod = r.votingMethod || (r.type === "AGE" ? "الاقتراع السري" : "التصويت بالرمز الإلكتروني");

    const attendanceSource = (r.attendanceSheet && r.attendanceSheet.length)
      ? r.attendanceSheet
      : (dossier?.attendanceSheet && dossier.attendanceSheet.length)
        ? dossier.attendanceSheet
        : membersList.map((m, idx) => ({
            num: String(idx + 1).padStart(2, "0"),
            name: m.name,
            position: m.position,
            idNumber: m.nin,
            signed: true
          }));
    const attendanceRows = attendanceSource.map((row, index) => ({ ...row, paid: row.paid ?? membersList[index]?.paid }));

    const voteCodes = (r.voteCodesSheet && r.voteCodesSheet.length)
      ? r.voteCodesSheet
      : (dossier?.voteCodesSheet || []);

    const extraHtml = Array.isArray(r.extraFiles) && r.extraFiles.length
      ? `<div style="margin-top:10px" class="no-print"><b>ملفات تدقيق إضافية:</b> ${r.extraFiles.map(ef => `<button type="button" class="btn btn-sm" onclick="AT_MAIL.openFile('${U.esc(ef.id)}')">${U.esc(ef.name)}</button>`).join(" ")}</div>`
      : "";

    const agendaHtml = noQuorumReport ? "" : agendaList.length
      ? `<ul class="pv-doc-list">${agendaList.map(item => `<li>- ${U.esc(U.maskSensitiveText(item))}.</li>`).join("")}</ul>`
      : `<p class="small muted">لم تُدرج نقاط جدول أعمال.</p>`;

    const votesTextHtml = noQuorumReport ? "" : voteItems.length
      ? voteItems.map((v, idx) => {
          const prefix = idx === 0 ? "<b>بداية</b> تم عرض" : "<b>ثم</b> تم عرض";
          const yesN = Number(v.yes || 0);
          const noN = Number(v.no || 0);
          const absN = Number(v.abstain || 0);
          const absTxt = absN > 0 ? `، ${absN} ممتنع` : "";
          const isUnanimous = (v.unanimous && noN === 0) || (yesN > 0 && noN === 0 && absN === 0);
          const outcomeText = isUnanimous
            ? `وتمت المصادقة عليه <b>بالإجماع</b> (${yesN} نعم، 0 لا)`
            : yesN > noN
              ? `وتمت المصادقة عليه <b>بالأغلبية</b> (${yesN} نعم، ${noN} لا${absTxt})`
              : noN > yesN
                ? `ورُفض بأغلبية أصوات لا (${yesN} نعم، ${noN} لا${absTxt})`
                : `ولم تتحقق أغلبية تتجاوز 50٪ (${yesN} نعم، ${noN} لا${absTxt})`;
          return `<p class="pv-doc-para">${prefix} <b>${U.esc(U.maskSensitiveText(v.title))}</b> على الحضور ومناقشتها، ${outcomeText}. ${U.esc(U.maskSensitiveText(v.excludeExecNote || ""))}</p>`;
        }).join("")
      : `<p class="pv-doc-para">${U.esc(U.maskSensitiveText(r.summary || ""))}</p>`;

    const attTableRows = attendanceRows.map(row => `
      <tr>
        <td class="pv-att-num">${U.esc(row.num || "")}</td>
        <td>${U.esc(row.name || "")}</td>
        <td>${U.esc(row.position || "")}</td>
        <td>${row.category === "NON_VOTING" ? "حضور دون تصويت" : row.paid ? "مسدد — يحق له التصويت" : "غير مسدد — حضور فقط"}</td>
        <td class="ltr">${U.esc(U.maskNin(row.idNumber))}</td>
        <td class="pv-att-sign">${row.signed ? '<span class="small muted">حاضر / موقّع</span>' : ""}</td>
      </tr>
    `).join("");

    const voteCodesRows = voteCodes.map(vc => {
      const summaryChoices = Object.entries(vc.choices || {})
        .map(([k, val]) => `<span class="pv-choice-chip">${U.esc(k)}: <b>${U.esc(val)}</b></span>`)
        .join(" ");
      return `<tr>
        <td><code class="vote-code-pill ltr">${U.esc(vc.voteCode)}</code></td>
        <td>${U.esc(vc.method || "تصويت إلكتروني")}</td>
        <td class="ltr small">${U.esc(vc.recordedAt || "—")}</td>
        <td><div class="pv-choices-wrap">${summaryChoices || "—"}</div></td>
      </tr>`;
    }).join("");

    window.UI.openModal(
      `${noQuorumReport ? "محضر إثبات عدم اكتمال النصاب" : "محضر الجمعية العامة الرسمي"} — ${r.assocName}`,
      `<div class="tabs no-print" role="tablist" aria-label="أقسام المحضر الرسمي">
        <button type="button" role="tab" aria-selected="true" class="tab-btn pv-tab-btn active" data-pv-tab="doc" onclick="AT_FLOWS.switchPvSection('doc')"><i class="fas fa-file-contract"></i> نموذج المحضر الرسمي</button>
        <button type="button" role="tab" aria-selected="false" class="tab-btn pv-tab-btn" data-pv-tab="attendance" onclick="AT_FLOWS.switchPvSection('attendance')"><i class="fas fa-table"></i> بطاقة إمضاء الحضور (${attendanceRows.length})</button>
        <button type="button" role="tab" aria-selected="false" class="tab-btn pv-tab-btn" data-pv-tab="votecodes" onclick="AT_FLOWS.switchPvSection('votecodes')"><i class="fas fa-shield-check"></i> أكواد التصويت (${voteCodes.length})</button>
        <button type="button" role="tab" aria-selected="false" class="tab-btn pv-tab-btn" data-pv-tab="all" onclick="AT_FLOWS.switchPvSection('all')"><i class="fas fa-layer-group"></i> عرض الكل</button>
      </div>

      <div id="pv">
        <!-- 1) نموذج المحضر الرسمي -->
        <section class="pv-section pv-doc-paper" data-pv-sec="doc">
          <div class="pv-header-grid">
            <div style="flex:1">
              <div class="pv-official-header">
                <div>الجمهورية الجزائرية الديمقراطية الشعبية</div>
                <div>وزارة الرياضة</div>
                <div>ولاية ${U.esc(wilayaOnly)}</div>
                <div>مديرية الشباب والرياضة</div>
              </div>
              <div class="small muted">اعتماد رقم: <span class="ltr">${U.esc(assoc?.accreditation || "—")}</span></div>
              <h2 class="pv-doc-title">${noQuorumReport ? "محضر إثبات عدم اكتمال النصاب" : `محضر الجمعية العامة ${gaTitleWord}`} لسنة ${U.esc(fiscalYear)}</h2>
              <div class="pv-doc-club">${U.esc(r.assocName)}</div>
            </div>
            <div class="pv-qr-stack">
              ${qrHtml}
              <div id="pvPrintAttribution" class="pv-print-attribution" data-print-label="${U.esc(U.maskSensitiveText(printAttribution))}">${U.esc(U.maskSensitiveText(printAttribution))}</div>
            </div>
          </div>

          ${noQuorumReport ? `<p class="pv-doc-para">اجتمعت الجمعية العامة ${gaTitleWord} يوم: <b>${U.esc(formattedHeldAt)}</b> في <b>${U.esc(r.place || "مقر النادي")}</b>. حضر ${presentCount} من المصوتين المسددين، والنصاب المطلوب ${r.quorumRequired}. غير المسددين يسمح لهم بالحضور دون احتسابهم أو منحهم حق التصويت.</p><p class="pv-doc-para">${U.esc(U.maskSensitiveText(r.summary || openingNote))}</p>` : `<p class="pv-doc-para">
            انعقدت الجمعية العامة ${gaTitleWord} للنادي المذكور أعلاه يوم: <b>${U.esc(formattedHeldAt)}</b> على الساعة: <b class="ltr">${U.esc(startTime)}</b>
            بــ: <b>${U.esc(r.place || "مقر النادي")}</b> بحضور ممثل مديرية الشباب والرياضة السيد: <b>${U.esc(repName)}</b>.
          </p>

          <p class="pv-doc-para">
            وبعد اكتمال النصاب القانوني بحضور <b>${presentCount}</b> من أصل <b>${totalVotingCount}</b> من الجمعية العامة${unpaidCount > 0 ? ` منهم <b>${unpaidCount}</b> غير مسددين` : ""}${proxyCount > 0 ? ` مع تسجيل <b>${proxyCount}</b> وكالة` : ""}،
            ${U.esc(openingNote)}
          </p>`}

          ${agendaHtml}

          <div class="pv-doc-votes-block">
            ${votesTextHtml}
          </div>

          ${noQuorumReport ? "" : `<p class="pv-doc-para">وقد تمت العملية الانتخابية / التصويتية عن طريق <b>${U.esc(votingMethod)}</b>.</p><p class="pv-doc-close">رفعت الجلسة في تمام الساعة <b class="ltr">${U.esc(endTime)}</b>.</p>`}

          <div class="pv-doc-meta-box">
            <dl class="kv">
              <dt>تأشيرة المفتشية</dt><dd class="ltr"><b>${U.esc(r.inspectionVisa || "قيد التدقيق")}</b></dd>
              <dt>تاريخ التأشير والاعتماد</dt><dd>${U.esc(r.visaDate || r.accreditedAt || "—")}</dd>
              <dt>الاشتراك السنوي المحدد</dt><dd>${U.esc(r.subscriptionFee || "—")} دج</dd>
              ${r.presidentName ? `<dt>رئيس النادي</dt><dd>${U.esc(r.presidentName)} (<span class="ltr">${U.esc(U.maskNin(r.presidentNin))}</span>)</dd>` : ""}
              ${r.inspectionNote ? `<dt>ملاحظات المفتشية</dt><dd>${U.esc(U.maskSensitiveText(r.inspectionNote))}</dd>` : ""}
            </dl>
          </div>
          ${extraHtml}
        </section>

        <!-- 2) بطاقة إمضاء الحضور (شكل الملف الأول) -->
        <section class="pv-section pv-doc-paper pv-page-break hidden" data-pv-sec="attendance">
          <div class="pv-att-header">
            <span class="pv-att-badge">بطاقة إمضاء الحضور</span>
            <div class="small muted" style="margin-top:6px">${U.esc(r.assocName)} — ${U.esc(heldAt)}</div>
          </div>
          <div class="table-wrap">
            <table class="pv-att-table">
              <thead>
                <tr>
                  <th style="width:60px">الرقم</th>
                  <th>الاسم و اللقب</th>
                  <th>الصفة في النادي</th>
                  <th>حالة الاشتراك والتصويت</th>
                  <th>رقم بطاقة الهوية</th>
                  <th style="width:140px">الإمضاء</th>
                </tr>
              </thead>
              <tbody>
                ${attTableRows || `<tr><td colspan="6" class="empty">لا توجد قائمة حضور مسجلة.</td></tr>`}
              </tbody>
            </table>
          </div>
          <div class="pv-att-footer">يتبع ⇦</div>
        </section>

        <!-- 3) نموذج أكواد التحقق من التصويت (مرسل من تطبيق الجمعية) -->
        <section class="pv-section pv-doc-paper pv-page-break hidden" data-pv-sec="votecodes">
          <h3 style="margin-bottom:6px"><i class="fas fa-shield-check"></i> سجل أكواد التصويت للتحقق الفردي (مرسل من تطبيق الجمعية)</h3>
          <p class="small muted" style="margin-bottom:10px">يُرفق هذا النموذج آلياً من تطبيق الجمعية ليتأكد كل عضو من احتساب نتيجة تصويته عبر إدخال كود التصويت الخاص به دون كشف هويته.</p>
          <div class="toolbar no-print">
            <input class="form-input ltr" id="pvVoteCodeInput" aria-label="أدخل كود التصويت للتحقق" placeholder="أدخل كود التصويت للتحقق (مثال: VT-...)" oninput="AT_FLOWS.verifyVoteCode('${U.esc(r.id)}', this.value)">
          </div>
          <div id="pvVoteVerifyResult"></div>
          ${voteCodes.length
            ? `<div class="table-wrap" style="margin-top:8px">
                <table class="pv-att-table">
                  <thead>
                    <tr>
                      <th>كود التصويت</th>
                      <th>طريقة التصويت</th>
                      <th>التوقيت</th>
                      <th>الاختيارات المسجلة</th>
                    </tr>
                  </thead>
                  <tbody>${voteCodesRows}</tbody>
                </table>
              </div>`
            : `<div class="empty">لم تصل أكواد تصويت مرفقة من تطبيق الجمعية لهذا المحضر بعد.</div>`}
        </section>
      </div>

      <div class="modal-actions no-print">
        <button type="button" class="btn btn-primary" onclick="AT_FLOWS.printPV('doc')"><i class="fas fa-print"></i> طباعة المحضر فقط</button>
        <button type="button" class="btn" onclick="AT_FLOWS.printPV('all')"><i class="fas fa-paperclip"></i> طباعة المحضر والمرفقات</button>
        <button type="button" class="btn" onclick="UI.closeModal()">إغلاق</button>
      </div>`,
      true
    );
  }

  /* ------------ 6. الجهات والممثلون والإشعارات ------------ */
  async function registerRepresentative() {
    if (!P.hasPerm("rep.register")) return window.UI.toast("غير مخوّل لتسجيل ممثل.", "err");
    const isNat = window.App.isNat();
    const fields = [];
    if (isNat) {
      fields.push({ id: "w", label: "الولاية", type: "select", options: U.getWilayasList().map(w => [w.slice(0, 2), w]), required: true, value: "" });
    }
    fields.push(
      { id: "name", label: "الاسم واللقب", required: true },
      { id: "nin", label: "رقم التعريف الوطني (NIN)", required: true },
      { id: "grade", label: "الرتبة / الصفة", value: "مفتش شباب ورياضة", required: true },
      { id: "phone", label: "رقم الهاتف", type: "tel", required: true },
      { id: "email", label: "البريد الإلكتروني", type: "email", required: true },
      { id: "address", label: "بلدية الإقامة (العنوان)", required: true }
    );
    const v = await window.UI.formModal({
      title: "تسجيل ممثل مديرية جديد",
      ok: "تسجيل الممثل",
      fields
    });
    if (!v) return;
    const w = isNat ? U.wCode(v.w) : window.currentUser.wilaya;
    const id = U.uid("REP");
    const accessCode = `REP-${w}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const rep = {
      id, wilaya: w, fullName: v.name, nin: v.nin, grade: v.grade, phone: v.phone, address: v.address,
      email: v.email, status: "APPROVED", approvedAt: U.today(),
      approvedBy: window.currentUser.name, accessCode
    };
    window.state.representatives.unshift(rep);
    window.state.accounts.push({
      username: `REP-${w}-${id}`, code: accessCode, role: "REP", wilaya: w, name: v.name, entityId: id
    });
    M.sendMail(
      `اعتمادكم كممثل لمديرية الشباب والرياضة — ${U.wName(w)}`,
      {
        wilaya: w,
        greeting: `السيد(ة) ${v.name}${v.grade ? ` (${v.grade})` : ""}، تحية طيبة وبعد،`,
        intro: "نُعلمكم بتسجيلكم واعتمادكم رسمياً كممثل لمديرية الشباب والرياضة لمتابعة الجمعيات العامة.",
        details: [
          ["الاسم الكامل", v.name],
          ["الرتبة / الصفة", v.grade || "—"],
          ["رمز الدخول لتطبيق الممثلين", accessCode]
        ],
        footerNote: "يُرجى الاحتفاظ بهذا الرمز وسريته للدخول إلى التطبيق المرافق واستلام مهامكم."
      },
      { ...rep, routeKind: "representative" },
      "REP_APPROVED"
    );
    S.logAudit("تسجيل ممثل مديرية", `${v.name} — ${U.wName(w)}`, w);
    await S.saveState({ wilaya: w, governance: true, audit: true });
    window.App.render();
    window.UI.openModal("تم تسجيل الممثل بنجاح", `<div class="alert alert-ok">الممثل: <b>${U.esc(v.name)}</b><br>تم إرسال رمز التطبيق إلى البريد المسجل.</div>`);
  }

  async function approveRepresentativeRequest(id) {
    if (!P.hasPerm("rep.register")) return window.UI.toast("غير مخوّل لاعتماد طلبات الممثلين.", "err");
    const rep = window.state.representatives.find(x => x.id === id && x.status === "PENDING");
    if (!rep) return;
    const v = await window.UI.formModal({
      title: `اعتماد ممثل المديرية — ${rep.fullName}`,
      desc: `سيُفعّل حساب الممثل ويُرسل رمز التطبيق إلى ${rep.email || "البريد المسجل"}.`,
      ok: "اعتماد وإرسال الرمز",
      fields: [{ id: "confirm", label: "التأكيد", type: "checkbox", checkLabel: "أوافق على اعتماد هذا الممثل", value: false }]
    });
    if (!v?.confirm) return;
    rep.status = "APPROVED";
    rep.approvedAt = U.today();
    rep.approvedBy = window.currentUser.name;
    rep.accessCode = `REP-${rep.wilaya}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const existingAccount = window.state.accounts.find(a => a.entityId === rep.id || a.role === "REP" && a.wilaya === rep.wilaya && a.name === rep.fullName);
    if (existingAccount) {
      existingAccount.code = rep.accessCode;
      existingAccount.name = rep.fullName;
      existingAccount.entityId = rep.id;
    } else {
      window.state.accounts.push({ username: `REP-${rep.wilaya}-${rep.id}`, code: rep.accessCode, role: "REP", wilaya: rep.wilaya, name: rep.fullName, entityId: rep.id });
    }
    S.logAudit("اعتماد ممثل مديرية", `${rep.fullName} — ${U.wName(rep.wilaya)}`, rep.wilaya);
    await S.saveState({ wilaya: rep.wilaya, governance: true, audit: true });
    const mailResult = await M.sendMail(
      `اعتمادكم كممثل لمديرية الشباب والرياضة — ${U.wName(rep.wilaya)}`,
      {
        wilaya: rep.wilaya,
        greeting: `السيد(ة) ${rep.fullName}${rep.grade ? ` (${rep.grade})` : ""}، تحية طيبة وبعد،`,
        intro: "نُعلمكم باعتماد طلب تسجيلكم رسمياً كممثل لمديرية الشباب والرياضة.",
        details: [
          ["الاسم الكامل", rep.fullName],
          ["الرتبة / الصفة", rep.grade || "—"],
          ["رمز الدخول لتطبيق الممثلين", rep.accessCode]
        ],
        footerNote: "يُرجى الاحتفاظ بهذا الرمز وسريته للدخول إلى التطبيق المرافق واستلام مهامكم."
      },
      { ...rep, routeKind: "representative" },
      "REP_APPROVED"
    );
    window.App.render();
    window.UI.toast(mailResult?.ok ? "تم اعتماد الممثل وإرسال رمز الدخول." : "تم اعتماد الممثل، لكن تعذر تأكيد إرسال البريد الإلكتروني.", mailResult?.ok ? "ok" : "warn");
  }

  async function rejectRepresentativeRequest(id) {
    if (!P.hasPerm("rep.register")) return window.UI.toast("غير مخوّل للبت في طلبات الممثلين.", "err");
    const rep = window.state.representatives.find(x => x.id === id && x.status === "PENDING");
    if (!rep) return;
    const v = await window.UI.formModal({
      title: `رفض طلب ممثل — ${rep.fullName}`,
      desc: "يُحفظ التعليل في سجل الطلب ويُرسل إلى مقدم الطلب.",
      ok: "رفض الطلب",
      fields: [{ id: "reason", label: "تعليل الرفض", type: "textarea", required: true }]
    });
    const reason = String(v?.reason || "").trim();
    if (!reason) return;
    rep.status = "REJECTED";
    rep.decisionNote = reason;
    rep.rejectedAt = U.today();
    rep.rejectedBy = window.currentUser.name;
    window.state.accounts = window.state.accounts.filter(a => a.entityId !== rep.id);
    S.logAudit("رفض طلب ممثل مديرية", `${rep.fullName}: ${reason}`, rep.wilaya);
    await S.saveState({ wilaya: rep.wilaya, governance: true, audit: true });
    const mailResult = await M.sendMail(
      "نتيجة طلب التسجيل كممثل للمديرية",
      {
        wilaya: rep.wilaya,
        greeting: `السيد(ة) ${rep.fullName}، تحية طيبة وبعد،`,
        intro: "نأسف لإبلاغكم بعدم قبول طلب تسجيلكم كممثل لمديرية الشباب والرياضة.",
        details: [
          ["الاسم الكامل", rep.fullName],
          ["التعليل", reason]
        ]
      },
      { ...rep, routeKind: "representative" },
      "REP_REJECTED"
    );
    window.App.render();
    window.UI.toast(mailResult?.ok ? "تم حفظ قرار الرفض وإبلاغ مقدم الطلب." : "تم حفظ قرار الرفض، لكن تعذر تأكيد إرسال البريد الإلكتروني.", mailResult?.ok ? "ok" : "warn");
  }

  async function registerEntity() {
    if (!P.hasPerm("entities.manage")) return window.UI.toast("إنشاء المديريات والحسابات صلاحية الإدارة المركزية.", "err");
    const v = await window.UI.formModal({
      title: "إنشاء وتوليد حساب جهة إدارية أو رقابية",
      desc: "يُنشأ الحساب ويُرسل رمز الدخول السري إلى البريد الإلكتروني المعتمد.",
      ok: "إنشاء وإرسال البيانات",
      fields: [
        { id: "t", label: "نوع الجهة", type: "select", options: Object.entries(window.AT_CONST.ENTITY_TYPES).map(([k, x]) => [k, x.label]) },
        { id: "w", label: "الولاية", type: "select", options: U.getWilayasList().map(w => [w.slice(0, 2), w]), required: true },
        { id: "n", label: "اسم الجهة / المسؤول", required: true },
        { id: "e", label: "البريد الإلكتروني للجهة", type: "email", required: true }
      ]
    });
    if (!v) return;
    const T = window.AT_CONST.ENTITY_TYPES[v.t];
    const w = U.wCode(v.w);
    if (!window.state.directorates.some(d => d.wilaya === w)) {
      window.state.directorates.push({ id: `DIR-${w}`, wilaya: w, name: U.wName(w).slice(3) || w, email: v.e });
    }
    let username = `${T.prefix}-${w}${v.t === "BUREAU" ? "-BUREAU" : v.t === "DIRECTORATE" ? "-DIRECTOR" : ""}`;
    let k = 2;
    const base = username;
    while (window.state.accounts.some(a => a.username === username)) username = `${base}-${k++}`;
    const code = U.genCode(`${T.prefix}-${w}`);
    const id = U.uid("ENT");

    window.state.entities.push({ id, type: v.t, wilaya: w, name: v.n, email: v.e, username, code, active: true, createdAt: U.today() });
    window.state.accounts.push({ username, code, role: T.role, wilaya: w, name: v.n, entityId: id });
    S.logAudit("تسجيل جهة ولائية", `${T.label}: ${v.n} (${U.wName(w)})`, w);
    M.sendMail(
      `تفعيل حساب ${T.label} في AssociaTech-DZ`,
      {
        wilaya: w,
        officeLabel: "الإدارة المركزية — وزارة الرياضة",
        intro: "تم إنشاء وتفعيل حساب الجهة الإدارية / الرقابية في منصة AssociaTech-DZ:",
        details: [
          ["الجهة", v.n],
          ["نوع الحساب", T.label],
          ["الولاية", U.wName(w)],
          ["اسم المستخدم", username],
          ["رمز الدخول السري", code]
        ]
      },
      { email: v.e, wilaya: w, forceEmail: true, routeKind: "representative" },
      "ENTITY_REGISTERED"
    );
    await S.saveState({ wilaya: "00", governance: true, audit: true });
    window.App.render();
    window.UI.openModal(
      "تم إنشاء الحساب وإرسال البيانات",
      `<div class="alert alert-ok">اسم المستخدم: <b class="ltr">${U.esc(username)}</b><br>تم إخفاء رمز الدخول وإرساله إلى البريد المسجل للجهة.</div>
       <p class="small muted">البريد المسجل: <b class="ltr">${U.esc(v.e)}</b></p>`
    );
  }

  async function toggleEntity(id) {
    if (!P.hasPerm("entities.manage")) return;
    const e = window.state.entities.find(x => x.id === id);
    if (!e) return;
    e.active = e.active === false;
    S.logAudit("تغيير حالة جهة", `${e.name}: ${e.active ? "تفعيل" : "إيقاف"}`, e.wilaya);
    await S.saveState({ wilaya: "00", governance: true, audit: true });
    window.App.render();
  }

  async function regenEntity(id) {
    if (!P.hasPerm("entities.manage")) return;
    const e = window.state.entities.find(x => x.id === id);
    if (!e) return;
    e.code = U.genCode(`${window.AT_CONST.ENTITY_TYPES[e.type].prefix}-${e.wilaya}`);
    window.state.accounts.filter(a => a.entityId === id).forEach(a => { a.code = e.code; });
    S.logAudit("تجديد رمز جهة", e.name, e.wilaya);
    M.sendMail(
      `تجديد رمز الدخول — ${e.name}`,
      {
        wilaya: e.wilaya,
        officeLabel: "الإدارة المركزية — وزارة الرياضة",
        intro: "تم تجديد رمز الدخول السري الخاص بحسابكم وإلغاء الرمز السابق:",
        details: [
          ["الجهة", e.name],
          ["رمز الدخول الجديد", e.code]
        ]
      },
      { email: e.email, wilaya: e.wilaya, forceEmail: true, routeKind: "representative" },
      "ENTITY_CODE_REGEN"
    );
    await S.saveState({ wilaya: "00", governance: true, audit: true });
    window.App.render();
    window.UI.toast(`تم توليد رمز جديد وإرساله إلى البريد المسجل للجهة: ${e.email}`, "ok");
  }

  async function regenRepresentative(id) {
    if (!P.hasPerm("entities.manage")) return window.UI.toast("توليد رموز الممثلين من صلاحية الإدارة المركزية.", "err");
    const rep = window.state.representatives.find(x => x.id === id && x.status === "APPROVED");
    if (!rep) return;
    rep.accessCode = `REP-${rep.wilaya}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const repAccounts = window.state.accounts.filter(a => a.entityId === rep.id || a.role === "REP" && a.wilaya === rep.wilaya && a.name === rep.fullName);
    if (repAccounts.length) repAccounts.forEach(a => { a.code = rep.accessCode; });
    else window.state.accounts.push({ username: `REP-${rep.wilaya}-${rep.id}`, code: rep.accessCode, role: "REP", wilaya: rep.wilaya, name: rep.fullName, entityId: rep.id });
    M.sendMail(
      "تجديد رمز الدخول لتطبيق الممثلين",
      {
        wilaya: rep.wilaya,
        greeting: `السيد(ة) ${rep.fullName}، تحية طيبة وبعد،`,
        intro: "تم تجديد رمز الدخول الخاص بكم للتطبيق المرافق وإلغاء الرمز السابق:",
        details: [
          ["الممثل", rep.fullName],
          ["رمز الدخول الجديد", rep.accessCode]
        ]
      },
      { email: rep.email, wilaya: rep.wilaya, forceEmail: true, routeKind: "representative" },
      "REP_CODE_REGEN"
    );
    S.logAudit("تجديد رمز ممثل", `${rep.fullName} — ${U.wName(rep.wilaya)}`, rep.wilaya);
    await S.saveState({ wilaya: "00", governance: true, audit: true });
    window.App.render();
    window.UI.toast(`تم توليد رمز جديد وإرساله إلى البريد المسجل للممثل: ${rep.email}`, "ok");
  }

  function noticeTargets(category) {
    if (["DJS-DIRECTOR", "INSPECTION", "DJS-BUREAU"].includes(window.App.role()) && !window.App.isNat()) {
      return window.App.vis(window.state.associations).filter(a => a.wilaya === window.currentUser.wilaya);
    }
    const typeByRole = { "DJS-DIRECTOR": "DIRECTORATE", INSPECTION: "INSPECTION", "DJS-BUREAU": "BUREAU" };
    const byWilaya = new Map();
    window.state.entities.filter(e => e.type === typeByRole[category] && e.active !== false)
      .sort((a, b) => Number(a.wilaya) - Number(b.wilaya))
      .forEach(e => { if (!byWilaya.has(String(e.wilaya))) byWilaya.set(String(e.wilaya), e); });
    return [...byWilaya.values()];
  }

  function refreshNoticeRecipients() {
    const category = U.$("noticeCategory")?.value;
    const targetBox = U.$("noticeRecipients");
    if (!targetBox) return;
    const list = noticeTargets(category);
    const query = (U.$("noticeSearch")?.value || "").trim().toLowerCase();
    const filtered = list.filter(x => !query || `${x.name || x.fullName} ${U.wName(x.wilaya)}`.toLowerCase().includes(query));
    const allChecked = filtered.length > 0 && filtered.every(x => noticeSelection.has(x.id));
    targetBox.innerHTML = `<label class="doc-check-item"><input type="checkbox" ${allChecked ? "checked" : ""} onchange="AT_FLOWS.selectAllNoticeRecipients(this.checked)"><span>تحديد كل النتائج (${filtered.length})</span></label>`
      + (filtered.length ? filtered.map(x => `<label class="doc-check-item"><input type="checkbox" value="${U.esc(x.id)}" ${noticeSelection.has(x.id) ? "checked" : ""} onchange="AT_FLOWS.toggleNoticeRecipient(this.value,this.checked)"><span><b>${U.esc(x.name || x.fullName)}</b> — ${U.esc(U.wName(x.wilaya))}</span></label>`).join("") : `<div class="small muted">لا توجد جهات مطابقة للبحث.</div>`);
    const selected = list.filter(x => noticeSelection.has(x.id));
    const routeKind = window.App.isNat() ? "representative" : "association";
    const emails = [...new Set(selected.map(x => M.effectiveMail({ email: x.email, forceEmail: true, routeKind })).filter(Boolean))];
    if (U.$("noticeEmails")) U.$("noticeEmails").value = emails.join("; ");
    if (U.$("noticeSelectionCount")) U.$("noticeSelectionCount").textContent = `${selected.length} جهة محددة`;
  }

  function toggleNoticeRecipient(id, checked) {
    if (checked) noticeSelection.add(id); else noticeSelection.delete(id);
    refreshNoticeRecipients();
  }

  function selectAllNoticeRecipients(checked) {
    const list = noticeTargets(U.$("noticeCategory")?.value);
    const query = (U.$("noticeSearch")?.value || "").trim().toLowerCase();
    list.filter(x => !query || `${x.name || x.fullName} ${U.wName(x.wilaya)}`.toLowerCase().includes(query)).forEach(x => {
      if (checked) noticeSelection.add(x.id); else noticeSelection.delete(x.id);
    });
    refreshNoticeRecipients();
  }

  async function sendNotice() {
    if (!P.hasPerm("notices.send")) return window.UI.toast("غير مخوّل لإرسال إشعارات.", "err");
    noticeSelection = new Set();
    const national = window.App.isNat();
    const categories = national
      ? [["DJS-DIRECTOR", "المدراء الولائيون"], ["INSPECTION", "المفتشيات"], ["DJS-BUREAU", "مكاتب الجمعيات"]]
      : [["ASSOCIATIONS", "الجمعيات المسجلة في ولايتك"]];
    window.UI.openModal("إرسال إشعار", `<form onsubmit="AT_FLOWS.submitNotice(event)">
      <div class="form-group"><label class="form-label" for="noticeCategory">الفئة المستقبلة</label><select id="noticeCategory" class="form-input" onchange="AT_FLOWS.changeNoticeCategory()">${categories.map(([v,l]) => `<option value="${U.esc(v)}">${U.esc(l)}</option>`).join("")}</select></div>
      <div class="form-group"><label class="form-label" for="noticeSearch">بحث بالاسم أو الولاية</label><input id="noticeSearch" class="form-input" oninput="AT_FLOWS.refreshNoticeRecipients()" placeholder="اكتب للبحث"></div>
      <div class="form-group"><label class="form-label">اختيار جهة واحدة أو أكثر أو الكل</label><div id="noticeRecipients" class="notice-recipient-list"></div><div id="noticeSelectionCount" class="small muted" style="margin-top:5px">0 جهة محددة</div></div>
      <div class="form-group"><label class="form-label" for="noticeEmails">البريد الذي سيستقبل الإشعار حسب إعداد التجربة</label><textarea id="noticeEmails" class="form-input" rows="3" readonly></textarea></div>
      <div class="form-group"><label class="form-label" for="noticeTitle">عنوان الإشعار</label><input id="noticeTitle" class="form-input" required></div>
      <div class="form-group"><label class="form-label" for="noticeBody">نص الإشعار</label><textarea id="noticeBody" class="form-input" required></textarea></div>
      <div class="modal-actions"><button class="btn btn-primary" type="submit">إرسال</button><button class="btn" type="button" onclick="UI.closeModal()">إلغاء</button></div>
    </form>`, true);
    refreshNoticeRecipients();
  }

  async function installDemoModel() {
    if (!P.hasPerm("settings.manage")) return window.UI.toast("تحميل النموذج التجريبي الموسع من صلاحية الإدارة المركزية.", "err");
    const v = await window.UI.formModal({
      title: "تحميل نموذج التجربة الموسع",
      desc: "سيُحفظ الوضع الحالي كنسخة احتياطية محلية قبل تحميل نموذج جديد يضم الولايات الـ69، جمعيات متعددة، ممثلين، محاضر مؤجلة ومحاضر عدم نصاب وترشحات وطعون. سيحل النموذج التجريبي محل البيانات الحالية في مساحة العمل.",
      ok: "حفظ النسخة وتحميل النموذج",
      fields: [{ id: "confirm", label: "التأكيد", type: "checkbox", checkLabel: "أوافق على استبدال بيانات مساحة العمل بالنموذج التجريبي الموسع", value: false }]
    });
    if (!v?.confirm) return;
    const backupKey = `${window.AT_CONFIG.localKey}_backup_${Date.now()}`;
    try {
      localStorage.setItem(backupKey, JSON.stringify(window.state));
    } catch {
      return window.UI.toast("تعذر حفظ نسخة احتياطية محلية من البيانات الحالية؛ لم يتم تحميل النموذج.", "err");
    }
    window.state = window.AT_SEED.build();
    window.state.meta = { ...window.state.meta, demoModel: true, createdAt: U.nowStr(), backupKey };
    await S.saveState({ governance: true, archive: true, files: true, audit: true });
    window.App.render();
    window.UI.toast(`تم تحميل النموذج التجريبي الموسع وحفظ نسخة سابقة باسم ${backupKey}.`, "ok");
  }

  async function restorePreviousModel() {
    if (!P.hasPerm("settings.manage")) return window.UI.toast("استعادة النسخة الاحتياطية من صلاحية الإدارة المركزية.", "err");
    const backupKey = window.state?.meta?.backupKey;
    const raw = backupKey && localStorage.getItem(backupKey);
    if (!raw) return window.UI.toast("لم نعثر على النسخة الاحتياطية المحلية.", "err");
    const v = await window.UI.formModal({
      title: "استعادة الوضع السابق",
      desc: "سيُحفظ نموذج التجربة الحالي كنسخة محلية ثانية، ثم تُستعاد البيانات السابقة.",
      ok: "حفظ التجربة واستعادة السابق",
      fields: [{ id: "confirm", label: "التأكيد", type: "checkbox", checkLabel: "أوافق على استعادة النسخة السابقة", value: false }]
    });
    if (!v?.confirm) return;
    try {
      localStorage.setItem(`${window.AT_CONFIG.localKey}_demo_backup_${Date.now()}`, JSON.stringify(window.state));
      window.state = JSON.parse(raw);
    } catch {
      return window.UI.toast("تعذر قراءة النسخة الاحتياطية؛ لم تتغير البيانات.", "err");
    }
    await S.saveState({ governance: true, archive: true, files: true, audit: true });
    window.App.render();
    window.UI.toast("تمت استعادة البيانات السابقة.", "ok");
  }

  function changeNoticeCategory() { noticeSelection = new Set(); refreshNoticeRecipients(); }

  async function submitNotice(event) {
    event.preventDefault();
    const category = U.$("noticeCategory")?.value;
    const selected = noticeTargets(category).filter(x => noticeSelection.has(x.id));
    const title = (U.$("noticeTitle")?.value || "").trim();
    const body = (U.$("noticeBody")?.value || "").trim();
    if (!selected.length || !title || !body) return window.UI.toast("حدد جهة مستقبلة واحدة على الأقل وأدخل العنوان والنص.", "err");
    const localAssoc = !window.App.isNat();
    const mailResults = [];
    const withoutEmail = selected.filter(x => !x.email).length;
    for (const recipient of selected) {
      const target = localAssoc ? `ASSOC:${recipient.id}` : `ROLE:${window.AT_CONST.ENTITY_TYPES[recipient.type]?.role}:W:${recipient.wilaya}`;
      S.notify(title, body, target);
      if (recipient.email) {
        const routeKind = localAssoc ? "association" : "representative";
        mailResults.push(M.sendMail(title, body, { email: recipient.email, forceEmail: true, routeKind }, "NOTICE"));
      }
    }
    S.logAudit("إرسال إشعارات مستهدفة", `${title} — عدد الجهات: ${selected.length}`, window.currentUser.wilaya);
    await S.saveState({ governance: true, audit: true });
    const mailStatus = await Promise.all(mailResults);
    window.UI.closeModal();
    window.App.render();
    const failures = mailStatus.filter(x => !x?.ok).length + withoutEmail;
    window.UI.toast(failures ? `حُفظ الإشعار وأُرسل إلى ${selected.length - failures} من ${selected.length} جهة؛ تعذر تأكيد ${failures} رسالة بسبب غياب البريد أو تعذر الإرسال.` : `أُرسل الإشعار إلى ${selected.length} جهة مستهدفة.`, failures ? "warn" : "ok");
  }

  return {
    createAssoc, setAssocStatus, regenCode, deleteAssoc, viewAssoc, viewAssocAdminFile,
    addMember, removeMember, togglePaid, importMembers,
    requestGA, approveGA, rescheduleGA, postponeGA, cancelGA, addAgenda, addDossierFiles, sendInvites, completeSession, viewDossier,
    addCand, decideCand, referCandAsAppeal, addAppeal, decideAppeal,
    openInspectionWorkbench, confirmAccreditation, viewPV, switchPvSection, printPV, verifyVoteCode,
    registerRepresentative, approveRepresentativeRequest, rejectRepresentativeRequest,
    registerEntity, toggleEntity, regenEntity, regenRepresentative,
    sendNotice, refreshNoticeRecipients, toggleNoticeRecipient, selectAllNoticeRecipients, changeNoticeCategory, submitNotice,
    installDemoModel, restorePreviousModel
  };
})();
