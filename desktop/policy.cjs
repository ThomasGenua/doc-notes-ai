const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function validateUrl(value, development = false) {
  const url = new URL(value);
  if (url.username || url.password || url.hash || url.search) throw new Error('URL must not contain credentials, query or fragment');
  if (url.protocol !== 'https:' && !(development && url.protocol === 'http:' && LOCAL.has(url.hostname))) {
    throw new Error('HTTPS is required except for explicit local development');
  }
  return url;
}
// Auto-update policy. Pure functions so the same rules can be unit tested
// without Electron, a feed or a network. They never install anything and
// never verify a signature themselves; the operating system and
// electron-builder's publisher check remain the only signature authority.
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
function parseVersion(value) {
  const match = typeof value === 'string' ? SEMVER.exec(value.trim()) : null;
  if (!match) throw new Error('Expected a semantic version such as 1.4.2');
  return { core: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4] ? match[4].split('.') : [] };
}
function compareVersions(left, right) {
  const a = parseVersion(left), b = parseVersion(right);
  for (let index = 0; index < 3; index++) if (a.core[index] !== b.core[index]) return a.core[index] < b.core[index] ? -1 : 1;
  if (!a.pre.length || !b.pre.length) return a.pre.length === b.pre.length ? 0 : (a.pre.length ? -1 : 1);
  for (let index = 0; index < Math.max(a.pre.length, b.pre.length); index++) {
    const l = a.pre[index], r = b.pre[index];
    if (l === undefined) return -1;
    if (r === undefined) return 1;
    if (l === r) continue;
    const ln = /^\d+$/.test(l), rn = /^\d+$/.test(r);
    if (ln && rn) return Number(l) < Number(r) ? -1 : 1;
    if (ln !== rn) return ln ? -1 : 1;
    return l < r ? -1 : 1;
  }
  return 0;
}
function validateUpdateFeed(value) {
  if (value === undefined || value === null || value === '') throw new Error('An HTTPS update feed is required');
  const url = validateUrl(value, false);
  if (url.protocol !== 'https:') throw new Error('The update feed must use https');
  if (!url.hostname || LOCAL.has(url.hostname) || url.hostname.endsWith('.localhost')) throw new Error('The update feed must name a public HTTPS host');
  return url;
}
// Refuses equal and lower versions, malformed versions, missing feeds and any
// feed that is not https. Returns a decision instead of throwing so a caller
// can stay running with updates disabled.
function updatePolicy({ currentVersion, candidateVersion, feedUrl } = {}) {
  try {
    const feed = validateUpdateFeed(feedUrl);
    if (candidateVersion === undefined) return { allowed: true, feedUrl: feed.href };
    if (compareVersions(candidateVersion, currentVersion) <= 0) {
      return { allowed: false, feedUrl: feed.href, reason: 'The offered version is not newer than the running version' };
    }
    return { allowed: true, feedUrl: feed.href, version: candidateVersion };
  } catch (error) {
    return { allowed: false, reason: error.message };
  }
}
function validateFieldDictation(input) {
  const off = { enabled: false, targets: { pssuite: false, accuro: false }, valid: false };
  // Absent is a valid "everything off" config: it leaves verified Notepad/
  // TextEdit behind the existing development flag and enables no EMR target.
  if (input === undefined) return { ...off, valid: true };
  if (!input || typeof input !== 'object' || Array.isArray(input)) return off;
  if (typeof input.enabled !== 'boolean') return off;
  if (!input.targets || typeof input.targets !== 'object' || Array.isArray(input.targets)) return off;
  const targets = {};
  for (const id of ['pssuite', 'accuro']) {
    if (typeof input.targets[id] !== 'boolean') return off;
    targets[id] = input.targets[id];
  }
  return { enabled: input.enabled, targets, valid: true };
}
function validateConfig(input) {
  const development = input.development === true;
  const appUrl = validateUrl(input.appUrl, development);
  const apiUrl = validateUrl(input.apiUrl, development);
  if (apiUrl.pathname !== '/') throw new Error('API URL must be an origin');
  const updateUrl = input.updateUrl ? validateUrl(input.updateUrl, false).href : null;
  const serveBundledUi = input.serveBundledUi === true;
  if (serveBundledUi && (!development || appUrl.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(appUrl.hostname) || Number(appUrl.port) < 1024)) {
    throw new Error('Bundled development UI must use an explicit loopback port above 1023');
  }
  return { appUrl: appUrl.href, appOrigin: appUrl.origin, apiUrl: apiUrl.origin, development, serveBundledUi, updateUrl,
    publisherName: input.publisherName || null, fieldDictation: validateFieldDictation(input.fieldDictation) };
}
function isTrustedFrame(event, window, origin) {
  try {
    return Boolean(window && !window.isDestroyed() && event.senderFrame &&
      event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame &&
      new URL(event.senderFrame.url).origin === origin);
  } catch { return false; }
}
function validateSegment(input) {
  if (!input || !UUID.test(input.ownerId) || !UUID.test(input.recordingId) || !UUID.test(input.patientId) || !UUID.test(input.visitId) || (input.appointmentId !== null && !UUID.test(input.appointmentId)) ||
      !UUID.test(input.id) || !Number.isInteger(input.sequence) || input.sequence < 0 || input.sequence > 9999 ||
      !Number.isFinite(input.durationSeconds) || input.durationSeconds <= 0 || input.durationSeconds > 120 ||
      !(input.bytes instanceof Uint8Array) || input.bytes.byteLength < 2 || input.bytes.byteLength > 4 * 1024 * 1024 ||
      input.bytes.byteLength % 2 !== 0 ||
      Math.abs(input.bytes.byteLength / 32000 - input.durationSeconds) > 0.001) throw new Error('Invalid recovery segment');
  return input;
}
module.exports = { validateConfig, validateUrl, validateFieldDictation, isTrustedFrame, validateSegment, UUID,
  validateUpdateFeed, updatePolicy, compareVersions };
