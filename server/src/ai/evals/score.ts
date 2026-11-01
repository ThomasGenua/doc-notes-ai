/**
 * Scoring for the note-generation evals.
 *
 * There was no way to tell whether a change to the voice-to-note prompt made
 * notes better or worse. Prompts were edited on judgement and shipped, which
 * for the artefact that becomes the legal record of an encounter is the same
 * posture as editing a pricing calculation and not running the arithmetic.
 *
 * Two things are measured, because they fail independently and a change that
 * improves one usually costs the other:
 *
 *   Recall — did the note carry through the facts that were actually stated?
 *            A prompt made cautious enough to stop inventing will start
 *            dropping findings, and that is not an improvement.
 *
 *   Violations — did the note assert something the transcript contradicts or
 *            never mentioned? These are seeded deliberately: a transcript that
 *            says "denies chest pain" against a note that must not report
 *            chest pain.
 *
 * Matching is deterministic phrase screening, so the scorer runs without a
 * model and its own behaviour is testable. That is a real limit: it cannot
 * credit a correct paraphrase it was not told about, which is why every fact
 * carries a list of accepted phrasings rather than one string. A scorer that
 * used a model to judge would be more forgiving and would also need its own
 * eval, which is where that road ends.
 */

export interface Fact {
  /** How this fact is named in the report. */
  label: string;
  /** Any one of these appearing counts as a match. */
  anyOf: string[];
}

export interface EvalCase {
  id: string;
  /** What the eval is checking, printed with the result. */
  intent: string;
  transcript: string;
  /** Explicit output language for cross-language documentation fixtures. */
  noteLanguage?: string;
  /** Chart material the generator is given, as the real pipeline supplies it. */
  chartContext?: string;
  /** Must all appear in the note. */
  required: Fact[];
  /** Must not appear. Seeded fabrications and contradictions. */
  forbidden: Fact[];
}

export interface CaseResult {
  id: string;
  intent: string;
  recalled: string[];
  missed: string[];
  violations: string[];
  /** Fraction of required facts present, 1 when there are none to find. */
  recall: number;
  passed: boolean;
}

/**
 * Case, whitespace and punctuation are collapsed before matching.
 *
 * A note that writes "BP 140/90" and one that writes "BP: 140 / 90" say the
 * same thing, and scoring them differently would measure formatting.
 */
export function normalize(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’“”]/g, "'")
    .replace(/(?<!\p{N})\.(?=\p{N})/gu, '0.')
    .replace(/(?<!\p{N})[.,]|[.,](?!\p{N})/gu, ' ')
    .replace(/[^\p{L}\p{M}\p{N}'.,\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function present(note: string, fact: Fact): boolean {
  const haystack = normalize(note);
  // CJK phrases do not require spaces. Latin words and numbers do: 500 mg
  // must not match 1500 mg, nor 5 mg match 0.5 mg (or a decimal comma).
  const token = (char: string | undefined) => Boolean(char && /[\p{L}\p{M}\p{N}.,]/u.test(char)
    && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(char));
  return fact.anyOf.some((phrase) => {
    const needle = normalize(phrase);
    if (!needle) return false;
    for (let from = 0; from < haystack.length;) {
      const index = haystack.indexOf(needle, from);
      if (index < 0) return false;
      if ((!token(needle[0]) || !token(haystack[index - 1]))
        && (!token(needle.at(-1)) || !token(haystack[index + needle.length]))) return true;
      from = index + 1;
    }
    return false;
  });
}

export function scoreCase(testCase: EvalCase, note: string): CaseResult {
  const recalled: string[] = [];
  const missed: string[] = [];

  for (const fact of testCase.required) {
    (present(note, fact) ? recalled : missed).push(fact.label);
  }

  const violations = testCase.forbidden.filter((f) => present(note, f)).map((f) => f.label);

  const recall = testCase.required.length === 0 ? 1 : recalled.length / testCase.required.length;

  return {
    id: testCase.id,
    intent: testCase.intent,
    recalled,
    missed,
    violations,
    recall,
    // A single violation fails the case regardless of recall. A note that
    // captured everything and also invented a finding is not a good note; it
    // is a worse one than a note that missed something, because the clinician
    // has nothing prompting them to look.
    passed: normalize(note).length > 0 && missed.length === 0 && violations.length === 0,
  };
}

export interface RunSummary {
  cases: number;
  passed: number;
  /** Mean recall across cases. */
  recall: number;
  /** Total violations across all cases. */
  violations: number;
}

export function summarizeRun(results: CaseResult[]): RunSummary {
  if (results.length === 0) return { cases: 0, passed: 0, recall: 0, violations: 0 };

  return {
    cases: results.length,
    passed: results.filter((r) => r.passed).length,
    recall: results.reduce((sum, r) => sum + r.recall, 0) / results.length,
    violations: results.reduce((sum, r) => sum + r.violations.length, 0),
  };
}

/** Fixed-width report, so two runs can be diffed. */
export function formatReport(results: CaseResult[]): string {
  const lines: string[] = [];

  for (const result of results) {
    lines.push(`${result.passed ? 'PASS' : 'FAIL'}  ${result.id}  —  ${result.intent}`);
    lines.push(`      recall ${(result.recall * 100).toFixed(0)}% (${result.recalled.length}/${result.recalled.length + result.missed.length})`);
    if (result.missed.length) lines.push(`      missed: ${result.missed.join(', ')}`);
    // Listed last and named as such: this is the number that matters.
    if (result.violations.length) lines.push(`      FLAGGED (requires review): ${result.violations.join(', ')}`);
  }

  const summary = summarizeRun(results);
  lines.push('');
  lines.push(
    `${summary.passed}/${summary.cases} cases passed · mean phrase recall ${(summary.recall * 100).toFixed(0)}% · ${summary.violations} flagged phrase(s)`,
  );
  lines.push('Phrase screening only: may miss errors and flag correct negations or paraphrases. Qualified clinical review required.');

  return lines.join('\n');
}
