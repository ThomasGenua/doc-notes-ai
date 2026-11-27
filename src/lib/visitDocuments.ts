export type VisitDocumentKind = 'referral' | 'patient_take_home' | 'work_note' | 'gp_letter' | 'custom';

export interface VisitDocumentGrounding {
  blanksRemaining: number;
  verifiedNumbers: string[];
  unverifiedNumbers: string[];
}

export interface SavedVisitDocument {
  fromBundle?: boolean;
  id: string;
  noteId: string;
  patientId: string;
  kind: VisitDocumentKind;
  title: string;
  requestPrompt: string;
  content: string;
  language: string | null;
  version: number;
  updatedAt: string;
  grounding: VisitDocumentGrounding;
}

const NUMBER_TOKEN = /\b\d+(?:\.\d+)?(?:\s*(?:\/\s*\d+(?:\.\d+)?)?\s*(?:mg|mcg|µg|g|mL|L|mmol\/L|µmol\/L|umol\/L|mmHg|bpm|%|days?|weeks?|months?|years?|hours?|hr|cm|kg|lb|in|IU|units?))?\b/gi;

/** Client mirror of server/src/clinical/connected/visit-documents.ts checkVisitDocumentGrounding. */
export function checkVisitDocumentGroundingLocal(
  draft: string,
  note: string,
  transcript?: string | null,
): VisitDocumentGrounding {
  const blanksRemaining = (draft.match(/\*\*\*/g) ?? []).length;
  const sourceHaystack = `${note}\n${transcript ?? ''}`.toLowerCase().replace(/\s+/g, ' ');
  const rawTokens = draft.match(NUMBER_TOKEN) ?? [];
  const seen = new Set<string>();
  const verifiedNumbers: string[] = [];
  const unverifiedNumbers: string[] = [];

  for (const token of rawTokens) {
    const clean = token.toLowerCase().replace(/\s+/g, ' ').trim();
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

export const VISIT_DOCUMENT_KIND_LABELS: Record<VisitDocumentKind, string> = {
  referral: 'Referral letter',
  patient_take_home: 'Patient take-home',
  work_note: 'Work or school note',
  gp_letter: 'Family doctor update',
  custom: 'Custom document',
};
