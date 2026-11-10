/**
 * What GPTDoc and the helper say to each other, and what the helper accepts.
 *
 * A GPTDoc page talks to the helper with window.postMessage, so anything
 * running in that page can send these. That is the trust the page's own Copy
 * button already has. Nothing the helper holds ever goes back to a page: its
 * only replies are "I am here" and "taken" or "not taken".
 */
export const APP_SOURCE = 'gptdoc-app';
export const HELPER_SOURCE = 'gptdoc-emr-helper';
export const PROTOCOL_VERSION = 1;
export const TYPES = Object.freeze({
  ping: 'emr-helper/ping',
  pong: 'emr-helper/pong',
  offer: 'emr-helper/offer',
  ack: 'emr-helper/ack',
  clear: 'emr-helper/clear',
});

/** More than any note, less than a pasted chart. Counted in characters of JSON. */
export const MAX_OFFER_CHARS = 200_000;
export const MAX_SECTIONS = 40;

/**
 * Where GPTDoc runs. The script that listens to the page is registered for
 * exactly these (manifest.json carries the same list, and a test compares the
 * two), and the helper never types into one of them.
 */
export const GPTDOC_ORIGINS = Object.freeze([
  'https://gptdoc.ai',
  'https://www.gptdoc.ai',
  'http://localhost:4173',
  'http://localhost:5173',
  'http://localhost:8081',
  'http://127.0.0.1:4173',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:8081',
]);

/** @param {string | null | undefined} url */
export function originOf(url) {
  try {
    return new URL(url ?? '').origin;
  } catch {
    return null;
  }
}

/** @param {string | null | undefined} url */
export function isWebPage(url) {
  return /^https?:\/\//i.test(url ?? '');
}

/** @param {string | null | undefined} origin */
export function isGptdocOrigin(origin) {
  return GPTDOC_ORIGINS.includes(origin ?? '');
}

/** @returns {string | null} */
function text(value, max) {
  return typeof value === 'string' && value.length <= max ? value : null;
}

/**
 * The note as the helper will hold it, or null when the offer is not one it
 * accepts. Only the fields named here are kept, so a page cannot park anything
 * else in the helper.
 *
 * @returns {{ noteId: string, patientLabel: string, encounterDate: string, profileLabel: string, whole: string, sections: { heading: string, text: string }[] } | null}
 */
export function parseOffer(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  let size;
  try {
    size = JSON.stringify(payload).length;
  } catch {
    return null;
  }
  if (size > MAX_OFFER_CHARS) return null;

  const noteId = text(payload.noteId, 100);
  const patientLabel = text(payload.patientLabel, 200);
  const encounterDate = text(payload.encounterDate, 40);
  const profileLabel = text(payload.profileLabel, 100);
  const whole = text(payload.whole, MAX_OFFER_CHARS);
  if (!noteId || !patientLabel?.trim() || encounterDate === null || profileLabel === null || !whole?.trim()) return null;

  if (!Array.isArray(payload.sections) || payload.sections.length > MAX_SECTIONS) return null;
  const sections = [];
  for (const section of payload.sections) {
    const heading = text(section?.heading, 200);
    const body = text(section?.text, MAX_OFFER_CHARS);
    if (!heading?.trim() || !body?.trim()) return null;
    sections.push({ heading, text: body });
  }
  return { noteId, patientLabel, encounterDate, profileLabel, whole, sections };
}
