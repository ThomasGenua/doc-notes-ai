/** Display provenance for free-text legacy records without modifying the stored text. */
export function noteCodeSystem(text: string | null | undefined): string | undefined {
  if (!text) return;
  const ohip = /\bOHIP\s+(?:(?:diagnostic|diagnosis|fee)\s+codes?\b|[A-Z]?\d{3}\b)/i.test(text);
  const icd = /\bICD[- ]?10\b/i.test(text)
    || /\b[A-Z]\d[A-Z0-9]\.[A-Z0-9]{1,4}\b/.test(text)
    || /(?:^|[([;:\n]\s*|\s[-—]\s)(?!B12\b)[A-Z]\d{2}(?=\s|$|[),;])/m.test(text);
  if (ohip && icd) return 'OHIP and ICD-10';
  if (icd) return 'ICD-10';
  if (ohip) return 'OHIP diagnostic codes';
}

export function diagnosisHeading(text?: string | null, heading = 'Diagnosis'): string {
  const system = noteCodeSystem(text);
  return system ? `${heading} (${system})` : heading;
}
