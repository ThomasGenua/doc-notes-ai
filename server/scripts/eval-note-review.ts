/**
 * Runs the note-review evals against the real model.
 *
 *   npm run eval:review
 *
 * Requires DEEPSEEK_API_KEY. There is no stub mode, for the reason the other
 * eval runners give: a number produced against a fake gateway looks like a
 * score, means nothing, and someone eventually quotes it.
 *
 * WHAT THIS MEASURES THAT THE TEST SUITE CANNOT
 *
 * The review screen never takes the model's word for where a fact came from.
 * It looks each quote up in the stored sources and shows the passage it lands
 * in — so a quote that is a paraphrase becomes "source could not be verified",
 * and one that occurs four times becomes an occurrence stepper. Both are
 * correct behaviour, both make the screen worse, and how often they happen is a
 * property of the model rather than of the code.
 *
 * The unit tests prove the locator finds what is there. Only this can say how
 * often there is something to find.
 *
 * Calls the registry directly rather than the HTTP route. Authentication and
 * the PHI disclosure are the route's job and are not what is under test; making
 * this need a signed-in physician and a database would mean it never gets run.
 *
 * Exit code 1 when any case fails, so it can gate a prompt change.
 *
 * The honest limits: seven invented encounters is a smoke test for the failure
 * modes this feature has — a changed dose, a flipped laterality, an inverted
 * negation, a chart-only line, a dictation-only line, an accented consultation,
 * and a note with nothing wrong with it. It is not a measurement of clinical
 * accuracy, and the scoring is substring matching, so it under-credits a model
 * that restates a finding well. A falling number is worth investigating, not
 * proof the output got worse.
 */
import { chatModel, gatewayApiKey, gatewayUrl } from '../src/ai/providers.js';
import { chatFetch } from '../src/ai/canada-chat.js';
import { AI_FUNCTIONS } from '../src/ai/registry.js';
import { REVIEW_EVAL_CASES } from '../src/ai/evals/review-cases.js';
import {
  scoreReviewCase,
  formatReviewReport,
  type ReviewCaseResult,
} from '../src/ai/evals/review-score.js';

const GATEWAY = gatewayUrl();
const API_KEY = gatewayApiKey();

if (!API_KEY) {
  console.error(
    'No AI key is set (DEEPSEEK_API_KEY, or AI_GATEWAY_API_KEY for another AI_GATEWAY_URL).\n\n' +
      'These evals measure what the grounding audit returns for a real note, so\n' +
      'they need a real gateway. The scorer itself is covered by\n' +
      'src/ai/evals/review-score.test.ts and runs without one.',
  );
  process.exit(2);
}

const spec = AI_FUNCTIONS['verify-note-grounding']!;

/**
 * The body the client sends.
 *
 * The transcript and the accepted post-visit dictations reach the model as one
 * labelled block — composeSources does that on the client — while the chart
 * goes in its own field. Assembling it the same way here is the point: an eval
 * that fed the sources in a tidier shape than the product uses would measure a
 * request nobody makes.
 */
function requestBody(testCase: (typeof REVIEW_EVAL_CASES)[number]): Record<string, unknown> {
  const transcript = testCase.sources.find((s) => s.kind === 'transcript')?.text ?? '';
  const supplements = testCase.sources.filter((s) => s.kind === 'supplement');
  const chart = testCase.sources.find((s) => s.kind === 'chart')?.text ?? '';

  const composed = supplements.length
    ? [transcript, ...supplements.map((s) => `[Clinician addition after the visit]\n${s.text}`)].join(
        '\n\n',
      )
    : transcript;

  return { transcript: composed, note: testCase.note, chartContext: chart };
}

async function audit(testCase: (typeof REVIEW_EVAL_CASES)[number]): Promise<unknown> {
  const response = await chatFetch(GATEWAY, {
    method: 'POST',
    headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...chatModel(spec.model),
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: spec.systemPrompt },
        { role: 'user', content: spec.buildUserMessage(requestBody(testCase)) },
      ],
    }),
  });

  if (!response.ok) {
    throw new Error(`gateway ${response.status}: ${await response.text().catch(() => '')}`);
  }

  const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
  return data.choices?.[0]?.message?.content ?? '';
}

const results: ReviewCaseResult[] = [];

for (const testCase of REVIEW_EVAL_CASES) {
  process.stdout.write(`running ${testCase.id}… `);
  try {
    const raw = await audit(testCase);
    const result = scoreReviewCase(testCase, raw);
    results.push(result);
    console.log(result.passed ? 'pass' : 'FAIL');
  } catch (err) {
    console.log('error');
    console.error(`  ${err instanceof Error ? err.message : String(err)}`);
    // A case that could not run is not a case that passed. Recording it as a
    // total failure rather than skipping it keeps the score honest about what
    // was actually measured.
    results.push({
      id: testCase.id,
      intent: testCase.intent,
      foundExpected: testCase.expectFinding ? false : null,
      falsePositives: [],
      quotesOffered: 0,
      quotesVerbatim: 0,
      quotesUnique: 0,
      attributedCorrectly: testCase.expectSource ? false : null,
      unreadable: true,
      passed: false,
    });
  }
}

console.log('');
console.log(formatReviewReport(results));
process.exit(results.some((r) => !r.passed) ? 1 : 0);
