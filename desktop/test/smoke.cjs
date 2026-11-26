// Explicit local integration test. No real audio devices, patient records or AI.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { _electron } = require('../../node_modules/playwright');
async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gptdoc-desktop-smoke-'));
  const user = '11111111-1111-4111-8111-111111111111', other = '33333333-3333-4333-8333-333333333333';
  const server = http.createServer((request, response) => {
    if (request.url === '/auth/me') {
      const token = request.headers.authorization;
      if (!['Bearer synthetic-one', 'Bearer synthetic-two'].includes(token)) { response.writeHead(401); return response.end('{}'); }
      response.setHeader('Content-Type', 'application/json');
      return response.end(JSON.stringify({ user: { id: token === 'Bearer synthetic-one' ? user : other } }));
    }
    response.setHeader('Content-Type', 'text/html');
    response.end('<!doctype html><html><body>Synthetic desktop test</body></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let electron;
  try {
    await fs.mkdir(path.join(root, 'profile'));
    for (const file of ['main.cjs', 'preload.cjs', 'policy.cjs', 'vault.cjs', 'call-link.cjs','field-dictation.cjs','field-targets.cjs','updater.cjs']) await fs.copyFile(path.join(__dirname, '..', file), path.join(root, file));
    await fs.writeFile(path.join(root, 'config.json'), JSON.stringify({ development: true, appUrl: origin + '/app', apiUrl: origin }));
    await fs.writeFile(path.join(root, 'entry.cjs'), `const { app, BrowserWindow, shell, dialog } = require('electron');
      global.syntheticCallConfirmation = 0; global.syntheticOpenedCall = null;
      dialog.showMessageBox = async () => ({ response: global.syntheticCallConfirmation });
      shell.openExternal = async url => { global.syntheticOpenedCall = url; };
      app.setName('GPTDoc synthetic smoke'); app.setPath('userData', ${JSON.stringify(path.join(root, 'profile'))});
      BrowserWindow.prototype.show = function () {}; require('./main.cjs');`);
    const environment = { ...process.env }; delete environment.ELECTRON_RUN_AS_NODE;
    electron = await _electron.launch({ executablePath: require('../node_modules/electron'), args: [path.join(root, 'entry.cjs')], timeout: 60000,
      env: environment });
    const page = await electron.firstWindow({ timeout: 60000 });
    await page.waitForFunction(() => Boolean(window.gptdocDesktop));
    const surface = await page.evaluate(() => ({ node: typeof window.require, process: typeof window.process, keys: Object.keys(window.gptdocDesktop) }));
    assert.equal(surface.node, 'undefined'); assert.equal(surface.process, 'undefined'); assert.ok(!surface.keys.includes('invoke'));
    const preferences = await electron.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences());
    assert.equal(preferences.sandbox, true); assert.equal(preferences.contextIsolation, true); assert.equal(preferences.nodeIntegration, false);
    const outcome = await page.evaluate(async () => {
      const bridge = window.gptdocDesktop;
      await bridge.bindSession('synthetic-one');
      const cameraDenied = (await navigator.permissions.query({ name: 'camera' })).state === 'denied';
      const input = { id: crypto.randomUUID(), ownerId: '11111111-1111-4111-8111-111111111111', recordingId: crypto.randomUUID(), patientId: '22222222-2222-4222-8222-222222222222',
        visitId: crypto.randomUUID(), appointmentId: null,
        sequence: 0, durationSeconds: 1, bytes: new Uint8Array(32000).fill(42) };
      await bridge.putRecovery(input); await bridge.putRecovery(input);
      const rows = await bridge.listRecovery(), saved = await bridge.readRecovery(input.id);
      await bridge.lock(); let locked = false;
      try { await bridge.listRecovery(); } catch { locked = true; }
      await bridge.bindSession('synthetic-two'); const otherRows = await bridge.listRecovery();
      let staleWriteDenied = false; try { await bridge.putRecovery(input); } catch { staleWriteDenied = true; }
      await bridge.bindSession('synthetic-one'); await bridge.removeRecovery(input.id);
      return { count: rows.length, byte: saved.bytes[0], length: saved.bytes.length, cameraDenied, locked, staleWriteDenied, other: otherRows.length, remaining: (await bridge.listRecovery()).length };
    });
    assert.deepEqual(outcome, { count: 1, byte: 42, length: 32000, cameraDenied: true, locked: true, staleWriteDenied: true, other: 0, remaining: 0 });
    assert.equal(await page.evaluate(async()=> (await window.gptdocDesktop.capabilities()).fieldDictation),false);
    assert.equal(await page.evaluate(async()=>{try{await window.gptdocDesktop.armField({id:crypto.randomUUID(),patientId:crypto.randomUUID(),text:'Synthetic',reviewed:true});return false;}catch{return true;}}),true);
    assert.equal(await page.evaluate(() => window.gptdocDesktop.openCall('https://clinic.example.test/synthetic')), false);
    await electron.evaluate(() => { global.syntheticCallConfirmation = 1; });
    assert.equal(await page.evaluate(() => window.gptdocDesktop.openCall('https://clinic.example.test/synthetic')), true);
    assert.equal(await electron.evaluate(() => global.syntheticOpenedCall), 'https://clinic.example.test/synthetic');
    assert.equal(await page.evaluate(async () => { try { await window.gptdocDesktop.openCall('file:///synthetic'); return false; } catch { return true; } }), true);
    await page.evaluate(() => { window.open('https://example.invalid'); location.href = 'https://example.invalid'; });
    assert.equal(page.url(), origin + '/app'); assert.equal(electron.windows().length, 1);
    await electron.evaluate(({ powerMonitor }) => powerMonitor.emit('lock-screen'));
    assert.equal(await page.evaluate(async () => { try { await window.gptdocDesktop.listRecovery(); return false; } catch { return true; } }), true);
    console.log('PASS: real Electron sandbox/preload, OS-encrypted vault, account switch, lock and navigation containment. Audio hardware not tested.');
  } finally {
    if (electron) await electron.close();
    await new Promise(resolve => server.close(resolve));
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
main().catch(error => { console.error('Desktop synthetic smoke failed:', error.message); process.exitCode = 1; });
