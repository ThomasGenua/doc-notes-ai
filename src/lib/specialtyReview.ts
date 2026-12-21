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
  precautions: /\b(return|precautions?|red flags?|worse\w*|emergency|safety net)\b/i,
};
export type ReviewCue = keyof typeof reviewCues;
export const specialtySteps = {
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
