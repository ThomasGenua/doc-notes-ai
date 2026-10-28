const { app, BrowserWindow, ipcMain, desktopCapturer, dialog, safeStorage, globalShortcut, powerMonitor, powerSaveBlocker, shell } = require('electron');
const path = require('node:path');
const { validateConfig, isTrustedFrame, UUID } = require('./policy.cjs');
const { RecoveryVault } = require('./vault.cjs');
const config = validateConfig(require('./config.json'));
let window, account = null, epoch = 0, recording = false, blocker = null, accountTimer = null;
function lock() {
  account = null; ++epoch;
  clearTimeout(accountTimer); accountTimer = null;
  recording = false;
  if (blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null; }
  if (window && !window.isDestroyed()) window.webContents.send('gptdoc:locked');
}
function trusted(event) {
  if (!isTrustedFrame(event, window, config.appOrigin)) throw new Error('Untrusted desktop request');
}
function currentAccount() {
  if (!account) throw new Error('Sign in online to unlock local recovery');
  return account;
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { window?.show(); window?.focus(); });
  app.whenReady().then(async () => {
    if (!['win32', 'darwin'].includes(process.platform)) throw new Error('This development client supports Windows and macOS only');
    if (config.serveBundledUi) {
      const url = new URL(config.appUrl);
      const root = app.isPackaged ? path.join(process.resourcesPath, 'web') : path.join(__dirname, '../dist');
      const server = await require('./web-server.cjs').serveBundledUi(root, Number(url.port), url.hostname);
      app.on('will-quit', () => server.close());
    }
    const vault = new RecoveryVault(path.join(app.getPath('userData'), 'recovery-v1'), {
      available: () => safeStorage.isAsyncEncryptionAvailable(),
      encrypt: value => safeStorage.encryptStringAsync(value),
      decrypt: value => safeStorage.decryptStringAsync(value),
    });
    window = new BrowserWindow({
      width: 1280, height: 900, minWidth: 800, minHeight: 600, show: false,
      title: 'GPTDoc — Development',
      webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true,
        nodeIntegration: false, webSecurity: true, webviewTag: false, partition: 'gptdoc-development' },
    });
    const ses = window.webContents.session;
    ses.setPermissionCheckHandler((contents, permission, origin, details) =>
      Boolean(account) && contents === window.webContents && origin === config.appOrigin && details.isMainFrame &&
      (permission === 'display-capture' || (permission === 'media' && details.mediaType === 'audio')));
    ses.setPermissionRequestHandler((contents, permission, callback, details) => {
      try {
        const allowed = contents === window.webContents && details.isMainFrame &&
          new URL(details.requestingUrl).origin === config.appOrigin && Boolean(account) &&
          (permission === 'display-capture' || (permission === 'media' &&
            details.mediaTypes?.includes('audio') && !details.mediaTypes.includes('video')));
        callback(Boolean(allowed));
      } catch { callback(false); }
    });
    // Explicit native confirmation every time. Never silently selects a screen
    // or starts capture just because a web page requested it.
    ses.setDisplayMediaRequestHandler(async (request, callback) => {
      try {
        if (request.frame !== window.webContents.mainFrame || request.securityOrigin !== config.appOrigin || !request.userGesture || !account) return callback({});
        const captureEpoch = epoch;
        const choice = await dialog.showMessageBox(window, {
          type: 'warning', buttons: ['Cancel', 'Share system audio'], defaultId: 0, cancelId: 0,
          message: 'Share system audio with GPTDoc?',
          detail: 'Continue only for the audio check or consultation recording you intentionally started and agreed with everyone present. An audio check does not give consent for AI recording. System audio can include other apps and notifications. Use headphones and close unrelated calls. No video is saved.',
        });
        if (choice.response !== 1 || !account || captureEpoch !== epoch) return callback({});
        const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
        if (!sources[0] || !account || captureEpoch !== epoch) return callback({});
        callback({ video: sources[0], audio: 'loopback' });
      } catch { callback({}); }
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    ipcMain.handle('gptdoc:open-call', require('./call-link.cjs').createCallOpener({
      validateSender: trusted,
      identity: () => `${currentAccount()}:${epoch}`,
      confirm: async origin => (await dialog.showMessageBox(window, {
        type: 'question', buttons: ['Cancel', 'Open in browser'], defaultId: 0, cancelId: 0,
        message: 'Open this clinic call link in your browser?',
        detail: `Destination: ${origin}\nOnly continue if you recognize this clinic-approved destination. The external site controls any subsequent redirects. No recording starts here.`,
      })).response === 1,
      open: url => shell.openExternal(url),
    }));
    window.webContents.on('will-navigate', (event, url) => {
      if (new URL(url).origin !== config.appOrigin) event.preventDefault();
    });
    window.webContents.on('will-redirect', (event, url) => {
      if (new URL(url).origin !== config.appOrigin) event.preventDefault();
    });
    window.webContents.on('will-attach-webview', event => event.preventDefault());
    window.webContents.on('render-process-gone', lock);
    window.webContents.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => { if (mainFrame && !inPlace) lock(); });
    window.on('close', event => {
      if (recording && dialog.showMessageBoxSync(window, { type: 'warning', buttons: ['Keep recording', 'Close app'],
        defaultId: 0, cancelId: 0, message: 'Recording is still active. Closing can lose the audio not yet saved.' }) === 0) event.preventDefault();
    });
    window.once('ready-to-show', () => window.show());
    ipcMain.handle('gptdoc:capabilities', event => {
      trusted(event);
      return { apiOrigin: config.apiUrl, platform: process.platform, development: config.development, systemAudio: true, offlineRecovery: true, automaticUpdates: false };
    });
    ipcMain.handle('gptdoc:bind-session', async (event, token) => {
      trusted(event);
      const bindingEpoch = ++epoch;
      account = null;
      try {
      if (typeof token !== 'string' || token.length > 8192) throw new Error('Invalid session');
      const response = await fetch(config.apiUrl + '/auth/me', {
        headers: { Authorization: 'Bearer ' + token }, redirect: 'error', signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) { if (bindingEpoch === epoch) lock(); throw new Error('Sign in again to unlock desktop recovery'); }
      const body = await response.json();
      if (!UUID.test(body.user?.id)) throw new Error('Invalid account response');
      if (bindingEpoch !== epoch) throw new Error('Session changed during verification');
      await vault.list(body.user.id); // Prove the OS key can actually be unlocked.
      if (bindingEpoch !== epoch) throw new Error('Session changed during verification');
      account = body.user.id;
      clearTimeout(accountTimer);
      accountTimer = setTimeout(lock, 8 * 60 * 60 * 1000);
      accountTimer.unref();
      return { userId: account };
      } catch (error) { if (bindingEpoch === epoch) lock(); throw error; }
    });
    ipcMain.handle('gptdoc:lock', event => { trusted(event); lock(); });
    for (const [name, method] of [['recovery-put', 'put'], ['recovery-list', 'list'], ['recovery-read', 'read'], ['recovery-remove', 'remove']]) {
      ipcMain.handle('gptdoc:' + name, async (event, input) => {
        trusted(event); const owner = currentAccount(); const operationEpoch = epoch;
        const result = await vault[method](owner, input);
        if (operationEpoch !== epoch || owner !== account) throw new Error('Account changed during recovery operation');
        return result;
      });
    }
    ipcMain.handle('gptdoc:recording-state', (event, active) => {
      trusted(event);
      if (typeof active !== 'boolean') throw new Error('Invalid recording state');
      if (active) currentAccount();
      recording = active;
      if (active && blocker === null) blocker = powerSaveBlocker.start('prevent-app-suspension');
      if (!active && blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null; }
    });
    globalShortcut.register('CommandOrControl+Shift+Space', () => {
      window.show(); window.focus(); window.webContents.send('gptdoc:open-dictation');
    });
    powerMonitor.on('lock-screen', lock);
    powerMonitor.on('suspend', lock);
    // Expiry is enforced on access and while the app runs. A powered-off device
    // can only purge on the next launch; this is not a remote-wipe service.
    const purge = () => vault.purgeExpired().catch(() => {
      if (window && !window.isDestroyed()) window.webContents.send('gptdoc:recovery-error');
    });
    await purge();
    const retentionTimer = setInterval(purge, 60_000);
    retentionTimer.unref();
    await window.loadURL(config.appUrl);
  }).catch(() => {
    dialog.showErrorBox('GPTDoc could not start', 'Check the development configuration and operating-system permissions. No patient data is included in this error.');
    app.quit();
  });
  app.on('will-quit', () => { globalShortcut.unregisterAll(); lock(); });
  app.on('window-all-closed', () => app.quit());
}
