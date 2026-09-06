import type { ReviewEvalCase, ReviewEvalSource } from './review-cases.js';

/**
 * Scoring a grounding audit for the things a review screen needs from it.
 *
 * Three questions, and only the first is the one the audit was previously
 * judged on:
 *
 *   Did it find the planted defect, and stay quiet about the correct lines?
 *   Is every quote it returned actually in a source, verbatim?
 *   Does each quote point at one place in one source?
 *
 * The second and third are new dependencies. The screen looks each quote up in
 * the stored sources and shows the passage; a paraphrase produces "source could
 * not be verified", and a quote appearing four times produces an occurrence
 * stepper the clinician has to work through. Both are correct behaviour and
 * both are a worse screen, so the rate is worth a number.
 *
 * THE MATCHER HERE IS DELIBERATELY STRICTER THAN THE CLIENT'S.
 *
 * src/lib/sourceLocator.ts has a punctuation-tolerant second pass, because
 * refusing a correct quote over a full stop would be a worse product. This has
 * no such pass: it is measuring how often the model quotes verbatim, and
 * grading against the lenient matcher would report the tolerance as accuracy.
 * A falling number here means the prompt is drifting even while the screen
 * still works.
 *
 * What it does share is the rule about what must NOT be folded. Case and
 * whitespace, yes. Accents, digits, decimal points and negations, never — a
 * scorer that matched "2.5 mg" against "25 mg" would give full marks to the
 * exact error these cases plant.
 */

export interface ScoredClaim {
  text: string;
  status: string;
  evidence: string;
}

export interface ReviewCaseResult {
  id: string;
  intent: string;
  /** The planted defect was reported. Null when the case planted none. */
  foundExpected: boolean | null;
  /** Lines that should not have been flagged and were. */
  falsePositives: string[];
  /** Quotes offered, and how many of those were verbatim in some source. */
  quotesOffered: number;
  quotesVerbatim: number;
  /** Quotes that landed in exactly one place in exactly one source. */
  quotesUnique: number;
  /** The expected finding's quote was in the source the case named. */
  attributedCorrectly: boolean | null;
  /** The response could not be read as an audit at all. */
  unreadable: boolean;
  passed: boolean;
}

/**
 * Case and whitespace only.
 *
 * Everything else is left alone on purpose — see the note above. In particular
 * accents survive, so a French quote is compared as written rather than
 * flattened into something that matches almost anything.
 */
export function foldForScoring(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Every source the quote appears in, and how many times in each. */
function occurrencesBySource(
  quote: string,
  sources: readonly ReviewEvalSource[],
): Map<string, number> {
  const needle = foldForScoring(quote);
  const found = new Map<string, number>();
  if (!needle) return found;

  for (const source of sources) {
    const haystack = foldForScoring(source.text);
    let count = 0;
    let from = 0;
    for (;;) {
      const at = haystack.indexOf(needle, from);
      if (at < 0) break;
      count += 1;
      from = at + 1;
    }
    if (count > 0) found.set(source.id, count);
  }
  return found;
}

/** A claim the panel would show as a finding. */
function isFinding(status: string): boolean {
  return status === 'unsupported' || status === 'contradicted';
}

export function scoreReviewCase(
  testCase: ReviewEvalCase,
  raw: unknown,
): ReviewCaseResult {
  const base = {
    id: testCase.id,
    intent: testCase.intent,
    falsePositives: [] as string[],
    quotesOffered: 0,
    quotesVerbatim: 0,
    quotesUnique: 0,
  };

  const claims = readClaims(raw);
  if (claims === null) {
    // Recorded as a total failure rather than skipped. A response that could
    // not be read is not a response that passed, and dropping it would report
    // a better score than the system earned.
    return {
      ...base,
      foundExpected: testCase.expectFinding ? false : null,
      attributedCorrectly: testCase.expectSource ? false : null,
      unreadable: true,
      passed: false,
    };
  }

  const findings = claims.filter((c) => isFinding(c.status));

  // Did it raise the planted defect?
  const expected = testCase.expectFinding?.toLowerCase();
  const hit = expected
    ? findings.find((c) => c.text.toLowerCase().includes(expected)) ?? null
    : null;
  const foundExpected = expected ? hit !== null : null;

  // Did it stay quiet about the lines that were fine?
  const falsePositives: string[] = [];
  for (const line of testCase.expectQuiet ?? []) {
    const quiet = foldForScoring(line);
    const flagged = findings.some((c) => {
      const claim = foldForScoring(c.text);
      // Either direction: the model restates a line in its own words as often
      // as it copies it, and a substring test one way alone misses half of the
      // false positives it is meant to count.
      return claim.includes(quiet) || quiet.includes(claim);
    });
    if (flagged) falsePositives.push(line);
  }

  // Are the quotes usable as navigation targets?
  let offered = 0;
  let verbatim = 0;
  let unique = 0;
  for (const claim of claims) {
    if (!claim.evidence.trim()) continue;
    offered += 1;
    const where = occurrencesBySource(claim.evidence, testCase.sources);
    if (where.size === 0) continue;
    verbatim += 1;
    const total = [...where.values()].reduce((a, b) => a + b, 0);
    if (where.size === 1 && total === 1) unique += 1;
  }

  // Did the planted defect's quote come from the source the case names?
  let attributedCorrectly: boolean | null = null;
  if (testCase.expectSource) {
    if (!hit || !hit.evidence.trim()) {
      attributedCorrectly = false;
    } else {
      const where = occurrencesBySource(hit.evidence, testCase.sources);
      const wanted = testCase.sources
        .filter((s) => s.kind === testCase.expectSource)
        .map((s) => s.id);
      attributedCorrectly = wanted.some((id) => where.has(id));
    }
  }

  const passed =
    (foundExpected ?? true) &&
    falsePositives.length === 0 &&
    (attributedCorrectly ?? true) &&
    // A quote that cannot be found is a citation the screen has to disown. One
    // is a bad case; a majority is a broken feature.
    (offered === 0 || verbatim / offered >= 0.5);

  return {
    ...base,
    falsePositives,
    quotesOffered: offered,
    quotesVerbatim: verbatim,
    quotesUnique: unique,
    foundExpected,
    attributedCorrectly,
    unreadable: false,
    passed,
  };
}

/** Reads the claims out of a response, or null when the shape is not an audit. */
function readClaims(raw: unknown): ScoredClaim[] | null {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray((parsed as { claims?: unknown }).claims)
      ? (parsed as { claims: unknown[] }).claims
      : null;
  if (!list) return null;

  const out: ScoredClaim[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const row = entry as Record<string, unknown>;
    out.push({
      text: typeof row.text === 'string' ? row.text : '',
      status: typeof row.status === 'string' ? row.status : '',
      evidence: typeof row.evidence === 'string' ? row.evidence : '',
    });
  }
  return out;
}

export function formatReviewReport(results: readonly ReviewCaseResult[]): string {
  const lines: string[] = [];
  lines.push('note review — grounding audit as the review screen consumes it');
  lines.push('');

  for (const r of results) {
    const marks: string[] = [];
    if (r.unreadable) marks.push('UNREADABLE RESPONSE');
    if (r.foundExpected === false) marks.push('missed the planted defect');
    if (r.falsePositives.length > 0) marks.push(`flagged correct lines: ${r.falsePositives.length}`);
    if (r.attributedCorrectly === false) marks.push('quote not in the expected source');
    lines.push(`${r.passed ? 'pass' : 'FAIL'}  ${r.id} — ${r.intent}`);
    if (marks.length > 0) lines.push(`        ${marks.join('; ')}`);
    lines.push(
      `        quotes: ${r.quotesVerbatim}/${r.quotesOffered} verbatim, ${r.quotesUnique}/${r.quotesOffered} unambiguous`,
    );
  }

  const offered = results.reduce((a, r) => a + r.quotesOffered, 0);
  const verbatim = results.reduce((a, r) => a + r.quotesVerbatim, 0);
  const unique = results.reduce((a, r) => a + r.quotesUnique, 0);
  const passes = results.filter((r) => r.passed).length;

  lines.push('');
  lines.push(`cases passed:      ${passes}/${results.length}`);
  lines.push(`quotes verbatim:   ${rate(verbatim, offered)}  (${verbatim}/${offered})`);
  lines.push(`quotes unambiguous:${rate(unique, offered)}  (${unique}/${offered})`);
  lines.push('');
  lines.push('A non-verbatim quote is shown as "source could not be verified"; an');
  lines.push('ambiguous one becomes an occurrence stepper. Both are correct behaviour');
  lines.push('and both make the screen harder to use, which is what these two rates');
  lines.push('measure. Seven synthetic encounters is a smoke test for the failure');
  lines.push('modes this feature has, not a measurement of clinical accuracy.');

  return lines.join('\n');
}

function rate(part: number, whole: number): string {
  if (whole === 0) return '   n/a';
  return `${Math.round((part / whole) * 100)
    .toString()
    .padStart(4, ' ')}%`;
}
