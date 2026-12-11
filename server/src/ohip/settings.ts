export const CARE_SETTINGS = {
  office: 'Office / clinic',
  inpatient: 'Hospital in-patient',
  emergency: 'Emergency department',
  home: 'Home visit',
  virtual: 'Virtual',
} as const;
export type CareSetting = keyof typeof CARE_SETTINGS;

export function isCareSetting(value: unknown): value is CareSetting {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(CARE_SETTINGS, value);
}

/** Recognize encounter labels and opening descriptions, not destinations in a plan. */
export function inferCareSetting(note: string): CareSetting {
  const [opening = ''] = note.split(/^\s*(?:objective|assessment|plan)\s*:/im, 1);
  const lines = opening.replace(/^subjective:\s*/im, '').trim().split(/\r?\n/).slice(0, 4);
  for (const line of lines) {
    const visit = line.trim().replace(/^(?:(?:encounter|visit) setting|setting|visit type)\s*:\s*/i, '')
      .replace(/^(?:patient )?(?:seen|assessed|evaluated) (?:today )?(?:in|at|by|via) (?:the |a )?/i, '');
    if (/\b(?:last (?:week|month|year)|yesterday|previously|\d+ (?:days?|weeks?|months?) ago)\b/i.test(visit.split(/[.!?]/, 1)[0] ?? '')) continue;
    if (/^(?:in[- ]?patient\b|hospital (?:in[- ]?patient|ward|day \d)|ward rounds?\b)/i.test(visit)) return 'inpatient';
    if (/^(?:emergency department\b|(?:ED|ER) (?:visit|assessment|consultation)\b|(?:ED|ER)(?:[.,:]|$))/i.test(visit)) return 'emergency';
    if (/^(?:home visit|house call|patient['’]s home)\b/i.test(visit)) return 'home';
    if (/^(?:virtual|video|telephone|telehealth|telemedicine)(?: (?:care|visit|consultation|assessment|appointment|encounter|call)\b|[.,:]|$)/i.test(visit)) return 'virtual';
  }
  return 'office';
}
