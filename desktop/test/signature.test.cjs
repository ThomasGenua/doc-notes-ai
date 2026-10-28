const { test } = require('node:test');
const assert = require('node:assert/strict');
const { verifySignature } = require('../verify-signature.cjs');
test('signature helper rejects unsigned, wrong publisher and untimestamped Windows artifacts', () => {
  const thumbprint = 'a'.repeat(40);
  const good = { status: 'Valid', thumbprint, timestamped: true };
  for (const result of [{ ...good, status: 'NotSigned' }, { ...good, thumbprint: 'b'.repeat(40) }, { ...good, timestamped: false }]) assert.throws(() => verifySignature(__filename, thumbprint, 'win32', () => JSON.stringify(result)));
  let args;
  assert.equal(verifySignature(__filename, thumbprint, 'win32', (...input) => { args = input; return JSON.stringify(good); }).verified, true);
  assert.equal(args[2].windowsHide, true); assert.ok(!args[1].at(-1).includes(__filename));
});
test('mac qualification checks team, Gatekeeper and stapled notarization; any rejection fails', () => {
  const calls = [];
  assert.equal(verifySignature(__filename, 'ABCDEFGHIJ', 'darwin', (...args) => calls.push(args)).verified, true);
  assert.equal(calls.length, 3); assert.ok(calls[0][1].some(value => value.includes('ABCDEFGHIJ')));
  assert.throws(() => verifySignature(__filename, 'ABCDEFGHIJ', 'darwin', () => { throw Error('Not signed'); }));
  assert.throws(() => verifySignature(__filename, 'bad', 'darwin', () => {}));
});
