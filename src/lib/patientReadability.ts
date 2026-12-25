/**
 * Deterministic plain-language readability & medical-jargon helper for
 * patient take-home summaries (`WriteFromVisitCard`).
 *
 * Runs strictly in the browser — advisory only so clinicians can spot dense
 * prose or Latin prescription abbreviations before handing a summary to a
 * patient. Never rewrites clinical text automatically.
 */

export interface JargonHit {
  term: string;
  plainSuggestion: string;
}

export interface PatientReadabilityReport {
  wordCount: number;
  gradeLevel: number | null;
  level: 'plain' | 'moderate' | 'dense';
  jargonHits: JargonHit[];
}

const JARGON_MAP: ReadonlyArray<[RegExp, string, string]> = [
  [/\bhypertension\b/i, 'hypertension', 'high blood pressure'],
  [/\bhypotension\b/i, 'hypotension', 'low blood pressure'],
  [/\bdyspnea\b|\bdyspnoea\b/i, 'dyspnea', 'shortness of breath'],
  [/\bedema\b|\boedema\b/i, 'edema', 'swelling'],
  [/\berythema\b/i, 'erythema', 'redness'],
  [/\bmyocardial\b/i, 'myocardial', 'heart muscle'],
  [/\brenal\b/i, 'renal', 'kidney'],
  [/\bhepatic\b/i, 'hepatic', 'liver'],
  [/\bambulate\b/i, 'ambulate', 'walk'],
  [/\bafebrile\b/i, 'afebrile', 'no fever'],
  [/\bfebrile\b/i, 'febrile', 'fever'],
  [/\bsyncope\b/i, 'syncope', 'fainting'],
  [/\bpruritus\b/i, 'pruritus', 'itching'],
  [/\bhematuria\b|\bhaematuria\b/i, 'hematuria', 'blood in the urine'],
  [/\bdysuria\b/i, 'dysuria', 'painful urination'],
  [/\banalgesic\b/i, 'analgesic', 'pain reliever'],
  [/\bantipyretic\b/i, 'antipyretic', 'fever reducer'],
  [/\b(?:p\.?r\.?n\.?)\b/i, 'PRN', 'as needed'],
  [/\b(?:b\.?i\.?d\.?)\b/i, 'BID', 'twice a day'],
  [/\b(?:t\.?i\.?d\.?)\b/i, 'TID', 'three times a day'],
  [/\b(?:q\.?i\.?d\.?)\b/i, 'QID', 'four times a day'],
  [/\b(?:q\.?h\.?s\.?)\b/i, 'QHS', 'at bedtime'],
  [/\b(?:p\.?o\.?)\b/i, 'PO', 'by mouth'],
];

function estimateSyllables(word: string): number {
  const clean = word.toLowerCase().replace(/[^a-z]/g, '');
  if (clean.length <= 3) return 1;
  const trimmed = clean.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  const groups = trimmed.match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups ? groups.length : 1);
}

export function analyzePatientReadability(text: string): PatientReadabilityReport {
  const words = (text.match(/[A-Za-z][A-Za-z'-]*/g) ?? []).filter(Boolean);
  const wordCount = words.length;
  const sentences = text
    .split(/[.!?]+|\n{2,}/)
    .map((s) => s.trim())
    .filter((s) => /[A-Za-z]/.test(s));
  const sentenceCount = Math.max(1, sentences.length);

  let gradeLevel: number | null = null;
  if (wordCount >= 12) {
    const syllables = words.reduce((sum, w) => sum + estimateSyllables(w), 0);
    const fk = 0.39 * (wordCount / sentenceCount) + 11.8 * (syllables / wordCount) - 15.59;
    gradeLevel = Math.max(1, Math.min(18, Math.round(fk * 10) / 10));
  }

  const jargonHits: JargonHit[] = [];
  for (const [pattern, term, plainSuggestion] of JARGON_MAP) {
    if (pattern.test(text)) {
      jargonHits.push({ term, plainSuggestion });
    }
  }

  const level: PatientReadabilityReport['level'] =
    (gradeLevel !== null && gradeLevel > 10) || jargonHits.length >= 3
      ? 'dense'
      : (gradeLevel !== null && gradeLevel > 8) || jargonHits.length >= 1
        ? 'moderate'
        : 'plain';

  return { wordCount, gradeLevel, level, jargonHits };
}
