const { test } = require('node:test');
const assert = require('node:assert/strict');
const { callUrl, createCallOpener } = require('../call-link.cjs');
test('call URLs allow HTTPS only with no credentials, whitespace or scheme confusion', () => {
  assert.equal(callUrl('https://clinic.example.test/call?token=synthetic#room').origin, 'https://clinic.example.test');
  for (const value of ['file:///x', 'javascript:alert(1)', 'https://user:pass@example.test', 'https:example.test', 'https://example.test\\x', 'https://example.test\n', '', null, 'https://example.test/' + 'x'.repeat(2048)]) assert.throws(() => callUrl(value));
});
test('requires trusted sender, unlocked same session and explicit confirmation; no token in dialog', async () => {
  let session = 'one:1', confirmed = false, origin, opened = [];
  const open = createCallOpener({ validateSender: event => { if (!event.trusted) throw Error('Untrusted'); }, identity: () => { if (!session) throw Error('Locked'); return session; },
    confirm: async value => { origin = value; return confirmed; }, open: async value => opened.push(value) });
  const url = 'https://clinic.example.test/visit?secret=synthetic';
  await assert.rejects(open({}, url)); assert.equal(await open({ trusted: true }, url), false);
  assert.equal(origin, 'https://clinic.example.test'); assert.equal(opened.length, 0);
  confirmed = true; assert.equal(await open({ trusted: true }, url), true); assert.deepEqual(opened, [url]);
  session = null; await assert.rejects(open({ trusted: true }, url));
});
test('a stale confirmation and concurrent prompts cannot launch a browser', async () => {
  let session = 'one', finish, calls = 0;
  const open = createCallOpener({ validateSender: () => {}, identity: () => session, confirm: () => new Promise(resolve => { finish = resolve; }), open: async () => calls++ });
  const pending = open({}, 'https://example.test');
  await assert.rejects(open({}, 'https://example.test'), /already open/);
  session = 'two'; finish(true); await assert.rejects(pending, /Session changed/); assert.equal(calls, 0);
});
