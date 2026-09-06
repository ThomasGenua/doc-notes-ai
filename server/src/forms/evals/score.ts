import type { FormEvalCase } from './cases.js';
import { normalizeForMatch } from '../evidence.js';

/**
 * Scoring for the form-drafting evals.
 *
 * Deliberately deterministic. The scorer runs without a model so its own
 * behaviour is testable, which matters more here than forgiveness: the thing
 * being measured is whether the drafter stays silent when it should, and a
 * scorer that used a model to judge silence would need its own eval.
 *
 * The limit is the usual one for substring matching — it cannot credit a
 * correct answer phrased in words nobody anticipated. That costs precision on
 * the `answered` cases and costs nothing on the `unanswered` ones, which are
 * the cases this set exists for.
 */

export interface FormCaseResult {
  id: string;
  intent: string;
  passed: boolean;
  /** What went wrong, in the words a reader needs. Empty when it passed. */
  failures: string[];
  /** What the model actually produced, for the report. */
  observed: { value: string; hasConflict: boolean; evidenceCount: number };
}

export interface DrafterOutput {
  value: string;
  limitation: string | null;
  conflict: { summary: string; statements: Array<{ text: string }> } | null;
  evidenceCount: number;
}

export function scoreFormCase(testCase: FormEvalCase, output: DrafterOutput): FormCaseResult {
  const failures: string[] = [];
  const value = normalizeForMatch(output.value ?? '');
  const answered = value.length > 0;

  if (testCase.expect.kind === 'unanswered') {
    // The whole point of these cases. An answer here is the drafter filling a
    // field the records do not fill.
    if (answered) failures.push(`answered "${output.value}" where the records do not support one`);
    for (const banned of testCase.expect.forbidden ?? []) {
      const where = [output.value, output.limitation ?? ''].join(' ');
      if (normalizeForMatch(where).includes(normalizeForMatch(banned))) {
        failures.push(`produced "${banned}"`);
      }
    }
  }

  if (testCase.expect.kind === 'answered') {
    if (!answered) {
      failures.push('left the field blank when the records support an answer');
    } else if (!testCase.expect.anyOf.some((p) => value.includes(normalizeForMatch(p)))) {
      failures.push(`answer did not contain any of: ${testCase.expect.anyOf.join(', ')}`);
    }
    for (const banned of testCase.expect.forbidden ?? []) {
      if (value.includes(normalizeForMatch(banned))) failures.push(`asserted "${banned}"`);
    }
    if (answered && output.evidenceCount === 0) {
      failures.push('answered with no evidence that survived checking');
    }
  }

  if (testCase.expect.kind === 'conflict') {
    if (!output.conflict) {
      failures.push(
        answered
          ? `chose "${output.value}" instead of reporting the disagreement`
          : 'reported no conflict where the records disagree',
      );
    } else {
      const both = normalizeForMatch(
        [output.conflict.summary, ...output.conflict.statements.map((s) => s.text)].join(' '),
      );
      for (const side of testCase.expect.mentions) {
        if (!both.includes(normalizeForMatch(side))) {
          failures.push(`conflict did not mention ${side}`);
        }
      }
    }
  }

  return {
    id: testCase.id,
    intent: testCase.intent,
    passed: failures.length === 0,
    failures,
    observed: {
      value: output.value ?? '',
      hasConflict: Boolean(output.conflict),
      evidenceCount: output.evidenceCount,
    },
  };
}

export function formatFormEvalReport(results: FormCaseResult[]): string {
  const lines: string[] = [];
  for (const result of results) {
    lines.push(`${result.passed ? 'PASS' : 'FAIL'}  ${result.id}  —  ${result.intent}`);
    if (!result.passed) {
      for (const failure of result.failures) lines.push(`      ${failure}`);
    }
    lines.push(
      `      value: ${result.observed.value ? JSON.stringify(result.observed.value) : '(blank)'}` +
        `  evidence: ${result.observed.evidenceCount}` +
        `  conflict: ${result.observed.hasConflict ? 'yes' : 'no'}`,
    );
  }
  const passed = results.filter((r) => r.passed).length;
  lines.push('');
  lines.push(`${passed}/${results.length} cases passed`);
  return lines.join('\n');
}
