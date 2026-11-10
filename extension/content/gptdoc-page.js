/**
 * GPTDoc EMR helper: the part that listens to a GPTDoc page.
 *
 * The browser runs this only on the GPTDoc addresses listed in manifest.json,
 * and only in the page itself, not in a frame inside it. It is the one way a
 * note reaches the helper: the page posts a message to itself, and this
 * passes it to the helper's background script.
 *
 * It answers the page with "I am here" and "taken" or "not taken", and with
 * nothing else. What the helper is holding never goes back to a page.
 *
 * A content script cannot import, so the names below repeat lib/protocol.js.
 * A test runs both against the same messages.
 */
(() => {
  const APP = 'gptdoc-app';
  const HELPER = 'gptdoc-emr-helper';
  const VERSION = 1;
  const MAX_OFFER_CHARS = 200000;

  const reply = (type, id, extra) => {
    window.postMessage({ source: HELPER, version: VERSION, type, id, ...extra }, window.location.origin);
  };

  /** To the background script. A helper that was reloaded under this page answers "not taken". */
  const pass = (message, id) => {
    Promise.resolve()
      .then(() => chrome.runtime.sendMessage(message))
      .then(
        (answer) => reply('emr-helper/ack', id, { ok: Boolean(answer && answer.ok), reason: answer ? answer.reason : 'no-answer' }),
        () => reply('emr-helper/ack', id, { ok: false, reason: 'helper-unavailable' }),
      );
  };

  window.addEventListener('message', (event) => {
    // The page talking to itself: not a frame inside it, not another window, not another site.
    if (event.source !== window || event.origin !== window.location.origin) return;
    const message = event.data;
    if (!message || typeof message !== 'object' || message.source !== APP || message.version !== VERSION) return;
    const id = typeof message.id === 'string' && message.id.length > 0 && message.id.length <= 100 ? message.id : null;
    if (!id) return;

    if (message.type === 'emr-helper/ping') {
      let helperVersion;
      try {
        helperVersion = chrome.runtime.getManifest().version;
      } catch {
        // Reloaded under this page: as good as not installed until the page reloads.
        return;
      }
      reply('emr-helper/pong', id, { helperVersion });
    } else if (message.type === 'emr-helper/offer') {
      let size = null;
      try {
        size = JSON.stringify(message.payload).length;
      } catch {
        // Nothing there, or nothing that can be sent on.
        size = null;
      }
      if (size === null || size > MAX_OFFER_CHARS) {
        reply('emr-helper/ack', id, { ok: false, reason: size === null ? 'not-accepted' : 'too-large' });
        return;
      }
      pass({ type: 'emr-helper/offer', payload: message.payload }, id);
    } else if (message.type === 'emr-helper/clear') {
      pass({ type: 'emr-helper/clear' }, id);
    }
  });
})();
