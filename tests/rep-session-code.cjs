const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');

const context = vm.createContext({ crypto: crypto.webcrypto, Uint8Array, window: {} });
vm.runInContext(fs.readFileSync('js/rep-session-code.js', 'utf8'), context);
const codes = context.window.AT_REP_SESSION_CODE;
for (const [type, prefix] of [['AGO', 'AGO'], ['AGEx', 'AGX'], ['AGE', 'AGE']]) {
  for (let i = 0; i < 100; i++) {
    const code = codes.generate(type);
    assert.match(code, /^(?:AGO|AGX|AGE)[A-HJ-NP-Z2-9]{3}$/);
    assert.equal(code.slice(0, 3), prefix);
    assert.equal(codes.normalize(code.toLowerCase(), type), code);
  }
}
assert.equal(codes.normalize('0123456789ABCDEF0123456789ABCDEF'), '');
assert.equal(codes.normalize('AGO1I2'), '');
assert.equal(codes.normalize('AGX7K2', 'AGO'), '');
assert.throws(() => codes.generate('UNKNOWN'), /REP_ASSIGNMENT_TYPE_INVALID/);
console.log('PASS: six-character representative session codes for all supported session types');
