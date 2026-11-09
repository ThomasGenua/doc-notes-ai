/**
 * Legacy, best-effort identifier redaction. NOT a privacy boundary and NOT used
 * by automatic error reporting (which accepts fixed codes only).
 *
 * Client errors currently reach an in-memory ring buffer and `console.error`,
 * so a physician hitting a crash mid-encounter produces no signal anywhere the
 * team can see. Sending them somewhere is the obvious fix and the reason it has
 * not been done casually: on an EHR, an error is one of the most likely places
 * for patient data to end up. A message can be
 * `Failed to save note for Margaret Okonkwo`, a URL can carry a patient id, a
 * React stack can name a component prop, and a rejected query can echo a row.
 *
 * The honest framing is that this is damage limitation, not a guarantee. The
 * real control is not writing PHI into an error message in the first place;
 * this exists because that will not hold forever across 257 components.
 *
 * The rules below are deliberately aggressive and lossy. Losing a
 * potentially useful detail is the correct trade against transmitting a patient
 * identifier to a log aggregator that has none of the audit, retention or
 * residency guarantees the database has.
 */

/** Anything longer than this is a payload, not an error message. */
const MAX_MESSAGE = 500;
const MAX_STACK = 4000;

const REDACTIONS: Array<[RegExp, string]> = [
  // UUIDs â€” patient_id, physician_id, note ids. The single most likely
  // identifier to appear, because every route param and every failed query
  // filter carries one.
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>'],

  // Email addresses: patients in the portal, clinicians everywhere.
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '<email>'],

  // JWTs. An access token in an error message is a live credential, which is
  // worse than the PHI this file is mostly about.
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '<token>'],

  // Long digit runs: health card numbers, phone numbers, account numbers.
  // Deliberately catches some innocent numbers â€” a timestamp, a byte count â€”
  // because the alternative is trying to distinguish a health card from a
  // millisecond epoch inside a free-text message, which cannot be done
  // reliably and fails in the direction that transmits the health card.
  [/\b\d{7,}\b/g, '<digits>'],

  // Dates of birth in the common written forms.
  [/\b\d{4}-\d{2}-\d{2}\b/g, '<date>'],
  [/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g, '<date>'],
];

function redact(value: string): string {
  return REDACTIONS.reduce((acc, [pattern, replacement]) => acc.replace(pattern, replacement), value);
}

/**
 * Reduces a URL to its path, with the query string and fragment removed
 * outright rather than redacted.
 *
 * Everything useful for debugging is in the path â€” which screen the clinician
 * was on. Everything dangerous is in the query: `?patient=â€¦`, `?q=<search
 * terms>`, and the search box on this app is used for patient names. Path
 * segments are still redacted, because routes carry ids.
 */
export function scrubUrl(raw: string): string {
  try {
    const url = new URL(raw, 'http://local');
    return redact(url.pathname) || '/';
  } catch {
    return '<unparseable-url>';
  }
}

export interface ScrubbedError {
  message: string;
  stack?: string;
  url: string;
  source: string;
}

export function scrubError(input: {
  message: string;
  stack?: string | undefined;
  url?: string | undefined;
  source: string;
}): ScrubbedError {
  const scrubbed: ScrubbedError = {
    message: redact(input.message).slice(0, MAX_MESSAGE),
    url: scrubUrl(input.url ?? ''),
    source: input.source.slice(0, 32),
  };

  if (input.stack) {
    // Stacks are redacted the same way and truncated. They are the most useful
    // field and also the longest, and a stack frame can carry a URL with a
    // query string in it from a bundler source map.
    scrubbed.stack = redact(input.stack).slice(0, MAX_STACK);
  }

  return scrubbed;
}

/**
 * Scrubs identifiers from clinical text before it is sent to an AI provider
 * or another external path. Reuses the same redaction rules as error reporting,
 * and optionally replaces known patient/clinician name tokens.
 */
export function scrubIdentifiers(text: string, knownNames: readonly string[] = []): string {
  let out = redact(text);
  for (const raw of knownNames) {
    const name = raw?.trim();
    if (!name || name.length < 2) continue;
    const parts = name.split(/\s+/).filter((p) => p.length >= 2);
    const patterns = [name, ...parts].filter((p, i, arr) => arr.indexOf(p) === i);
    for (const part of patterns) {
      const escaped = part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      out = out.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), '<name>');
    }
  }
  return out;
}
