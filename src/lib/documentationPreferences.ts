import { apiPost } from '@/lib/api/client';

export type DocumentationRule =
  | 'bullets'
  | 'prose'
  | 'expand-vitals'
  | 'numbered-plan'
  | 'uppercase-headings'
  | 'space-sections'
  | 'concise-vitals-line';
export interface DocumentationPreference {
  id: string;
  rule_id: DocumentationRule;
  enabled: boolean;
  previous_enabled: boolean | null;
  version: number;
}
export interface DocumentationState {
  preferences: DocumentationPreference[];
  observations: Array<{ rule_id: DocumentationRule; count: number }>;
  language: string;
  reviewed?:number;
}
export const DOCUMENTATION_RULE_LABELS: Record<DocumentationRule, string> = {
  bullets: 'Use bullet points',
  prose: 'Use continuous prose',
  'expand-vitals': 'Write vital-sign names in full',
  'numbered-plan': 'Number plan items',
  'uppercase-headings': 'Capitalize section headings',
  'space-sections': 'Separate sections with a blank line',
  'concise-vitals-line': 'Keep vital signs on one summary line',
};
// Synthetic layout examples only. Neither the preference nor the preview
// keeps text from an encounter.
export const layoutExamples: Record<DocumentationRule, [string, string]> = {
  bullets: ['***\n***', '• ***\n• ***'],
  prose: ['• ***\n• ***', '*** ***'],
  'expand-vitals': ['BP ***', 'Blood pressure ***'],
  'numbered-plan': ['Plan:\n***\n***', 'Plan:\n1. ***\n2. ***'],
  'concise-vitals-line': ['BP ***\nHR ***\nRR ***', 'BP ***, HR ***, RR ***'],
  'uppercase-headings': ['Assessment:\n***\nPlan:\n***', 'ASSESSMENT:\n***\nPLAN:\n***'],
  'space-sections': ['Assessment:\n***\nPlan:\n***', 'Assessment:\n***\n\nPlan:\n***'],
};
const sectionHeading =
  /^(subjective|objective|assessment|plan|history|examination|impression|follow[- ]up|investigations|allergies|medications):$/i;
/** A local preview can replay only reversible layout transforms. Never
 * expand abbreviations, infer sentence boundaries or rewrite clinical words. */
export function applyApprovedLayout(text: string, rules: readonly DocumentationRule[]) {
  if (!text || text.length > 100000) return text;
  const delimiter = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(delimiter);
  const plan = lines.findIndex((l) => /^plan:$/i.test(l));
  if (rules.includes('numbered-plan') && plan >= 0) {
    const items: number[] = [];
    for (let i = plan + 1; i < lines.length; i++) {
      if (lines[i].endsWith(':')) break;
      if (lines[i].trim()) items.push(i);
    }
    if (items.length >= 2 && items.every((i) => /^[\p{L}]/u.test(lines[i]))) {
      items.forEach((i, n) => {
        lines[i] = n + 1 + '. ' + lines[i];
      });
    }
  }
  return lines
    .map((line, i) => {
      if (!sectionHeading.test(line)) return line;
      const space = rules.includes('space-sections') && i > 0 && lines[i - 1].trim() ? delimiter : '';
      return space + (rules.includes('uppercase-headings') ? line.toUpperCase() : line);
    })
    .join(delimiter);
}

function layoutCorrection(original: string, edited: string) {
  const lines = original.replace(/\r\n/g, '\n').split('\n');
  const target = edited.replace(/\r\n/g, '\n');
  const headings = lines.filter((l) => sectionHeading.test(l));
  if (headings.length < 2 || new Set(headings.map((l) => l.toLowerCase())).size < 2) return [];
  const layout: DocumentationRule[] = ['uppercase-headings', 'space-sections', 'numbered-plan'];
  const input = lines.join('\n');
  const possible = layout.filter((rule) => applyApprovedLayout(input, [rule]) !== input);
  for (let mask = 1; mask < 2 ** possible.length; mask++) {
    const chosen = possible.filter((_, i) => mask & (1 << i));
    if (applyApprovedLayout(input, chosen) === target) return chosen;
  }
  return [];
}
const bullet = /^\s*[-*•]\s+/u;
const numbered = /^\s*\d+\.\s+/u;
const normalized = (text: string) => text.replace(/\s+/gu, ' ').trim();
const withoutBullets = (text: string) =>
  text
    .split(/\r?\n/u)
    .map((line) => line.replace(bullet, ''))
    .join('\n');
const withoutNumbering = (text: string) =>
  text
    .split(/\r?\n/u)
    .map((line) => line.replace(numbered, ''))
    .join('\n');
const vitalWords: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bBP\b/gu, 'blood pressure'],
  [/\bHR\b/gu, 'heart rate'],
  [/\bRR\b/gu, 'respiratory rate'],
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
export function detectDocumentationEdits(
  original: string,
  edited: string,
  language?: string,
): DocumentationRule[] {
  if (
    !original.trim() ||
    !edited.trim() ||
    original === edited ||
    original.length > 100000 ||
    edited.length > 100000
  )
    return [];
  const before = withoutBullets(original),
    after = withoutBullets(edited);
  const rules: DocumentationRule[] = layoutCorrection(original, edited);
  if (normalized(before) === normalized(after)) {
    const beforeCount = original.split(/\r?\n/u).filter((line) => bullet.test(line)).length;
    const afterCount = edited.split(/\r?\n/u).filter((line) => bullet.test(line)).length;
    if (beforeCount === 0 && afterCount >= 3) rules.push('bullets');
    if (beforeCount >= 3 && afterCount === 0) rules.push('prose');
  }
  // This is an English-only closed vocabulary, not free-form abbreviation learning.
  // Only exact expansions qualify; numerical values, units and negatives must match.
  if (language === 'en' && vitalWords.some(([pattern]) => before.match(pattern))) {
    const expanded = vitalWords.reduce((text, [pattern, word]) => text.replace(pattern, word), before);
    if (normalized(expanded) === normalized(after) && normalized(before) !== normalized(after))
      rules.push('expand-vitals');
  }
  // Numbered plan items: detect ADDING sequential numbering inside an explicit PLAN: section
  // without altering any clinical wording. Stripping numbering or arbitrary numbering stays ignored.
  const beforePlan = planSlice(original),
    afterPlan = planSlice(edited);
  if (
    beforePlan &&
    afterPlan &&
    normalized(before.replace(beforePlan, '')) === normalized(after.replace(afterPlan, ''))
  ) {
    const beforePlanLines = beforePlan.split(/\r?\n/u).filter((l) => l.trim());
    const afterPlanLines = afterPlan.split(/\r?\n/u).filter((l) => l.trim());
    const beforeNumbered = beforePlanLines.filter((l) => numbered.test(l)).length;
    const afterNumbered = afterPlanLines.filter((l) => numbered.test(l)).length;
    if (
      beforeNumbered === 0 &&
      afterNumbered >= 2 &&
      afterNumbered === afterPlanLines.length &&
      afterPlanLines.every((line, i) => line.trimStart().startsWith(i + 1 + '.')) &&
      normalized(withoutBullets(beforePlan)) === normalized(withoutNumbering(afterPlan))
    ) {
      rules.push('numbered-plan');
    }
  }
  // Compact single-line vitals: detect joining 3+ separate vital lines with commas/semicolons
  // while keeping every measurement and unit byte-for-byte identical.
  const origLines = original
    .split(/\r?\n/u)
    .map((l) => l.trim())
    .filter(Boolean);
  const editLines = edited
    .split(/\r?\n/u)
    .map((l) => l.trim())
    .filter(Boolean);
  const origVitalLines = origLines.filter((l) => vitalPrefix.test(l));
  if (origVitalLines.length >= 3 && editLines.length < origLines.length) {
    const first = origLines.findIndex((l) => vitalPrefix.test(l));
    const end = first + origVitalLines.length;
    // Only collapse adjacent measurements. Preserve punctuation everywhere,
    // including decimal commas, and refuse changes elsewhere in the note.
    if (
      origLines.slice(first, end).every((l) => vitalPrefix.test(l)) &&
      editLines.length === origLines.length - origVitalLines.length + 1 &&
      editLines.slice(0, first).every((l, i) => l === origLines[i]) &&
      editLines.slice(first + 1).every((l, i) => l === origLines[end + i])
    ) {
      const combined = editLines[first].replace(/^vitals:\s*/i, '');
      if ([', ', '; ', ',', ';'].some((joiner) => origVitalLines.join(joiner) === combined)) {
        rules.push('concise-vitals-line');
      }
    }
  }
  return [...new Set(rules)];
}

export async function documentationPreferenceAction(
  action: 'list' | 'learn' | 'observe' | 'save' | 'undo' | 'delete',
  body: {
    noteId: string;
    ruleIds?: DocumentationRule[];
    ruleId?: DocumentationRule;
    enabled?: boolean;
    expectedVersion?: number;
    preferenceId?: string;
    mutationId?: string;
  },
): Promise<DocumentationState> {
  const result = await apiPost<DocumentationState>('/documentation/preferences/' + action, body);
  if (result.error || !result.data)
    throw new Error(result.error?.message ?? 'Could not confirm documentation preferences');
  return result.data;
}
