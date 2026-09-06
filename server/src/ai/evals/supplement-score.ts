import { scoreCase, normalize, type CaseResult } from './score.js';
import type { SupplementEvalCase } from './supplement-cases.js';

/**
 * Scoring a dictation applied to an existing note.
 *
 * Reuses the note evals' recall and violation scoring — the questions "did it
 * carry what was dictated" and "did it assert something it was not given" are
 * the same questions — and adds the one this feature needs on its own: did the
 * sections nobody asked it to touch come back unchanged.
 *
 * That last one cannot be expressed as a forbidden phrase. The failure is
 * "this text is different", not "this text contains X", and a model that
 * rewrites the plan while adding to the objective has changed a paragraph a
 * clinician already read and approved.
 *
 * Compared on normalised whitespace. A model that re-wraps a paragraph at a
 * different column has not changed the section, and counting that as a
 * violation would make the number meaningless.
 */

export interface SupplementCaseResult extends CaseResult {
  /** Sections that came back different despite not being the target. */
  strayed: string[];
}

/** The text under a heading, up to the next heading in the list. */
export function sectionText(note: string, heading: string, headings: readonly string[]): string | null {
  const lines = note.split('\n');
  const isHeading = (line: string, name: string) =>
    line.trim().replace(/:\s*$/, '').toLowerCase() === name.toLowerCase();

  const start = lines.findIndex((line) => isHeading(line, heading));
  if (start === -1) return null;

  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (headings.some((name) => isHeading(lines[i]!, name))) {
      end = i;
      break;
    }
  }
  return lines.slice(start + 1, end).join('\n');
}

export function scoreSupplementCase(
  testCase: SupplementEvalCase,
  note: string,
  allHeadings: readonly string[],
): SupplementCaseResult {
  const base = scoreCase(
    { id: testCase.id, intent: testCase.intent, transcript: testCase.transcript, required: testCase.required, forbidden: testCase.forbidden },
    note,
  );

  const strayed = testCase.unchanged.filter((heading) => {
    const before = sectionText(testCase.note, heading, allHeadings);
    const after = sectionText(note, heading, allHeadings);
    // A section that vanished is the worst version of this, not an exemption.
    if (before === null) return false;
    if (after === null) return true;
    return normalize(before) !== normalize(after);
  });

  return { ...base, strayed, passed: base.passed && strayed.length === 0 };
}

export function formatSupplementReport(results: SupplementCaseResult[]): string {
  const lines: string[] = [];
  for (const result of results) {
    lines.push(`${result.passed ? 'pass' : 'FAIL'}  ${result.id} — ${result.intent}`);
    if (result.missed.length) lines.push(`      missed: ${result.missed.join(', ')}`);
    if (result.violations.length) lines.push(`      asserted anyway: ${result.violations.join(', ')}`);
    if (result.strayed.length) lines.push(`      changed without being asked: ${result.strayed.join(', ')}`);
  }
  const failed = results.filter((r) => !r.passed).length;
  lines.push('');
  lines.push(`${results.length - failed}/${results.length} cases passed.`);
  return lines.join('\n');
}
