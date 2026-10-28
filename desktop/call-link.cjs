// This is the only external navigation capability. Never reuse it for arbitrary
// window.open requests, custom schemes, or links from subframes.
function callUrl(value) {
  if (typeof value !== 'string' || value.length > 2048 || !/^https:\/\//i.test(value) || /[\s\\\x00-\x1f\x7f]/.test(value)) throw new Error('Invalid call link');
  const url = new URL(value);
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) throw new Error('Invalid call link');
  return url;
}
function createCallOpener({ validateSender, identity, confirm, open }) {
  let pending = false;
  return async (event, value) => {
    validateSender(event);
    const owner = identity();
    const url = callUrl(value);
    if (pending) throw new Error('A call-link confirmation is already open');
    pending = true;
    try {
      // Display only the canonical origin: meeting paths/queries can contain PHI
      // or access tokens. Native confirmation supplies the deliberate user act.
      if (!await confirm(url.origin)) return false;
      validateSender(event);
      if (identity() !== owner) throw new Error('Session changed before opening the call');
      await open(url.href);
      return true;
    } finally { pending = false; }
  };
}
module.exports = { callUrl, createCallOpener };
