export const VISIT_DOCUMENT_KINDS = ['referral', 'patient_take_home', 'work_note', 'gp_letter', 'custom'] as const;
export type VisitDocumentKind = (typeof VISIT_DOCUMENT_KINDS)[number];

export interface VisitDocumentGrounding {
  blanksRemaining: number;
  verifiedNumbers: string[];
  unverifiedNumbers: string[];
}

const NUMBER_TOKEN = /\b\d+(?:\.\d+)?(?:\s*(?:\/\s*\d+(?:\.\d+)?)?\s*(?:mg|mcg|µg|g|mL|L|mmol\/L|µmol\/L|umol\/L|mmHg|bpm|%|days?|weeks?|months?|years?|hours?|hr|cm|kg|lb|in|IU|units?))?\b/gi;

function normalizeToken(raw: string): string {
  return raw.toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Deterministic fact check for a drafted visit document against the visit's
 * note and transcript. Highlights remaining `***` blanks and any numeric
 * measurement, dose or duration that does not appear in the source visit text.
 * Advisory only — never replaces clinician reading.
 */
export function checkVisitDocumentGrounding(
  draft: string,
  note: string,
  transcript: string | null | undefined,
): VisitDocumentGrounding {
  const blanksRemaining = (draft.match(/\*\*\*/g) ?? []).length;
  const sourceHaystack = `${note}\n${transcript ?? ''}`.toLowerCase().replace(/\s+/g, ' ');
  const rawTokens = draft.match(NUMBER_TOKEN) ?? [];
  const seen = new Set<string>();
  const verifiedNumbers: string[] = [];
  const unverifiedNumbers: string[] = [];

  for (const token of rawTokens) {
    const clean = normalizeToken(token);
    // Ignore isolated single-digit list markers like "1" or "2" without units.
    if (/^\d$/.test(clean) || seen.has(clean)) continue;
    seen.add(clean);
    const bareNumber = clean.match(/^\d+(?:\.\d+)?/)?.[0] ?? clean;
    if (sourceHaystack.includes(clean) || (clean.includes(' ') && sourceHaystack.includes(bareNumber))) {
      verifiedNumbers.push(token.trim());
    } else {
      unverifiedNumbers.push(token.trim());
    }
  }

  return { blanksRemaining, verifiedNumbers, unverifiedNumbers };
}
