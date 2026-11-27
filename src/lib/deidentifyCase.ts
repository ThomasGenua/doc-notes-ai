export interface RedactionFinding {
  kind: 'health_card' | 'email' | 'phone' | 'postal_code' | 'date' | 'mrn' | 'name_label';
  matched: string;
  replacement: string;
}

export interface DeidentifyResult {
  cleaned: string;
  findings: RedactionFinding[];
}

const RULES: ReadonlyArray<{ kind: RedactionFinding['kind']; pattern: RegExp; replacement: string }> = [
  // Canadian / Ontario health card numbers (10 digits, optional 2-letter version code)
  { kind: 'health_card', pattern: /\b\d{4}[-\s]?\d{3}[-\s]?\d{3}(?:[-\s]?[A-Z]{2})?\b/g, replacement: '[HEALTH_CARD_REMOVED]' },
  // Email addresses
  { kind: 'email', pattern: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, replacement: '[EMAIL_REMOVED]' },
  // North American phone numbers
  { kind: 'phone', pattern: /(?:\+?1[-\s.]?)?\(?\d{3}\)?[-\s.]?\d{3}[-\s.]?\d{4}\b/g, replacement: '[PHONE_REMOVED]' },
  // Canadian postal codes (e.g. M5V 2T6)
  { kind: 'postal_code', pattern: /\b[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z][-\s]?\d[ABCEGHJ-NPRSTV-Z]\d\b/gi, replacement: '[POSTAL_CODE_REMOVED]' },
  // Explicit MRN / chart number labels
  { kind: 'mrn', pattern: /\b(?:MRN|Chart\s*#?|File\s*#?|HIN|OHIP)\s*[:#]?\s*[A-Z0-9-]{4,16}\b/gi, replacement: '[ID_REMOVED]' },
  // Explicit name prefixes ("Patient: Jane Doe", "DOB: 1982-04-19", "Mr. John Smith")
  { kind: 'name_label', pattern: /\b(?:Patient(?:\s+Name)?|Name)\s*:\s*[A-Z][a-zA-Z'-]+(?:\s+[A-Z][a-zA-Z'-]+){0,2}/g, replacement: 'Patient: [NAME_REMOVED]' },
  { kind: 'name_label', pattern: /\b(?:Mr\.|Mrs\.|Ms\.|Miss|Dr\.)\s+[A-Z][a-zA-Z'-]+(?:\s+[A-Z][a-zA-Z'-]+)?/g, replacement: '[NAME_REMOVED]' },
  // Specific calendar dates (YYYY-MM-DD, MM/DD/YYYY, Month DD, YYYY) — preserves durations like "3 weeks"
  { kind: 'date', pattern: /\b(?:19|20)\d{2}[-/](?:0?[1-9]|1[0-2])[-/](?:0?[1-9]|[12]\d|3[01])\b/g, replacement: '[DATE_REMOVED]' },
  { kind: 'date', pattern: /\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2},?\s+(?:19|20)\d{2}\b/gi, replacement: '[DATE_REMOVED]' },
];

/**
 * Browser-only helper that flags and strips common direct identifiers from a
 * pasted lab panel or clinical vignette before a clinician turns it into a
 * general research question. Advisory only — human review is still required;
 * automated pattern matching is not certified de-identification.
 */
export function deidentifyCaseText(raw: string): DeidentifyResult {
  const findings: RedactionFinding[] = [];
  let cleaned = raw;

  for (const rule of RULES) {
    cleaned = cleaned.replace(rule.pattern, (match) => {
      findings.push({ kind: rule.kind, matched: match, replacement: rule.replacement });
      return rule.replacement;
    });
  }

  return { cleaned: cleaned.trim(), findings };
}
