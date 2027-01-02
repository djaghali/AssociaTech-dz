/* ===================== مكونات واجهة المستخدم المشتركة، الثيم، والوصول ===================== */
window.UI = (() => {
  const U = window.AT_UTILS;
  const DEFAULT_THEME_KEY = "ATDZ_THEME_V2";
  let formResolve = null;
  let formFields = [];
  let lastFocusedEl = null;
  let focusTrapBound = false;

  function toast(msg, type = "info") {
    const container = U?.$("toastContainer");
    if (!container) return;
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.setAttribute("role", "status");
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => el.remove(), 4500);
  }

  /* ------------ الوضع الليلي (Dark Mode) ------------ */
  function applyTheme(theme) {
    const isDark = theme === "dark";
    document.documentElement.setAttribute("data-theme", isDark ? "dark" : "light");
    const btn = U?.$("themeToggleBtn");
    if (btn) {
      btn.setAttribute("aria-pressed", String(isDark));
      btn.title = isDark ? "التبديل إلى الوضع النهاري" : "التبديل إلى الوضع الليلي";
      btn.innerHTML = isDark ? '<i class="fas fa-sun"></i>' : '<i class="fas fa-moon"></i>';
    }
  }

  function initTheme() {
    const themeKey = window.AT_CONFIG?.themeKey || DEFAULT_THEME_KEY;
    let saved = "";
    try { saved = localStorage.getItem(themeKey) || ""; } catch {}
    if (!saved && window.matchMedia?.("(prefers-color-scheme: dark)")?.matches) {
      saved = "dark";
    }
    applyTheme(saved === "dark" ? "dark" : "light");
  }

  function toggleTheme() {
    const themeKey = window.AT_CONFIG?.themeKey || DEFAULT_THEME_KEY;
    const current = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
    const next = current === "dark" ? "light" : "dark";
    try { localStorage.setItem(themeKey, next); } catch {}
    applyTheme(next);
    window.AT_STATE?.emit?.("theme:changed", next);
  }

  /* ------------ Focus Trap للنوافذ المنبثقة ------------ */
  function getFocusableElements(container) {
    if (!container) return [];
    return Array.from(container.querySelectorAll(
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )).filter(el => el.offsetParent !== null || el === document.activeElement);
  }

  function bindFocusTrap() {
    if (focusTrapBound) return;
    focusTrapBound = true;
    document.addEventListener("keydown", e => {
      const modal = U?.$("modal");
      if (!modal || !modal.classList.contains("open")) return;
      if (e.key !== "Tab") return;

      const box = U?.$("modalBox");
      const focusables = getFocusableElements(box);
      if (!focusables.length) {
        e.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first || !box.contains(document.activeElement)) {
          e.preventDefault();
          last.focus();
        }
      } else if (document.activeElement === last || !box.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
      }
    });
  }

  function openModal(title, html, wide = false) {
    bindFocusTrap();
    const modal = U?.$("modal");
    const box = U?.$("modalBox");
    const titleEl = U?.$("modalTitle");
    const bodyEl = U?.$("modalBody");
    if (!modal || !box || !titleEl || !bodyEl) return;

    if (!modal.classList.contains("open")) {
      lastFocusedEl = document.activeElement;
    }
    titleEl.textContent = title;
    bodyEl.innerHTML = html;
    box.className = "modal-content" + (wide ? " wide" : "");
    modal.classList.add("open");
    modal.setAttribute("aria-hidden", "false");

    requestAnimationFrame(() => {
      const focusables = getFocusableElements(box);
      if (focusables.length) focusables[0].focus();
    });
  }

  let confirmResolve = null;

  function closeModal() {
    const modal = U?.$("modal");
    if (!modal) return;
    window.AT_MAIL?.revokePreviewUrl?.();
    for(const field of formFields || []){
      const input=field.privateInput && U.$("f_"+field.id);
      if(input)input.value="";
    }
    modal.classList.remove("open");
    modal.setAttribute("aria-hidden", "true");
    if (formResolve) {
      const r = formResolve;
      formResolve = null;
      r(null);
    }
    if (confirmResolve) {
      const r = confirmResolve;
      confirmResolve = null;
      r(false);
    }
    if (lastFocusedEl && typeof lastFocusedEl.focus === "function" && document.contains(lastFocusedEl)) {
      const target = lastFocusedEl;
      lastFocusedEl = null;
      requestAnimationFrame(() => { try { target.focus(); } catch {} });
    }
  }

  function confirmModal(o = {}) {
    return new Promise(res => {
      if (confirmResolve) {
        const prev = confirmResolve;
        confirmResolve = null;
        prev(false);
      }
      confirmResolve = res;
      const okClass = o.danger ? "btn-danger" : "btn-primary";
      const bodyHtml = `
        <p style="margin-bottom:14px">${U.esc(o.message || "")}</p>
        <div class="modal-actions">
          <button type="button" class="btn ${okClass}" id="modalConfirmOk">${U.esc(o.ok || "تأكيد")}</button>
          <button type="button" class="btn" id="modalConfirmCancel">${U.esc(o.cancel || "إلغاء")}</button>
        </div>
      `;
      openModal(o.title || "تأكيد الإجراء", bodyHtml, false);
      const okBtn = U?.$("modalConfirmOk");
      const cancelBtn = U?.$("modalConfirmCancel");
      if (okBtn) okBtn.onclick = () => {
        const r = confirmResolve;
        confirmResolve = null;
        closeModal();
        if (r) r(true);
      };
      if (cancelBtn) cancelBtn.onclick = () => closeModal();
    });
  }

  function formModal(o) {
    return new Promise(res => {
      formResolve = res;
      formFields = o.fields || [];
      const inp = f => {
        if (f.type === "textarea") {
          return `<textarea class="form-input" id="f_${U.esc(f.id)}" placeholder="${U.esc(f.placeholder || "")}" ${f.required ? "required" : ""}>${U.esc(f.value || "")}</textarea>`;
        }
        if (f.type === "select") {
          return `<select class="form-input" id="f_${U.esc(f.id)}" ${f.required ? "required" : ""}>${(f.options || []).map(([v, l]) => `<option value="${U.esc(v)}" ${f.value === v ? "selected" : ""}>${U.esc(l)}</option>`).join("")}</select>`;
        }
        if (f.type === "checkbox") {
          return `<label class="doc-check-item"><input type="checkbox" ${f.disabled ? "disabled" : ""} id="f_${U.esc(f.id)}" ${f.value ? "checked" : ""}><span>${U.esc(f.checkLabel || f.label)}</span></label>`;
        }
        const privacy=f.privateInput ? 'autocomplete="off"' : "";
        const fieldType = f.type || (/nin/i.test(f.id) ? "password" : "text");
        return `<input class="form-input" id="f_${U.esc(f.id)}" type="${U.esc(fieldType)}" ${privacy} ${f.list ? `list="${U.esc(f.list)}"` : ""} ${f.accept ? `accept="${U.esc(f.accept)}"` : ""} ${f.capture ? `capture="${U.esc(f.capture)}"` : ""} ${f.minlength ? `minlength="${U.esc(f.minlength)}"` : ""} ${f.placeholder ? `placeholder="${U.esc(f.placeholder)}"` : ""} ${f.required ? "required" : ""} value="${U.esc(f.value || "")}">`;
      };

      const bodyHtml = `
        ${o.desc ? `<p class="muted small" style="margin-bottom:10px">${U.esc(o.desc)}</p>` : ""}
        ${o.alertHtml || ""}
        <form onsubmit="UI.submitForm(event)">
          ${formFields.map(f => `
            <div class="form-group">
              ${f.type === "checkbox" ? "" : `<label class="form-label" for="f_${U.esc(f.id)}">${U.esc(f.label)}${f.required ? " *" : ""}</label>`}
              ${inp(f)}
            </div>
          `).join("")}
          <div class="modal-actions">
            <button class="btn btn-primary" type="submit">${U.esc(o.ok || "حفظ")}</button>
            <button class="btn" type="button" onclick="UI.closeModal()">إلغاء</button>
          </div>
        </form>
      `;
      openModal(o.title, bodyHtml, Boolean(o.wide));
      o.onOpen?.(U.$("modalBody").querySelector("form"));
    });
  }

  function submitForm(e) {
    e.preventDefault();
    const v = {};
    formFields.forEach(f => {
      const el = U?.$("f_" + f.id);
      if (!el) return;
      if (f.type === "file") v[f.id] = el.files[0] || null;
      else if (f.type === "checkbox") v[f.id] = Boolean(el.checked);
      else v[f.id] = el.value.trim();
    });
    const r = formResolve;
    formResolve = null;
    closeModal();
    if (r) r(v);
  }

  async function askReason(title, desc, label = "التعليل الكتابي (إجباري)") {
    const enforce = window.AT_PERMS?.getSettings ? (window.AT_PERMS.getSettings().enforceReasonRequired !== false) : true;
    const v = await formModal({
      title,
      desc,
      ok: "تأكيد",
      fields: [{ id: "r", label, type: "textarea", required: enforce, placeholder: "أدخل التعليل الإداري أو القانوني الواضح…" }]
    });
    return v ? v.r : null;
  }

  const head = (t, d = "", actions = "") =>
    `<div class="page-h"><div><h1>${U.esc(t)}</h1>${d ? `<p>${U.esc(d)}</p>` : ""}</div><div class="toolbar no-print">${actions}</div></div>`;

  const table = (ths, rows, empty = "لا توجد بيانات.") =>
    rows.grid ? window.AT_GRID.render(ths,rows,empty,table) : rows.length
      ? `<div class="table-wrap"><table><thead><tr>${ths.map(h => `<th>${U.esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`
      : `<div class="empty">${U.esc(empty)}</div>`;

  function setRegion(id, html) {
    const el = U?.$(id);
    if (!el) return false;
    el.innerHTML = html;
    return true;
  }

  function skeletonPage() {
    return `
      <div class="page-h" aria-busy="true" aria-label="جارٍ تحميل البيانات">
        <div>
          <div class="skeleton skeleton-line" style="width:220px;height:26px;margin-bottom:8px"></div>
          <div class="skeleton skeleton-line" style="width:320px;height:14px"></div>
        </div>
      </div>
      <div class="cards">
        ${Array.from({ length: 6 }, () => `<div class="stat"><div class="skeleton skeleton-line" style="width:60px;height:28px;margin-bottom:8px"></div><div class="skeleton skeleton-line" style="width:110px;height:12px"></div></div>`).join("")}
      </div>
      <div class="panel">
        ${Array.from({ length: 5 }, () => `<div class="skeleton skeleton-line" style="width:100%;height:18px;margin-bottom:10px"></div>`).join("")}
      </div>
    `;
  }

  const rk = id => {
    window.App?.render?.();
    const e = U?.$(id);
    if (e) {
      e.focus();
      if (typeof e.setSelectionRange === "function") e.setSelectionRange(e.value.length, e.value.length);
    }
  };

  return {
    toast,
    initTheme,
    toggleTheme,
    openModal,
    closeModal,
    confirmModal,
    formModal,
    submitForm,
    askReason,
    head,
    table,
    setRegion,
    skeletonPage,
    rk
  };
})();