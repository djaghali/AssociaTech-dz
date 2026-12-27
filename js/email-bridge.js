/* ===================== جسر البريد الإلكتروني والملفات (ثنائي الاتجاه) ===================== */
window.AT_MAIL = (() => {
  const U = window.AT_UTILS;

  function settings() {
    return window.AT_PERMS.getSettings();
  }

  function effectiveMail(target) {
    const s = settings();
    const test = window.AT_CONFIG.testMailRouting;
    if (test?.enabled) {
      // In the demo, route to the four explicitly configured test inboxes even
      // when a workflow requests the entity's (often seeded) email address.
      const kind = target?.routeKind
        || (target?.type === "ASSOCIATION" || target?.assocId || String(target?.id || "").toUpperCase().startsWith("CLUB-") ? "association" : "")
        || (target?.role === "REP" || target?.role === "DJS-DIRECTOR" || target?.role === "DJS-BUREAU" || target?.role === "INSPECTION" || target?.type === "DIRECTORATE" || target?.type === "BUREAU" ? "representative" : "")
        || (target?.grade || target?.fullName ? "representative" : "");
      if (kind && test[kind]) return test[kind];
      if (target?.forceEmail && target?.email) return test.central || s.centralEmail || window.AT_CONFIG.centralEmail;
      return test.central || s.centralEmail || window.AT_CONFIG.centralEmail;
    }
    if (target?.forceEmail && target?.email) return target.email;
    return (s.mailMode === "perEntity" && target?.email) ? target.email : (s.centralEmail || window.AT_CONFIG.centralEmail);
  }

  /* إرسال صريح يتطلب استجابة JSON مؤكدة من Apps Script (بدون no-cors الوهمي) */
  async function bridgePost(payload) {
    const s = settings();
    const url = s.bridgeUrl || window.AT_CONFIG.bridgeUrl;
    if (!url) return { ok: false, confirmed: false, error: "BRIDGE_URL_MISSING" };

    const bodyPayload = {
      ...payload,
      key: s.bridgeKey || window.AT_CONFIG.bridgeKey,
      central: s.centralEmail || window.AT_CONFIG.centralEmail
    };

    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(bodyPayload)
      });
      if (!r.ok) {
        return { ok: false, confirmed: false, error: `HTTP_${r.status}` };
      }
      const j = await r.json();
      // The currently deployed Apps Script uses the older { status: "OK" }
      // response contract. Accept both contracts after the server confirms it
      // has completed sendEmail; otherwise valid messages remain queued and
      // retries create duplicates.
      if (!j || !(j.ok === true || j.status === "OK")) {
        return { ...(j || {}), ok: false, confirmed: false, error: j?.error || "BRIDGE_REJECTED" };
      }
      return { ...j, ok: true, confirmed: true };
    } catch (err) {
      return { ok: false, confirmed: false, error: err?.message || "NETWORK_OR_CORS_ERROR" };
    }
  }

  async function bridgeGet(params) {
    const s = settings();
    const url = s.bridgeUrl || window.AT_CONFIG.bridgeUrl;
    if (!url) throw new Error("BRIDGE_URL_MISSING");
    const q = new URLSearchParams({ ...params, key: s.bridgeKey || window.AT_CONFIG.bridgeKey });
    const r = await fetch(`${url}?${q}`);
    if (!r.ok) throw new Error(`HTTP_${r.status}`);
    return r.json();
  }

  function buildOfficialMail(spec) {
    const data = typeof spec === "string" ? { rawBody: spec } : (spec || {});
    const wRaw = data.wilaya && data.wilaya !== "00" ? U.wName(data.wilaya) : "";
    const wClean = wRaw ? String(wRaw).replace(/^\d{2}\s*/, "").trim() : "";
    const dirLine = wClean ? `مديرية الشباب والرياضة لولاية ${wClean}` : "الإدارة المركزية — وزارة الرياضة";
    const officeLine = data.officeLabel || (wClean ? "مكتب الجمعيات الرياضية" : "");
    const title = data.title || "";
    const greeting = data.greeting || "";
    const intro = data.intro || "";
    const details = Array.isArray(data.details) ? data.details.filter(d => d && d[0]) : [];
    const listTitle = data.listTitle || "";
    const listItems = Array.isArray(data.listItems) ? data.listItems.filter(Boolean) : [];
    const rawBody = data.rawBody || "";
    const footerNote = data.footerNote || "أُرسل آلياً عبر منصة AssociaTech-DZ";

    const textLines = [
      "الجمهورية الجزائرية الديمقراطية الشعبية",
      "وزارة الرياضة",
      dirLine,
      ...(officeLine ? [officeLine] : []),
      "----------------------------------------",
      ...(title ? [`الموضوع: ${title}`, ""] : []),
      ...(greeting ? [greeting, ""] : []),
      ...(intro ? [intro, ""] : []),
      ...(rawBody ? [rawBody, ""] : []),
      ...details.map(([k, v]) => `• ${k}: ${v ?? "—"}`),
      ...(listTitle ? ["", `${listTitle}:`] : []),
      ...listItems.map(item => `- ${item}`),
      "",
      "----------------------------------------",
      footerNote
    ];

    const detailsHtml = details.length
      ? `<table style="width:100%;border-collapse:collapse;margin:14px 0;font-size:14px;background:#f8fbf9;border:1px solid #d5e6dc;border-radius:8px;overflow:hidden">
          ${details.map(([k, v]) => `<tr>
            <td style="padding:9px 12px;border-bottom:1px solid #e2eee7;font-weight:700;color:#065f37;width:36%;vertical-align:top">${U.esc(k)}</td>
            <td style="padding:9px 12px;border-bottom:1px solid #e2eee7;color:#0f291e;vertical-align:top">${U.esc(v ?? "—")}</td>
          </tr>`).join("")}
        </table>`
      : "";

    const listHtml = listItems.length
      ? `${listTitle ? `<div style="font-weight:700;color:#065f37;margin:14px 0 6px;font-size:14px">${U.esc(listTitle)}:</div>` : ""}
         <ul style="margin:0 0 14px;padding:0 20px 0 0;color:#0f291e;font-size:14px;line-height:1.8">
           ${listItems.map(item => `<li>${U.esc(item)}</li>`).join("")}
         </ul>`
      : "";

    const rawHtml = rawBody
      ? `<div style="margin:10px 0;font-size:14px;color:#0f291e;line-height:1.85;white-space:pre-line">${U.esc(rawBody)}</div>`
      : "";

    const htmlBody = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<body style="margin:0;padding:18px;background:#f2f7f4;font-family:Tahoma,Arial,sans-serif;direction:rtl;text-align:right;color:#0f291e">
  <div style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #d5e6dc;border-radius:14px;overflow:hidden">
    <div style="background:linear-gradient(120deg,#065f37,#0a7a46);color:#ffffff;padding:18px 22px">
      <div style="font-size:12px;opacity:.92">الجمهورية الجزائرية الديمقراطية الشعبية</div>
      <div style="font-size:14px;font-weight:700;margin-top:2px">وزارة الرياضة</div>
      <div style="font-size:15px;font-weight:800;margin-top:4px">${U.esc(dirLine)}${officeLine ? ` — ${U.esc(officeLine)}` : ""}</div>
    </div>
    <div style="padding:20px 22px;line-height:1.85">
      ${title ? `<h2 style="margin:0 0 12px;font-size:17px;color:#065f37;border-bottom:2px solid #e8f4ed;padding-bottom:8px">${U.esc(title)}</h2>` : ""}
      ${greeting ? `<p style="margin:0 0 10px;font-size:14px;font-weight:700">${U.esc(greeting)}</p>` : ""}
      ${intro ? `<p style="margin:0 0 12px;font-size:14px;color:#0f291e">${U.esc(intro)}</p>` : ""}
      ${rawHtml}
      ${detailsHtml}
      ${listHtml}
      <div style="margin-top:18px;padding-top:12px;border-top:1px dashed #d5e6dc;font-size:12px;color:#536b5f">
        ${U.esc(footerNote)}
      </div>
    </div>
  </div>
</body>
</html>`;

    return { body: textLines.join("\n"), htmlBody };
  }

  function sendMail(subject, bodyOrSpec, target, type = "NOTICE") {
    const mailSpec = typeof bodyOrSpec === "object" && bodyOrSpec !== null
      ? { title: subject, wilaya: target?.wilaya || window.currentUser?.wilaya || "00", ...bodyOrSpec }
      : { title: subject, wilaya: target?.wilaya || window.currentUser?.wilaya || "00", rawBody: String(bodyOrSpec || "") };
    const { body, htmlBody } = buildOfficialMail(mailSpec);
    const to = effectiveMail(target);
    const fullSubject = `[AssociaTech-DZ] ${subject}`;

    return bridgePost({
      type,
      to,
      subject: fullSubject,
      body,
      htmlBody
    }).then(res => {
      if (!res.ok) {
        window.AT_STATE?.enqueueSyncOp?.({
          id: `MAIL-NOTICE-${Date.now().toString(36)}`,
          kind: "EMAIL_NOTICE",
          label: subject,
          lastError: res.error || "تعذّر إرسال البريد",
          payload: { type, to, subject: fullSubject, body, htmlBody }
        });
      }
      return res;
    });
  }

  /* IndexedDB للتخزين المحلي السريع للملفات الثنائية دون إثقال Firestore */
  const idb = () => new Promise((res, rej) => {
    const r = indexedDB.open("atdz_files", 1);
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains("f")) r.result.createObjectStore("f");
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });

  async function idbPut(k, v) {
    try {
      const db = await idb();
      await new Promise((res, rej) => {
        const tx = db.transaction("f", "readwrite");
        tx.objectStore("f").put(v, k);
        tx.oncomplete = () => res(true);
        tx.onerror = () => rej(tx.error);
      });
    } catch {}
  }

  async function idbGet(k) {
    try {
      const d = await idb();
      return await new Promise(res => {
        const q = d.transaction("f").objectStore("f").get(k);
        q.onsuccess = () => res(q.result);
        q.onerror = () => res(null);
      });
    } catch { return null; }
  }

  const toB64 = blob => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(",")[1]);
    r.onerror = rej;
    r.readAsDataURL(blob);
  });

  const b64ToBlob = (b64, mime) => {
    const bin = atob(b64);
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return new Blob([u], { type: mime || "application/octet-stream" });
  };

  function recipients() {
    const u = window.currentUser;
    const w = u.wilaya;
    const isNat = window.App.isNat();
    const o = [["central", "الإدارة المركزية لوزارة الرياضة"]];
    window.state.entities.filter(e => isNat || e.wilaya === w).forEach(e => {
      o.push(["ent:" + e.id, window.AT_UTILS.entityLabel(e.type, e.wilaya)]);
    });
    window.App.vis(window.state.associations).forEach(a => {
      o.push(["assoc:" + a.id, `جمعية — ${a.name}`]);
    });
    window.state.representatives.filter(r => r.status === "APPROVED" && (isNat || r.wilaya === w)).forEach(r => {
      o.push(["rep:" + r.id, `ممثل — ${r.fullName}`]);
    });
    return o;
  }

  function resolveRecipient(key) {
    const [k, id] = String(key || "").split(":");
    if (k === "ent") {
      const e = window.state.entities.find(x => x.id === id);
      return e && { label: window.AT_UTILS.entityLabel(e.type, e.wilaya), email: e.email, wilaya: e.wilaya, assocId: "" };
    }
    if (k === "assoc") {
      const a = window.state.associations.find(x => x.id === id);
      return a && { label: a.name, email: a.email, wilaya: a.wilaya, assocId: a.id };
    }
    if (k === "rep") {
      const r = window.state.representatives.find(x => x.id === id);
      return r && { label: r.fullName, email: r.email, wilaya: r.wilaya, assocId: "" };
    }
    return { label: "الإدارة المركزية لوزارة الرياضة", email: settings().centralEmail, wilaya: "00", assocId: "" };
  }

  function visibleFiles() {
    const u = window.currentUser;
    if (!u) return [];
    if (window.App.isNat()) return window.state.files;
    return window.state.files.filter(f => f.fromUser === u.username || f.wilaya === u.wilaya);
  }

  async function deliver(meta, blob) {
    const rec = resolveRecipient(meta.toKey);
    const b64 = await toB64(blob);
    const mailTo = effectiveMail(rec);
    const { body, htmlBody } = buildOfficialMail({
      title: meta.subject,
      wilaya: meta.wilaya,
      intro: "مرفق طيّ هذه الرسالة وثيقة إلكترونية مرسلة عبر بوابة AssociaTech-DZ.",
      details: [
        ["المرسل", window.AT_UTILS.roleLabel(meta.fromRole, meta.wilaya)],
        ["الجهة المستقبلة", meta.toLabel],
        ["التصنيف", meta.category],
        ["اسم الملف", meta.name],
        ...(meta.note ? [["ملاحظة", meta.note]] : [])
      ]
    });
    const res = await bridgePost({
      type: "FILE",
      to: mailTo,
      subject: `[AssociaTech-DZ] ${meta.subject}`,
      body,
      htmlBody,
      fileName: meta.name,
      mimeType: meta.mime,
      dataBase64: b64,
      meta: { id: meta.id, wilaya: meta.wilaya, assocId: meta.assocId, from: meta.fromUser, category: meta.category }
    });

    meta.mailTo = mailTo;
    meta.updatedAt = new Date().toISOString();
    if (res.ok && res.confirmed) {
      meta.status = res.id ? "STORED" : "SENT";
      if (res.id) meta.driveId = res.id;
      if (res.url) meta.driveUrl = res.url;
      meta.lastError = "";
      window.AT_STATE?.dequeueSyncOp?.(`FILE:${meta.id}`);
    } else {
      meta.status = "PENDING_RETRY";
      meta.retryCount = Number(meta.retryCount || 0) + 1;
      meta.lastError = res.error || "فشل التأكيد من جسر Apps Script";
      window.AT_STATE?.enqueueSyncOp?.({
        id: `FILE:${meta.id}`,
        kind: "FILE_UPLOAD",
        targetId: meta.id,
        label: meta.name,
        lastError: meta.lastError
      });
    }
    return meta;
  }

  async function uploadCore(file, o) {
    if (!file) return null;
    const maxKB = Number(settings().maxFileKB || 700);
    if (file.size > maxKB * 1024) {
      window.UI.toast(`الحد الأقصى للملف هو ${maxKB} كيلوبايت. حجم الملف الحالي: ${U.fmtSize(file.size)}.`, "err");
      return false;
    }

    const rec = resolveRecipient(o.toKey) || resolveRecipient("central");
    const u = window.currentUser;
    const assoc = (rec.assocId || o.assocId) ? window.state.associations.find(x => x.id === (rec.assocId || o.assocId)) : null;

    const meta = {
      id: U.uid("F"),
      name: file.name,
      mime: file.type || "application/octet-stream",
      size: file.size,
      subject: o.subject,
      category: o.category,
      note: o.note || "",
      fromUser: u.username,
      fromName: u.name,
      fromRole: u.role,
      fromEntityId: u.entityId || "",
      toKey: o.toKey || "central",
      toLabel: rec.label,
      assocId: o.assocId || rec.assocId || "",
      dossierId: o.dossierId || "",
      wilaya: assoc?.wilaya || (window.App.isNat() ? rec.wilaya : u.wilaya),
      createdAt: U.nowStr(),
      updatedAt: new Date().toISOString(),
      status: "SENDING",
      driveId: "",
      driveUrl: "",
      source: "PLATFORM",
      verificationStatus: "verified",
      verificationNote: "",
      retryCount: 0,
      lastError: ""
    };

    // حفظ الملف الثنائي محلياً في IndexedDB وعدم تخزين dataBase64 داخل Firestore
    await idbPut(meta.id, file);
    window.UI.toast("جارٍ رفع الملف إلى Google Drive وإرساله عبر الجسر…");
    await deliver(meta, file);
    window.state.files.unshift(meta);
    window.AT_STATE.logAudit("إرسال ملف", `${meta.name} ← ${meta.toLabel} (${meta.status})`, meta.wilaya);
    window.UI.toast(
      meta.status === "PENDING_RETRY"
        ? `حُفظ الملف محلياً بانتظار إعادة الإرسال (${meta.lastError}).`
        : "تم حفظ الملف في Google Drive وإرساله بنجاح.",
      meta.status === "PENDING_RETRY" ? "warn" : "ok"
    );
    return meta;
  }

  async function uploadFile() {
    if (!window.AT_PERMS.hasPerm("files.upload")) {
      return window.UI.toast("لا تملك صلاحية رفع وإرسال الملفات.", "err");
    }
    const maxKB = Number(settings().maxFileKB || 700);
    const v = await window.UI.formModal({
      title: "رفع وإرسال ملف",
      ok: "إرسال",
      desc: `يُرفع الملف إلى Google Drive مع حفظ بياناته الوصفية فقط في Firestore. الحد الأقصى: ${maxKB} كيلوبايت.`,
      fields: [
        { id: "f", label: "الملف (PDF أو صورة أو وثيقة)", type: "file", required: true },
        { id: "s", label: "الموضوع", required: true },
        { id: "c", label: "التصنيف", type: "select", options: window.AT_CONST.FILE_CATS.map(c => [c, c]) },
        { id: "to", label: "الجهة المستقبِلة", type: "select", options: recipients() },
        { id: "a", label: "الجمعية المعنية (اختياري)", type: "select", options: [["", "— غير محدد —"], ...window.App.assocOptions()] },
        { id: "n", label: "ملاحظة (اختياري)", type: "textarea" }
      ]
    });
    if (!v) return;
    const upMeta = await uploadCore(v.f, { subject: v.s, category: v.c, toKey: v.to, assocId: v.a || "", note: v.n });
    if (upMeta === false) return;
    await window.AT_STATE.saveState({ files: true, clubId: upMeta?.assocId || "", audit: true });
    window.App.render();
  }

  async function getBlob(f) {
    const c = await idbGet(f.id);
    if (c) return c;
    if (f.driveId) {
      try {
        const j = await bridgeGet({ action: "file", id: f.driveId });
        if (j.ok && j.data) {
          const b = b64ToBlob(j.data, j.mime || f.mime);
          await idbPut(f.id, b);
          return b;
        }
      } catch {}
    }
    if (f.dataBase64) {
      const b = b64ToBlob(f.dataBase64, f.mime);
      await idbPut(f.id, b);
      return b;
    }
    return null;
  }

  async function openFile(id) {
    const f = window.state.files.find(x => x.id === id);
    if (!f || !visibleFiles().includes(f)) return;
    window.UI.openModal(f.name, `<div class="preview"><div class="empty">جارٍ التحميل…</div></div>`, true);
    const b = await getBlob(f);
    const box = document.querySelector("#modalBody .preview");
    if (!box) return;
    if (!b) {
      box.innerHTML = `<div class="empty">تعذّر جلب محتوى الملف. ${f.driveUrl ? `<a href="${U.esc(f.driveUrl)}" target="_blank" rel="noopener">فتح في Google Drive</a>` : "تحقق من الجسر أو أعد الإرسال."}</div>`;
      return;
    }
    const url = URL.createObjectURL(b);
    const m = f.mime || b.type;
    box.innerHTML = m.startsWith("image/")
      ? `<img src="${url}" alt="${U.esc(f.name)}">`
      : m === "application/pdf"
        ? `<iframe src="${url}" title="${U.esc(f.name)}"></iframe>`
        : `<div class="empty">لا تتوفر معاينة مباشرة لهذا النوع. يمكنك تحميل الملف.</div>`;
    U.$("modalBody").insertAdjacentHTML("beforeend", `
      <div class="modal-actions">
        <button type="button" class="btn btn-primary" onclick="AT_MAIL.downloadFile('${U.esc(f.id)}')"><i class="fas fa-download"></i> تحميل</button>
        ${f.driveUrl ? `<a class="btn btn-blue" href="${U.esc(f.driveUrl)}" target="_blank" rel="noopener"><i class="fas fa-arrow-up-right-from-square"></i> فتح في Drive</a>` : ""}
      </div>
    `);
  }

  async function downloadFile(id) {
    const f = window.state.files.find(x => x.id === id);
    if (!f) return;
    const b = await getBlob(f);
    if (!b) return window.UI.toast("تعذّر جلب الملف.", "err");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(b);
    a.download = f.name;
    a.click();
    window.AT_STATE.logAudit("تحميل ملف", f.name);
  }

  async function resendFile(id) {
    const f = window.state.files.find(x => x.id === id);
    if (!f) return false;
    const b = await getBlob(f);
    if (!b) {
      window.UI.toast("النسخة المحلية غير متوفرة.", "err");
      return false;
    }
    await deliver(f, b);
    await window.AT_STATE.saveState({ files: true, audit: true });
    window.App.render();
    window.UI.toast(
      f.status === "PENDING_RETRY" ? `تعذّر الإرسال (${f.lastError || "خطأ شبكة"})` : "تم إرسال الملف وحفظه بنجاح",
      f.status === "PENDING_RETRY" ? "err" : "ok"
    );
    return f.status !== "PENDING_RETRY";
  }

  async function retryPendingFiles() {
    const pending = (window.state?.files || []).filter(f => f.status === "PENDING_RETRY" || f.status === "FAILED");
    if (!pending.length) return { total: 0, succeeded: 0 };
    let succeeded = 0;
    for (const f of pending) {
      const b = await getBlob(f);
      if (!b) continue;
      await deliver(f, b);
      if (f.status !== "PENDING_RETRY") succeeded++;
    }
    if (pending.length) {
      await window.AT_STATE.saveState({ files: true, audit: true });
    }
    return { total: pending.length, succeeded };
  }

  async function deleteFile(id) {
    if (!window.AT_PERMS.hasPerm("files.manage")) return window.UI.toast("غير مخوّل لحذف الملفات.", "err");
    if (!confirm("حذف الملف من سجل المنصة؟")) return;
    window.state.files = window.state.files.filter(f => f.id !== id);
    window.AT_STATE?.dequeueSyncOp?.(`FILE:${id}`);
    window.AT_STATE.logAudit("حذف ملف من المنصة", id);
    await window.AT_STATE.saveState({ files: true, audit: true });
    window.App.render();
  }

  async function assignFile(id) {
    if (!window.AT_PERMS.hasPerm("files.manage")) return;
    const f = window.state.files.find(x => x.id === id);
    if (!f) return;
    const v = await window.UI.formModal({
      title: "إسناد الملف إلى جهة",
      fields: [{ id: "to", label: "الجهة المستلمة", type: "select", options: recipients() }]
    });
    if (!v) return;
    const r = resolveRecipient(v.to);
    Object.assign(f, { toKey: v.to, toLabel: r.label, wilaya: r.wilaya, assocId: r.assocId || f.assocId, updatedAt: new Date().toISOString() });
    window.AT_STATE.logAudit("إسناد ملف", `${f.name} → ${r.label}`, r.wilaya);
    await window.AT_STATE.saveState({ files: true, audit: true });
    window.App.render();
  }

  /* استخراج معزز لوسوم [CAND:رقم_الملف] / [APPEAL:رقم_الملف] و NIN وحالة التحقق */
  function parseInboundItem(item) {
    const subj = String(item.subject || "");
    const body = String(item.body || "");
    const candMatch = subj.match(/\[CAND:([^\]]+)\]/i) || body.match(/\[CAND:([^\]]+)\]/i);
    const appealMatch = subj.match(/\[APPEAL:([^\]]+)\]/i) || body.match(/\[APPEAL:([^\]]+)\]/i);
    const tagType = item.tagType || (candMatch ? "CAND" : appealMatch ? "APPEAL" : "GENERAL");
    const dossierRef = String(item.dossierRef || candMatch?.[1] || appealMatch?.[1] || "").trim();

    const ninMatch = (item.nin && String(item.nin))
      || body.match(/(?:NIN|رقم\s*التعريف(?:\s*الوطني)?)\s*[:\-]\s*(\d{8,20})/i)?.[1]
      || body.match(/\b(\d{15,18})\b/)?.[1]
      || "";
    const nin = ninMatch.trim();

    const nameMatch = (item.senderName && String(item.senderName))
      || body.match(/(?:الاسم\s*واللقب|الاسم|المترشح|الطاعن|Name)\s*[:\-]\s*([^\r\n]+)/i)?.[1]?.trim()
      || "";
    const posMatch = (item.position && String(item.position))
      || body.match(/(?:المنصب|الصفة|Position)\s*[:\-]\s*([^\r\n]+)/i)?.[1]?.trim()
      || "رئيس الجمعية";

    const reasons = Array.isArray(item.verificationReasons) ? [...item.verificationReasons] : [];
    if (tagType !== "GENERAL" && !dossierRef && !reasons.includes("مرجع الملف مفقود داخل الوسم")) {
      reasons.push("مرجع الملف مفقود داخل الوسم");
    }
    if (!nin) {
      if (!reasons.some(r => r.includes("NIN"))) reasons.push("رقم التعريف الوطني (NIN) مفقود");
    } else if (nin.length < 15 || nin.length > 18) {
      if (!reasons.some(r => r.includes("طول"))) reasons.push(`طول NIN غير قياسي (${nin.length})`);
    }
    if (tagType !== "GENERAL" && !nameMatch) {
      if (!reasons.some(r => r.includes("الاسم"))) reasons.push("الاسم غير محدد بوضوح في الرسالة");
    }

    return {
      tagType,
      dossierRef,
      nin,
      personName: nameMatch,
      position: posMatch,
      verificationStatus: reasons.length === 0 ? "verified" : "needs_review",
      verificationNote: reasons.join(" • ")
    };
  }

  async function verifyInboundEntry(kind, id) {
    const list = kind === "CAND" ? window.state.candidates : window.state.appeals;
    const item = list.find(x => x.id === id);
    if (!item) return;
    const nameKey = kind === "CAND" ? "name" : "appellant";
    const v = await window.UI.formModal({
      title: `مراجعة وتأكيد بيانات واردة (${kind === "CAND" ? "ترشح" : "طعن"})`,
      desc: item.verificationNote ? `ملاحظات الرصد الآلي: ${window.AT_UTILS.maskSensitiveText(item.verificationNote)}` : "تأكد من مطابقة الاسم ورقم التعريف الوطني (NIN).",
      ok: "تأكيد واعتماد البيانات",
      fields: [
        { id: "name", label: "الاسم الكامل", value: item[nameKey] || "", required: true },
        { id: "nin", label: "رقم التعريف الوطني (NIN)", value: item.nin === "غير مرفق" ? "" : (item.nin || ""), required: true },
        { id: "pos", label: "المنصب / الصفة", value: item.position || "رئيس الجمعية", required: true }
      ]
    });
    if (!v) return;
    item[nameKey] = v.name;
    item.nin = v.nin;
    item.position = v.pos;
    item.verificationStatus = "verified";
    item.verificationNote = `تمت المراجعة والتأكيد بواسطة ${window.currentUser?.name || "المستخدم"}`;
    window.AT_STATE.logAudit("تأكيد بيانات واردة بالبريد", `${v.name} (NIN: ${window.AT_UTILS.maskNin(v.nin)})`, item.wilaya);
    await window.AT_STATE.saveState({ clubId: item.assocId, audit: true });
    window.App.render();
    window.UI.toast("تم تأكيد البيانات وتحديث حالة التحقق.", "ok");
  }

  async function syncInbox() {
    if (!window.AT_PERMS.hasPerm("files.sync_inbox")) {
      return window.UI.toast("لا تملك صلاحية مزامنة البريد الوارد.", "err");
    }
    window.UI.toast("جارٍ قراءة البريد الوارد غير المعالج ومعالجة الوسوم ([CAND] / [APPEAL])…");
    try {
      const j = await bridgeGet({ action: "inbox" });
      if (!j.ok) {
        return window.UI.toast(`رفض الجسر الطلب: ${j.error || "خطأ غير معروف"}`, "err");
      }
      let addedFiles = 0;
      let addedCands = 0;
      let addedAppeals = 0;
      let needsReviewCount = 0;
      const dirtyClubs = new Set();

      (j.items || []).forEach(it => {
        const email = (String(it.from || "").match(/[\w.+-]+@[\w.-]+/) || [""])[0].toLowerCase();
        const parsed = parseInboundItem(it);
        const targetDossier = parsed.dossierRef
          ? window.state.dossiers.find(d => d.id.toUpperCase() === parsed.dossierRef.toUpperCase() || d.assocId.toUpperCase() === parsed.dossierRef.toUpperCase())
          : null;
        const ent = window.state.entities.find(e => (e.email || "").toLowerCase() === email);
        const as = (targetDossier && window.state.associations.find(a => a.id === targetDossier.assocId))
          || window.state.associations.find(a => (a.email || "").toLowerCase() === email);
        const rep = window.state.representatives.find(r => (r.email || "").toLowerCase() === email);
        const w = targetDossier?.wilaya || as?.wilaya || ent?.wilaya || rep?.wilaya || window.currentUser?.wilaya || "00";
        const senderDisplay = parsed.personName || ent?.name || as?.name || rep?.fullName || email || "مرسل خارجي";

        const reviewReasons = parsed.verificationNote ? [parsed.verificationNote] : [];
        if (parsed.tagType !== "GENERAL" && !as) {
          reviewReasons.push("تعذّر ربط الرسالة بجمعية محددة");
        }
        const vStatus = reviewReasons.length === 0 ? "verified" : "needs_review";
        const vNote = reviewReasons.join(" • ");
        if (vStatus === "needs_review") needsReviewCount++;

        let firstFileId = "";
        (it.attachments || []).forEach(att => {
          const aid = att.id || att.url || `${it.messageId || it.subject}-${att.name}`;
          if (!aid || window.state.files.some(f => f.driveId === aid)) return;
          const fId = U.uid("F");
          if (!firstFileId) firstFileId = fId;
          window.state.files.unshift({
            id: fId,
            name: att.name,
            mime: att.mime || "application/octet-stream",
            size: att.size || 0,
            subject: it.subject || "(بدون موضوع)",
            category: parsed.tagType === "CAND" ? "ملف ترشح" : parsed.tagType === "APPEAL" ? "طعن" : "أخرى",
            note: parsed.nin ? `NIN: ${window.AT_UTILS.maskNin(parsed.nin)}` : "",
            fromUser: "",
            fromName: senderDisplay,
            fromRole: ent ? window.AT_CONST.ENTITY_TYPES[ent.type].role : as ? "CLUB" : rep ? "REP" : "",
            fromEntityId: ent?.id || "",
            toKey: "central",
            toLabel: "البريد المركزي",
            assocId: as?.id || "",
            dossierId: targetDossier?.id || "",
            wilaya: w,
            createdAt: it.receivedAt || U.nowStr(),
            updatedAt: new Date().toISOString(),
            status: "STORED",
            driveId: att.id || aid,
            driveUrl: att.url || "",
            source: "EMAIL",
            verificationStatus: vStatus,
            verificationNote: vNote
          });
          addedFiles++;
        });

        const msgKey = it.messageId || `${it.subject}-${email}-${it.receivedAt || ""}`;
        if (parsed.tagType === "CAND" && as && !window.state.candidates.some(c => c.emailMsgKey === msgKey)) {
          window.state.candidates.push({
            id: U.uid("CND"),
            wilaya: w,
            dossierId: targetDossier?.id || "",
            assocId: as.id,
            assocName: as.name,
            name: senderDisplay,
            nin: parsed.nin || "غير مرفق",
            position: parsed.position,
            status: "PENDING",
            decisionNote: "",
            fileId: firstFileId,
            source: "EMAIL",
            emailMsgKey: msgKey,
            verificationStatus: vStatus,
            verificationNote: vNote
          });
          dirtyClubs.add(as.id);
          addedCands++;
        } else if (parsed.tagType === "APPEAL" && as && !window.state.appeals.some(ap => ap.emailMsgKey === msgKey)) {
          window.state.appeals.push({
            id: U.uid("APP"),
            wilaya: w,
            dossierId: targetDossier?.id || "",
            assocId: as.id,
            assocName: as.name,
            appellant: senderDisplay,
            nin: parsed.nin || "غير مرفق",
            email,
            appealType: "CANDIDACY",
            position: parsed.position,
            subject: `${it.subject} — ${String(it.body || "").slice(0, 180)}`,
            status: "PENDING",
            decisionNote: "",
            fileId: firstFileId,
            source: "EMAIL",
            emailMsgKey: msgKey,
            verificationStatus: vStatus,
            verificationNote: vNote,
            createdAt: U.today()
          });
          dirtyClubs.add(as.id);
          addedAppeals++;
        }
      });

      if (addedFiles || addedCands || addedAppeals) {
        window.AT_STATE.logAudit(
          "مزامنة البريد",
          `ملفات: ${addedFiles} | ترشحات: ${addedCands} | طعون: ${addedAppeals} | بحاجة لمراجعة: ${needsReviewCount}`
        );
        await window.AT_STATE.saveState({
          files: true,
          clubs: Array.from(dirtyClubs),
          clubId: Array.from(dirtyClubs)[0] || "",
          audit: true
        });
      }
      window.App.render();
      const total = addedFiles + addedCands + addedAppeals;
      window.UI.toast(
        total
          ? `تمت المزامنة: ${addedFiles} ملف، ${addedCands} ترشح، ${addedAppeals} طعن.${needsReviewCount ? ` (${needsReviewCount} بحاجة لمراجعة)` : ""}`
          : "لا توجد رسائل جديدة غير موسومة بـ ATDZ_PROCESSED.",
        total ? (needsReviewCount ? "warn" : "ok") : "info"
      );
    } catch {
      window.UI.toast("تعذّر الاتصال بجسر البريد. تحقق من رابط Apps Script.", "err");
    }
  }

  return {
    effectiveMail,
    buildOfficialMail,
    bridgePost,
    bridgeGet,
    sendMail,
    recipients,
    resolveRecipient,
    visibleFiles,
    uploadCore,
    uploadFile,
    openFile,
    downloadFile,
    resendFile,
    retryPendingFiles,
    deleteFile,
    assignFile,
    parseInboundItem,
    verifyInboundEntry,
    syncInbox
  };
})();
