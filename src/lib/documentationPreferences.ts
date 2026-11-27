import { apiPost } from '@/lib/api/client';

export type DocumentationRule =
  | 'bullets'
  | 'prose'
  | 'expand-vitals'
  | 'numbered-plan'
  | 'concise-vitals-line';
export interface DocumentationPreference {
  id: string; rule_id: DocumentationRule; enabled: boolean; previous_enabled: boolean | null; version: number;
}
export interface DocumentationState {
  preferences: DocumentationPreference[];
  observations: Array<{ rule_id: DocumentationRule; count: number }>;
  language: string;
}
export const DOCUMENTATION_RULE_LABELS: Record<DocumentationRule, string> = {
  bullets: 'Use bullet points',
  prose: 'Use continuous prose',
  'expand-vitals': 'Write vital-sign names in full',
  'numbered-plan': 'Number plan items',
  'concise-vitals-line': 'Keep vital signs on one summary line',
};
const bullet = /^\s*[-*•]\s+/u;
const numbered = /^\s*\d+\.\s+/u;
const normalized = (text: string) => text.replace(/\s+/gu, ' ').trim();
const withoutBullets = (text: string) => text.split(/\r?\n/u).map(line => line.replace(bullet, '')).join('\n');
const withoutNumbering = (text: string) => text.split(/\r?\n/u).map(line => line.replace(numbered, '')).join('\n');
const vitalWords: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bBP\b/gu, 'blood pressure'], [/\bHR\b/gu, 'heart rate'], [/\bRR\b/gu, 'respiratory rate'],
];
const vitalPrefix = /^\s*(?:BP|HR|RR|Temp|Temperature|SpO2|Weight|Wt|Height|Ht)\b/i;

function planSlice(text: string): string | null {
  const match = /(?:^|\n)PLAN:\s*\n([\s\S]+?)(?:\n[A-Z][A-Z /_-]{2,}:|$)/i.exec(text);
  return match?.[1]?.trim() ?? null;
}

/**
 * The original and edited texts stay in memory. Only closed rule identifiers
 * leave this function. Any changed fact, dose, negation, wording or word order
 * disqualifies the comparison rather than being learned as a preference.
 */
export function detectDocumentationEdits(original: string, edited: string, language?: string): DocumentationRule[] {
  if (!original.trim() || !edited.trim() || original === edited || original.length > 100000 || edited.length > 100000) return [];
  const before = withoutBullets(original), after = withoutBullets(edited);
  const rules: DocumentationRule[] = [];
  if (normalized(before) === normalized(after)) {
    const beforeCount = original.split(/\r?\n/u).filter(line => bullet.test(line)).length;
    const afterCount = edited.split(/\r?\n/u).filter(line => bullet.test(line)).length;
    if (beforeCount === 0 && afterCount >= 3) rules.push('bullets');
    if (beforeCount >= 3 && afterCount === 0) rules.push('prose');
  }
  // This is an English-only closed vocabulary, not free-form abbreviation learning.
  // Only exact expansions qualify; numerical values, units and negatives must match.
  if (language === 'en' && vitalWords.some(([pattern]) => before.match(pattern))) {
    const expanded = vitalWords.reduce((text, [pattern, word]) => text.replace(pattern, word), before);
    if (normalized(expanded) === normalized(after) && normalized(before) !== normalized(after)) rules.push('expand-vitals');
  }
  // Numbered plan items: detect ADDING sequential numbering inside an explicit PLAN: section
  // without altering any clinical wording. Stripping numbering or arbitrary numbering stays ignored.
  const beforePlan = planSlice(original), afterPlan = planSlice(edited);
  if (beforePlan && afterPlan && normalized(before.replace(beforePlan, '')) === normalized(after.replace(afterPlan, ''))) {
    const beforePlanLines = beforePlan.split(/\r?\n/u).filter((l) => l.trim());
    const afterPlanLines = afterPlan.split(/\r?\n/u).filter((l) => l.trim());
    const beforeNumbered = beforePlanLines.filter((l) => numbered.test(l)).length;
    const afterNumbered = afterPlanLines.filter((l) => numbered.test(l)).length;
    if (
      beforeNumbered === 0 &&
      afterNumbered >= 2 &&
      afterNumbered === afterPlanLines.length &&
      normalized(withoutBullets(beforePlan)) === normalized(withoutNumbering(afterPlan))
    ) {
      rules.push('numbered-plan');
    }
  }
  // Compact single-line vitals: detect joining 3+ separate vital lines with commas/semicolons
  // while keeping every measurement and unit byte-for-byte identical.
  const origLines = original.split(/\r?\n/u).map((l) => l.trim()).filter(Boolean);
  const editLines = edited.split(/\r?\n/u).map((l) => l.trim()).filter(Boolean);
  const origVitalLines = origLines.filter((l) => vitalPrefix.test(l));
  if (origVitalLines.length >= 3 && editLines.length < origLines.length) {
    const compactNormalize = (s: string) => s.replace(/^vitals:\s*/i, '').replace(/[,;]\s*/g, ' ').replace(/\s+/g, ' ').trim();
    const editHasSingleVitals = editLines.some((l) => origVitalLines.every((vl) => l.includes(vl)));
    if (editHasSingleVitals && compactNormalize(original) === compactNormalize(edited)) {
      rules.push('concise-vitals-line');
    }
  }
  return rules;
}

export async function documentationPreferenceAction(action: 'list' | 'observe' | 'save' | 'undo' | 'delete', body: {
  noteId: string; ruleIds?: DocumentationRule[]; ruleId?: DocumentationRule;
  enabled?: boolean; expectedVersion?: number; preferenceId?: string; mutationId?: string;
}): Promise<DocumentationState> {
  const result = await apiPost<DocumentationState>('/documentation/preferences/' + action, body);
  if (result.error || !result.data) throw new Error(result.error?.message ?? 'Could not confirm documentation preferences');
  return result.data;
}
