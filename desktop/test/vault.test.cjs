const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { RecoveryVault, TTL } = require('../vault.cjs');
const { validateConfig, validateSegment, isTrustedFrame } = require('../policy.cjs');
const user = '11111111-1111-4111-8111-111111111111';
const patient = '22222222-2222-4222-8222-222222222222';
const other = '33333333-3333-4333-8333-333333333333';
// Test-only OS-keystore substitute. Production uses DPAPI/Keychain via Electron.
const keyStore = { available: async () => true, encrypt: async x => Buffer.from(x), decrypt: async x => x.toString() };
const segment = (overrides = {}) => ({ id: crypto.randomUUID(), ownerId: user, recordingId: crypto.randomUUID(), patientId: patient,
  visitId: '44444444-4444-4444-8444-444444444444', appointmentId: null,
  sequence: 0, durationSeconds: 1, bytes: new Uint8Array(32000).fill(72), ...overrides });
async function fixture(t, store = keyStore, now) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gptdoc-vault-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return { root, vault: new RecoveryVault(root, store, now) };
}
test('encrypts audio and metadata, survives restart, and retries idempotently', async t => {
  const { root, vault } = await fixture(t); const input = segment();
  const first = await vault.put(user, input);
  assert.deepEqual(await vault.put(user, input), first);
  assert.equal((await vault.list(user)).length, 1);
  const disk = await fs.readFile(path.join(root, user, input.id + '.enc'), 'utf8');
  assert.ok(!disk.includes(patient)); assert.ok(!disk.includes(input.recordingId));
  assert.ok(!disk.includes(Buffer.from(input.bytes).toString('base64')));
  const restored = await new RecoveryVault(root, keyStore).read(user, input.id);
  assert.deepEqual(restored.bytes, input.bytes);
  await assert.rejects(vault.put(user, { ...input, patientId: other }), /identity/);
  await assert.rejects(vault.put(user, { ...input, bytes: new Uint8Array(32000) }), /identity/);
  await assert.rejects(vault.put(user, { ...input, id: crypto.randomUUID() }), /sequence/);
});
test('separates accounts and detects ciphertext tampering', async t => {
  const { root, vault } = await fixture(t); const input = segment(); await vault.put(user, input);
  assert.deepEqual(await vault.list(other), []);
  await assert.rejects(vault.put(other, input), /another authenticated account/);
  await assert.rejects(vault.read(other, input.id), /missing/);
  await fs.copyFile(path.join(root, user, input.id + '.enc'), path.join(root, other, input.id + '.enc'));
  await assert.rejects(vault.read(other, input.id)); // AAD binds owner, not just directory.
  const file = path.join(root, user, input.id + '.enc');
  const envelope = JSON.parse(await fs.readFile(file, 'utf8'));
  envelope.tag = Buffer.alloc(16).toString('base64');
  await fs.writeFile(file, JSON.stringify(envelope));
  await assert.rejects(vault.read(user, input.id));
});
test('expires a whole recording together, including after restart', async t => {
  let now = 1000; const { root, vault } = await fixture(t, keyStore, () => now);
  const first = segment(); await vault.put(user, first);
  now += 1000;
  await vault.put(user, segment({ recordingId: first.recordingId, sequence: 1 }));
  const rows = await vault.list(user); assert.equal(rows[0].expiresAt, rows[1].expiresAt);
  now = 1000 + TTL;
  await new RecoveryVault(root, keyStore, () => now).purgeExpired();
  assert.deepEqual(await vault.list(user), []);
  assert.deepEqual(await fs.readdir(path.join(root, user)), []);
});
test('fails closed without OS protection, including repeated key-write failures', async t => {
  const { root, vault } = await fixture(t, { ...keyStore, encrypt: async () => { throw Error('locked'); } });
  await assert.rejects(vault.put(user, segment()), /locked/);
  await assert.rejects(vault.put(user, segment()), /locked/);
  assert.equal(vault.keyBytes, undefined);
  const unavailable = new RecoveryVault(root, { ...keyStore, available: async () => false });
  await assert.rejects(unavailable.list(user), /unavailable/);
});
test('serializes parallel writes and rejects malformed input and traversal', async t => {
  const { vault } = await fixture(t); const recordingId = crypto.randomUUID();
  await Promise.all([0, 1, 2].map(sequence => vault.put(user, segment({ recordingId, sequence }))));
  assert.equal((await vault.list(user)).length, 3);
  assert.throws(() => validateSegment(segment({ durationSeconds: 2 })), /Invalid/);
  assert.throws(() => validateSegment(segment({ patientId: '../user' })), /Invalid/);
  await assert.rejects(vault.remove(user, '../key'), /Invalid/);
  await vault.remove(user, (await vault.list(user))[0].id);
  assert.equal((await vault.list(user)).length, 2);
});
test('desktop origin policy denies remote HTTP, subframes and unknown senders', () => {
  assert.throws(() => validateConfig({ appUrl: 'http://example.com', apiUrl: 'https://api.example.com', development: true }));
  assert.throws(() => validateConfig({ appUrl: 'https://x.test/?token=secret', apiUrl: 'https://api.example.com' }));
  assert.equal(validateConfig({ appUrl: 'http://localhost:5173/app', apiUrl: 'http://localhost:8080', development: true }).appOrigin, 'http://localhost:5173');
  const frame = { url: 'https://app.example.com/app' }, contents = { mainFrame: frame };
  const window = { isDestroyed: () => false, webContents: contents };
  assert.equal(isTrustedFrame({ sender: contents, senderFrame: frame }, window, 'https://app.example.com'), true);
  assert.equal(isTrustedFrame({ sender: contents, senderFrame: { ...frame } }, window, 'https://app.example.com'), false);
  assert.equal(isTrustedFrame({ sender: {}, senderFrame: frame }, window, 'https://app.example.com'), false);
  frame.url = 'about:blank';
  assert.equal(isTrustedFrame({ sender: contents, senderFrame: frame }, window, 'https://app.example.com'), false);
});
