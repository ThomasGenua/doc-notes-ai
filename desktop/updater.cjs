// Auto-update wiring. Signature and artifact integrity stay with
// electron-updater and the operating system: this module never inspects a
// certificate, never downloads a file itself and sends no telemetry. It only
// applies the version/feed policy, downloads in the background and asks the
// person before restarting.
const { updatePolicy } = require('./policy.cjs');
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
function startUpdater({ isPackaged, feedUrl, currentVersion, autoUpdater, prompt,
  isBusy = () => false, checkIntervalMs = CHECK_INTERVAL_MS }) {
  const disabled = reason => ({ enabled: false, reason, check() {}, stop() {}, state: { downloaded: false, version: null } });
  if (!isPackaged) return disabled('Development builds are never updated automatically');
  if (!autoUpdater) return disabled('electron-updater is not installed');
  const launch = updatePolicy({ feedUrl });
  if (!launch.allowed) return disabled(launch.reason);
  const feed = launch.feedUrl;
  const state = { downloaded: false, version: null };
  // Download only after the policy accepts the version; install only when the
  // person agrees and no recording is in progress.
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.allowPrerelease = false;
  autoUpdater.allowDowngrade = false;
  autoUpdater.setFeedURL({ provider: 'generic', url: feed });
  const accept = info => updatePolicy({ feedUrl: feed, currentVersion, candidateVersion: info && info.version });
  autoUpdater.on('update-available', info => {
    const decision = accept(info);
    if (!decision.allowed) return;
    state.version = decision.version;
    Promise.resolve().then(() => autoUpdater.downloadUpdate()).catch(() => {});
  });
  autoUpdater.on('update-downloaded', info => {
    const decision = accept(info);
    if (!decision.allowed) return;
    state.version = decision.version;
    state.downloaded = true;
    if (isBusy()) { void prompt({ kind: 'busy', version: state.version }); return; }
    Promise.resolve(prompt({ kind: 'ready', version: state.version })).then(restart => {
      if (restart === true) autoUpdater.quitAndInstall(false, true);
    }).catch(() => {});
  });
  // A failed check or download leaves the running app alone. No error text is
  // collected, logged to a server or attached to patient data.
  autoUpdater.on('error', () => {});
  const check = () => { Promise.resolve().then(() => autoUpdater.checkForUpdates()).catch(() => {}); };
  check();
  const timer = setInterval(check, checkIntervalMs);
  if (timer.unref) timer.unref();
  return { enabled: true, feedUrl: feed, check, stop() { clearInterval(timer); }, state };
}
module.exports = { startUpdater, CHECK_INTERVAL_MS };
