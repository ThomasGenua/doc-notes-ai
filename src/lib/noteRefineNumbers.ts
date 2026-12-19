/**
 * Deterministic numeric dose, vital and measurement preservation check for
 * AI-assisted note revisions (`NoteRefineDialog`).
 *
 * Scoped edits check whether stray sections moved; this checks whether a
 * revision quietly dropped a documented dose/measurement or introduced a new
 * number absent from both the original note and the visit transcript. Advisory
 * only — the clinician always decides what belongs in the chart.
 */

const CLINICAL_NUMBER =
  /\b\d+(?:\.\d+)?(?:\s*\/\s*\d+(?:\.\d+)?)?(?:\s*(?:mg|mcg|µg|ug|g|mL|ml|L|mmol\/L|µmol\/L|umol\/L|mg\/dL|g\/L|g\/dL|U\/L|IU|units?|mmHg|bpm|%|°C|C|days?|weeks?|wks?|months?|mos?|years?|yrs?|hours?|hrs?|min|cm|kg|lb|in))?\b/gi;

function normalizeToken(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\s*\/\s*/g, '/')
    .replace(/\s+/g, ' ')
    .replace(/(\d)(mg|mcg|µg|ug|ml|mmhg|bpm|cm|kg|lb)\b/g, '$1 $2')
    .trim();
}

function extractTokens(text: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const raw of text.match(CLINICAL_NUMBER) ?? []) {
    const clean = normalizeToken(raw);
    // Ignore bare single-digit list markers ("1", "2") or years ("2026") without clinical units.
    if (/^\d$/.test(clean) || /^(?:19|20)\d{2}$/.test(clean)) continue;
    if (!map.has(clean)) map.set(clean, raw.trim());
  }
  return map;
}

function presentInHaystack(clean: string, haystack: string): boolean {
  if (haystack.includes(clean)) return true;
  // Also tolerate spacing variants like "500mg" vs "500 mg" or bare numeric value when unit was moved.
  const compact = clean.replace(/\s+/g, '');
  if (haystack.replace(/\s+/g, '').includes(compact)) return true;
  const bare = clean.match(/^\d+(?:\.\d+)?(?:\/\d+(?:\.\d+)?)?/)?.[0];
  if (bare && bare.length >= 2 && new RegExp(`(?<!\\d)${bare.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`).test(haystack)) {
    return true;
  }
  return false;
}

export interface RevisionNumberCheck {
  /** Clinical numbers/doses present in the original note that disappeared in the revision. */
  dropped: string[];
  /** Clinical numbers/doses newly added by the revision that appear in neither the note nor transcript. */
  addedUnverified: string[];
}

export function compareRevisionNumbers(
  before: string,
  after: string,
  transcript?: string | null,
): RevisionNumberCheck {
  const beforeTokens = extractTokens(before);
  const afterTokens = extractTokens(after);
  const afterHaystack = normalizeToken(after);
  const sourceHaystack = normalizeToken(`${before}\n${transcript ?? ''}`);

  const dropped: string[] = [];
  for (const [clean, display] of beforeTokens) {
    if (!presentInHaystack(clean, afterHaystack)) {
      dropped.push(display);
    }
  }

  const addedUnverified: string[] = [];
  for (const [clean, display] of afterTokens) {
    if (!beforeTokens.has(clean) && !presentInHaystack(clean, sourceHaystack)) {
      addedUnverified.push(display);
    }
  }

  return { dropped, addedUnverified };
}
