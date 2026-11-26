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
module.exports = { validateConfig, validateUrl, validateFieldDictation, isTrustedFrame, validateSegment, UUID };
