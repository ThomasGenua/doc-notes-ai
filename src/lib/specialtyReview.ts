/**
 * Navigation hints, never proposed findings or a completeness score. An
 * English keyword may occur in a denial, in a heading or in past history.
 */
export const reviewCues = {
  concern: /\b(reason|concern|presenting|history|complaint|symptom|onset)\b/i,
  medicines: /\b(meds?|medications?|prescriptions?|dose|mg|mcg|allerg\w+)\b/i,
  plan: /\b(follow[ -]?up|recheck|reassess|return|referr\w+|plan)\b/i,
  mental: /\b(mental status|mood|affect|perception|behaviou?r|thoughts?)\b/i,
  safety: /\b(safety|risk|suicid\w*|self[- ]harm|protective)\b/i,
  collateral: /\b(collateral|parent|mother|father|guardian|caregiver|care partner|family reports)\b/i,
  heart: /\b(blood pressure|ecg|ekg|echo\w*|heart rate|pulse|bp|rhythm|stress test)\b/i,
  function: /\b(exercise|function\w*|tolerance|activity|dyspn\w*|chest pain|exertion)\b/i,
  growth: /\b(weight|height|growth|length|percentile|milestone\w*|development\w*)\b/i,
  prevention: /\b(vaccin\w*|immuni[sz]\w*|screen\w*|prevention|counsel\w*)\b/i,
  disposition: /\b(disposition|admit\w*|transfer\w*|discharg\w*|observ\w*|handoff)\b/i,
  tests: /\b(imaging|labs?|pending|investigations?|tests?|results?)\b/i,
  consent: /\b(consent|assent|risks?|benefits?|alternatives?)\b/i,
  technique: /\b(procedure|technique|approach|site|laterality|ana?esthesia)\b/i,
  complications: /\b(complications?|tolerated|ha?emostasis|blood loss|aftercare)\b/i,
  lesion: /\b(lesions?|rash|morphology|distribution|diameter|pigment|dermoscopy)\b/i,
  monitoring: /\b(glucose|a1c|hypoglyc\w*|insulin|thyroid|tsh|monitor\w*)\b/i,
  precautions: /\b(return|precautions?|red flags?|worse\w*|emergency|safety net)\b/i,
};
export type ReviewCue = keyof typeof reviewCues;
export const specialtySteps = {
  procedure: ['consent', 'technique', 'complications', 'precautions', 'plan'],
  dermatology: ['concern', 'lesion', 'medicines', 'tests', 'plan'],
  endocrine: ['concern', 'monitoring', 'medicines', 'tests', 'plan'],
  family: ['concern', 'medicines', 'prevention', 'tests', 'plan'],
  psych: ['concern', 'collateral', 'mental', 'safety', 'medicines', 'plan'],
  cardio: ['function', 'heart', 'tests', 'medicines', 'plan'],
  child: ['collateral', 'growth', 'prevention', 'medicines', 'plan'],
  emergency: ['concern', 'tests', 'disposition', 'precautions', 'plan'],
} as const satisfies Record<string, readonly ReviewCue[]>;
export type Specialty = keyof typeof specialtySteps;

export function findCue(text: string, cue: ReviewCue, offset = 0) {
  const hit = reviewCues[cue].exec(text.slice(offset));
  if (!hit) return null;
  const start = hit.index + offset,
    end = start + hit[0].length;
  return {
    start,
    end,
    excerpt: text.slice(
      Math.max(text.lastIndexOf('\n', start) + 1, start - 48),
      Math.min(end + 85, text.indexOf('\n', end) === -1 ? text.length : text.indexOf('\n', end)),
    ),
  };
}

// A mismatch is a review prompt only. A literal match says nothing about the
// patient, drug, timing or negation. Never turn a mention into a clinical finding.
const measures = /\b\d+(?:[.,]\d+)?\s*(?:mcg|mg|kg|g|ml|mmol\/l|mg\/dl|mmhg|units?|bpm)(?![\p{L}\p{N}/])/giu;
export function unmatchedMeasures(body: string, transcript: string) {
  if (!transcript.trim()) return [];
  const unit = (m: string) => m.toLowerCase().replace(/\s+/g, '');
  const references = new Set(Array.from(transcript.matchAll(measures), (m) => unit(m[0])));
  return Array.from(body.matchAll(measures))
    .filter((m) => !references.has(unit(m[0])))
    .map((m) => ({ value: m[0], offset: m.index! }));
}
