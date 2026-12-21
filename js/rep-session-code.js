// Public assignment-code format shared with the Android REP client.
window.AT_REP_SESSION_CODE = (() => {
  const PREFIX = Object.freeze({ AGO: "AGO", AGEx: "AGX", AGE: "AGE" });
  const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 symbols; no 0/O or 1/I

  function prefixFor(type) { return PREFIX[type] || ""; }

  function generate(type) {
    const prefix = prefixFor(type);
    if (!prefix) throw new Error("REP_ASSIGNMENT_TYPE_INVALID");
    const bytes = crypto.getRandomValues(new Uint8Array(3));
    return prefix + Array.from(bytes, byte => ALPHABET[byte & 31]).join("");
  }

  function normalize(value, type) {
    const code = String(value || "").trim().toUpperCase();
    if (type && !prefixFor(type)) return "";
    const prefix = type ? prefixFor(type) : "(?:AGO|AGX|AGE)";
    const pattern = new RegExp("^(?:" + prefix + ")[A-HJ-NP-Z2-9]{3}$");
    return pattern.test(code) ? code : "";
  }

  return Object.freeze({ prefixFor, generate, normalize });
})();
