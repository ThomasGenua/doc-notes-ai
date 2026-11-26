const { test } = require('node:test');
const assert = require('node:assert/strict');
const { updatePolicy } = require('../policy.cjs');
const { startUpdater, CHECK_INTERVAL_MS } = require('../updater.cjs');
const feed = 'https://updates.example.test/gptdoc/';

test('update policy refuses an equal or lower version', () => {
  for (const candidateVersion of ['1.4.2', '1.4.1', '1.3.9', '1.4.2-beta.1', 'not-a-version']) {
    const decision = updatePolicy({ feedUrl: feed, currentVersion: '1.4.2', candidateVersion });
    assert.equal(decision.allowed, false, candidateVersion);
  }
});
test('update policy refuses a feed that is not https', () => {
  for (const value of ['http://updates.example.test/', 'ftp://updates.example.test/', 'https://user:pass@updates.example.test/',
    'https://updates.example.test/?channel=beta', 'https://updates.example.test/#x', 'https://localhost/gptdoc/', 'https://127.0.0.1/gptdoc/',
    '', null, undefined]) {
    assert.equal(updatePolicy({ feedUrl: value, currentVersion: '1.4.2', candidateVersion: '1.5.0' }).allowed, false, String(value));
  }
});
test('update policy accepts a higher https version', () => {
  const decision = updatePolicy({ feedUrl: feed, currentVersion: '1.4.2', candidateVersion: '1.5.0' });
  assert.equal(decision.allowed, true);
  assert.equal(decision.version, '1.5.0');
  assert.equal(decision.feedUrl, feed);
});

function fakeUpdater() {
  const listeners = {}, calls = [];
  return {
    calls,
    autoDownload: null, autoInstallOnAppQuit: null, allowPrerelease: null, allowDowngrade: null,
    on: (name, listener) => { listeners[name] = listener; },
    setFeedURL: value => calls.push(['feed', value]),
    checkForUpdates: () => { calls.push(['check']); return Promise.resolve(); },
    downloadUpdate: () => { calls.push(['download']); return Promise.resolve(); },
    quitAndInstall: (...value) => calls.push(['install', ...value]),
    emit: (name, value) => listeners[name]?.(value),
  };
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('updater stays off outside a packaged build or without a feed', () => {
  const fake = fakeUpdater();
  assert.equal(startUpdater({ isPackaged: false, feedUrl: feed, currentVersion: '1.0.0', autoUpdater: fake }).enabled, false);
  assert.equal(startUpdater({ isPackaged: true, feedUrl: null, currentVersion: '1.0.0', autoUpdater: fake }).enabled, false);
  assert.equal(startUpdater({ isPackaged: true, feedUrl: 'http://updates.example.test/', currentVersion: '1.0.0', autoUpdater: fake }).enabled, false);
  assert.equal(fake.calls.length, 0);
});
test('updater checks on launch and downloads only a newer version', async () => {
  const fake = fakeUpdater(), prompts = [];
  const updater = startUpdater({ isPackaged: true, feedUrl: feed, currentVersion: '1.4.2', autoUpdater: fake,
    prompt: async value => { prompts.push(value); return false; }, checkIntervalMs: CHECK_INTERVAL_MS });
  try {
    assert.equal(updater.enabled, true);
    assert.deepEqual(fake.calls[0], ['feed', { provider: 'generic', url: feed }]);
    await tick();
    assert.deepEqual(fake.calls[1], ['check']);
    assert.equal(fake.autoDownload, false); assert.equal(fake.autoInstallOnAppQuit, false);
    assert.equal(fake.allowDowngrade, false); assert.equal(fake.allowPrerelease, false);
    fake.emit('update-available', { version: '1.4.2' }); await tick();
    assert.equal(fake.calls.some(([name]) => name === 'download'), false);
    fake.emit('update-available', { version: '1.5.0' }); await tick();
    assert.equal(fake.calls.some(([name]) => name === 'download'), true);
    fake.emit('update-downloaded', { version: '1.4.1' }); await tick();
    assert.equal(prompts.length, 0);
    fake.emit('update-downloaded', { version: '1.5.0' }); await tick();
    assert.deepEqual(prompts, [{ kind: 'ready', version: '1.5.0' }]);
    assert.equal(fake.calls.some(([name]) => name === 'install'), false);
  } finally { updater.stop(); }
});
test('updater installs only after the person agrees and never during a recording', async () => {
  const fake = fakeUpdater(), prompts = [];
  let busy = true;
  const updater = startUpdater({ isPackaged: true, feedUrl: feed, currentVersion: '1.4.2', autoUpdater: fake,
    isBusy: () => busy, prompt: async value => { prompts.push(value); return true; } });
  try {
    fake.emit('update-downloaded', { version: '1.5.0' }); await tick();
    assert.deepEqual(prompts, [{ kind: 'busy', version: '1.5.0' }]);
    assert.equal(fake.calls.some(([name]) => name === 'install'), false);
    busy = false;
    fake.emit('update-downloaded', { version: '1.5.0' }); await tick();
    assert.deepEqual(prompts.at(-1), { kind: 'ready', version: '1.5.0' });
    assert.deepEqual(fake.calls.at(-1), ['install', false, true]);
  } finally { updater.stop(); }
});
test('updater never surfaces an error payload', () => {
  const fake = fakeUpdater();
  const updater = startUpdater({ isPackaged: true, feedUrl: feed, currentVersion: '1.4.2', autoUpdater: fake, prompt: async () => false });
  try { assert.doesNotThrow(() => fake.emit('error', new Error('network'))); } finally { updater.stop(); }
});
