/**
 * Instant, deterministic, zero-AI chart completeness and clinical safety audit.
 *
 * Runs locally in the browser against the current note draft (and optional
 * visit transcript) without sending data anywhere or fabricating findings:
 *   1. Counts remaining `***` placeholders.
 *   2. Flags sentences naming a paired anatomic structure without laterality
 *      (left/right/bilateral) so ambiguous chart entries are caught before sign-off.
 *   3. Highlights clinical doses/vitals/measurements spoken in the transcript
 *      that do not appear in the note.
 *   4. Checks whether a note containing a Plan section documents follow-up
 *      timing or return precautions (advisory only).
 */

const PAIRED_ANATOMY =
  /\b(knee|shoulder|hip|ankle|wrist|elbow|ear|eye|lung|breast|foot|hand|leg|arm|thumb|ovary|kidney|carotid|calf|thigh|forearm|flank|tympanic membrane)\b/i;

const LATERALITY =
  /\b(left|right|bilateral(?:ly)?|both|ipsilateral|contralateral|unilateral|b\/l|l\s+sided|r\s+sided|gauche|droit(?:e)?|bilatéral(?:e|ement)?)\b/i;

const CLINICAL_NUMBER =
  /\b\d+(?:\.\d+)?(?:\s*\/\s*\d+(?:\.\d+)?)?\s*(?:mg|mcg|µg|ug|g|mL|ml|mmol\/L|µmol\/L|umol\/L|mg\/dL|g\/L|U\/L|IU|mmHg|bpm|%|°C|days?|weeks?|wks?|months?|hours?|cm|kg|lb)\b/gi;

const PLAN_SECTION = /(?:^|\n)\s*(?:#+\s*)?(?:plan|management\s+plan|treatment\s+and\s+follow-?up|disposition|rehab\s+and\s+intervention\s+plan)\s*:?/i;

const FOLLOWUP_OR_PRECAUTIONS =
  /\b(follow[\s-]?up|return\s+(?:in|to|if|precautions?)|reassess|recheck|see\s+(?:in|back)|ed\s+if|emergency\s+(?:if|department)|red\s+flags?|call\s+(?:clinic|911|office)|suivi|consignes?\s+de\s+retour|urgence)\b/i;

function normalize(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\s*\/\s*/g, '/')
    .replace(/\s+/g, ' ')
    .replace(/(\d)(mg|mcg|µg|ug|ml|mmhg|bpm|cm|kg|lb)\b/g, '$1 $2')
    .trim();
}

export interface LateralityWarning {
  structure: string;
  excerpt: string;
}

export interface VisitCompletenessAudit {
  blanksCount: number;
  lateralityWarnings: LateralityWarning[];
  transcriptNumbersOmitted: string[];
  missingFollowUpNotice: boolean;
}

export function auditVisitCompleteness(
  note: string,
  transcript?: string | null,
): VisitCompletenessAudit {
  const trimmed = note.trim();
  if (!trimmed) {
    return {
      blanksCount: 0,
      lateralityWarnings: [],
      transcriptNumbersOmitted: [],
      missingFollowUpNotice: false,
    };
  }

  const blanksCount = (trimmed.match(/\*\*\*/g) ?? []).length;

  // Check sentences for paired anatomic terms without stated laterality.
  const lateralityWarnings: LateralityWarning[] = [];
  const seenStructures = new Set<string>();
  const sentences = trimmed
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 6);

  for (const sentence of sentences) {
    // Skip section headings like "Musculoskeletal exam:" or "Eye exam:".
    if (/^[A-Za-z0-9 /&()-]{2,40}:$/.test(sentence)) continue;
    const match = PAIRED_ANATOMY.exec(sentence);
    if (!match) continue;
    if (LATERALITY.test(sentence)) continue;
    const structure = match[1]!.toLowerCase();
    if (seenStructures.has(structure)) continue;
    seenStructures.add(structure);
    lateralityWarnings.push({
      structure,
      excerpt: sentence.length > 140 ? `${sentence.slice(0, 137)}…` : sentence,
    });
    if (lateralityWarnings.length >= 6) break;
  }

  // Flag unit-bearing clinical measurements/doses in the transcript that never appear in the note.
  const transcriptNumbersOmitted: string[] = [];
  if (transcript?.trim()) {
    const noteHaystack = normalize(trimmed);
    const noteCompact = noteHaystack.replace(/\s+/g, '');
    const seenTokens = new Set<string>();
    for (const raw of transcript.match(CLINICAL_NUMBER) ?? []) {
      const clean = normalize(raw);
      if (seenTokens.has(clean)) continue;
      seenTokens.add(clean);
      const compact = clean.replace(/\s+/g, '');
      const bare = clean.match(/^\d+(?:\.\d+)?(?:\/\d+(?:\.\d+)?)?/)?.[0];
      const present =
        noteHaystack.includes(clean) ||
        noteCompact.includes(compact) ||
        (bare != null &&
          bare.length >= 2 &&
          new RegExp(`(?<!\\d)${bare.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`).test(noteHaystack));
      if (!present) {
        transcriptNumbersOmitted.push(raw.trim());
        if (transcriptNumbersOmitted.length >= 10) break;
      }
    }
  }

  const hasPlan = PLAN_SECTION.test(trimmed);
  const missingFollowUpNotice = hasPlan && !FOLLOWUP_OR_PRECAUTIONS.test(trimmed);

  return {
    blanksCount,
    lateralityWarnings,
    transcriptNumbersOmitted,
    missingFollowUpNotice,
  };
}
