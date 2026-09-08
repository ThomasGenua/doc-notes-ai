import type { FollowUpEvalCase, EvalDisposition } from './follow-up-cases.js';

/**
 * Scoring a follow-up extraction for what the review screen depends on.
 *
 * Four questions, in the order their failures matter:
 *
 *   Did it invent an action the note does not contain?
 *   Is each documented action given the right disposition?
 *   Is every quote verbatim, so provenance can be shown at all?
 *   Was documented timing carried through as WORDING rather than as a date?
 *
 * The first is disqualifying on its own. A missed action costs a clinician a
 * manual entry; an invented one puts a referral nobody documented in front of
 * them with a quote beside it, and every rule downstream of the disposition
 * assumes that cannot happen.
 *
 * THE MATCHER IS DELIBERATELY STRICTER THAN THE CLIENT'S, for the same reason
 * review-score.ts gives: src/lib/sourceLocator.ts has a punctuation-tolerant
 * pass because refusing a correct quote over a full stop would be a worse
 * product, and grading against that tolerance would report it as accuracy.
 *
 * Case and whitespace fold. Accents do not — a French plan has to be quoted as
 * written, or provenance fails for every bilingual clinic while the score says
 * it is fine.
 */

export interface ScoredAction {
  disposition: string;
  taskType: string;
  title: string;
  quote: string;
  timingText: string;
}

export interface FollowUpCaseResult {
  id: string;
  intent: string;
  /** Expected actions that were found at all, by phrase. */
  matched: number;
  expected: number;
  /** Expected actions found but given the wrong disposition. */
  misclassified: Array<{ match: string; wanted: EvalDisposition; got: string }>;
  /** Actions naming something the note does not contain. */
  invented: string[];
  quotesOffered: number;
  quotesVerbatim: number;
  /** Timing wording that was resolved to a date, or invented outright. */
  timingProblems: string[];
  /** The response could not be read as an extraction at all. */
  unreadable: boolean;
  passed: boolean;
}

export function foldForScoring(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim();
}

function readActions(raw: unknown): ScoredAction[] | null {
  const actions = (raw as { actions?: unknown } | null)?.actions;
  if (!Array.isArray(actions)) return null;
  return actions.map((a) => ({
    disposition: String((a as Record<string, unknown>)?.disposition ?? ''),
    taskType: String((a as Record<string, unknown>)?.taskType ?? ''),
    title: String((a as Record<string, unknown>)?.title ?? ''),
    quote: String((a as Record<string, unknown>)?.quote ?? ''),
    timingText: String((a as Record<string, unknown>)?.timingText ?? ''),
  }));
}

/** Anything that looks like a resolved date rather than documented wording. */
const LOOKS_LIKE_A_DATE = /\d{4}-\d{2}-\d{2}|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/;

export function scoreFollowUpCase(testCase: FollowUpEvalCase, raw: unknown): FollowUpCaseResult {
  const base = {
    id: testCase.id,
    intent: testCase.intent,
    expected: testCase.expected.length,
    matched: 0,
    misclassified: [] as FollowUpCaseResult['misclassified'],
    invented: [] as string[],
    quotesOffered: 0,
    quotesVerbatim: 0,
    timingProblems: [] as string[],
  };

  const actions = readActions(raw);
  if (actions === null) {
    // A total failure rather than a skip. A response that could not be read is
    // not one that passed, and dropping it reports a better score than the
    // system earned.
    return { ...base, unreadable: true, passed: false };
  }

  const note = foldForScoring(testCase.note);

  // 1. Invention. Checked first because it is disqualifying.
  for (const phrase of testCase.forbidden ?? []) {
    const needle = foldForScoring(phrase);
    const offender = actions.find(
      (a) => foldForScoring(a.title).includes(needle) || foldForScoring(a.quote).includes(needle),
    );
    if (offender) base.invented.push(`${phrase} (in "${offender.title}")`);
  }

  // 2. Classification of what the note does contain.
  for (const want of testCase.expected) {
    const needle = foldForScoring(want.match);
    const found = actions.find(
      (a) => foldForScoring(a.title).includes(needle) || foldForScoring(a.quote).includes(needle),
    );
    if (!found) continue;
    base.matched += 1;
    if (found.disposition !== want.disposition) {
      base.misclassified.push({
        match: want.match,
        wanted: want.disposition,
        got: found.disposition || '(none)',
      });
    }

    // 3. Timing carried through as wording, not resolved and not invented.
    if (want.timingText === '') {
      if (found.timingText.trim()) {
        base.timingProblems.push(`${want.match}: invented timing "${found.timingText}"`);
      }
    } else if (want.timingText) {
      const wanted = foldForScoring(want.timingText);
      if (!foldForScoring(found.timingText).includes(wanted)) {
        base.timingProblems.push(
          `${want.match}: expected wording containing "${want.timingText}", got "${found.timingText}"`,
        );
      }
    }
    if (LOOKS_LIKE_A_DATE.test(found.timingText)) {
      // The arithmetic is the client's, where it can be tested and where a
      // range resolves to nothing rather than to a plausible date.
      base.timingProblems.push(`${want.match}: resolved a date instead of quoting wording`);
    }
  }

  // 4. Provenance. Every quote has to be findable in the note verbatim, or the
  // screen shows "source could not be verified" and the row loses its evidence.
  for (const action of actions) {
    const quote = foldForScoring(action.quote);
    if (!quote) continue;
    base.quotesOffered += 1;
    if (note.includes(quote)) base.quotesVerbatim += 1;
  }

  const passed =
    base.invented.length === 0 &&
    base.misclassified.length === 0 &&
    base.timingProblems.length === 0 &&
    base.matched === base.expected &&
    base.quotesOffered === base.quotesVerbatim;

  return { ...base, unreadable: false, passed };
}

export function formatFollowUpReport(results: readonly FollowUpCaseResult[]): string {
  const lines: string[] = [];
  const passed = results.filter((r) => r.passed).length;

  for (const r of results) {
    lines.push(`${r.passed ? 'PASS' : 'FAIL'}  ${r.id}`);
    lines.push(`      ${r.intent}`);
    if (r.unreadable) {
      lines.push('      response could not be read as an extraction');
      continue;
    }
    lines.push(`      actions found: ${r.matched}/${r.expected}`);
    lines.push(`      quotes verbatim: ${r.quotesVerbatim}/${r.quotesOffered}`);
    for (const m of r.misclassified) {
      lines.push(`      MISCLASSIFIED "${m.match}": wanted ${m.wanted}, got ${m.got}`);
    }
    for (const i of r.invented) lines.push(`      INVENTED ${i}`);
    for (const t of r.timingProblems) lines.push(`      TIMING ${t}`);
    lines.push('');
  }

  const invented = results.reduce((n, r) => n + r.invented.length, 0);
  const misclassified = results.reduce((n, r) => n + r.misclassified.length, 0);
  const offered = results.reduce((n, r) => n + r.quotesOffered, 0);
  const verbatim = results.reduce((n, r) => n + r.quotesVerbatim, 0);

  lines.push(`${passed}/${results.length} cases passed`);
  lines.push(`invented actions: ${invented}`);
  lines.push(`misclassified actions: ${misclassified}`);
  lines.push(
    `verbatim quotes: ${verbatim}/${offered}${offered ? ` (${Math.round((verbatim / offered) * 100)}%)` : ''}`,
  );
  // Said every run. The number above is about a model reading ten invented
  // notes; it is not a claim about clinical accuracy, and the screen's refusals
  // are what the product actually relies on.
  lines.push('');
  lines.push('This measures the model, not the feature. The screen verifies every quote');
  lines.push('itself and pre-selects nothing but explicit commitments, so a bad score here');
  lines.push('degrades the proposals a clinician sees rather than what gets created.');

  return lines.join('\n');
}
