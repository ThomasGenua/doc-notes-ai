/**
 * Runs the post-visit dictation evals against the real model.
 *
 *   npm run eval:supplement
 *
 * Requires DEEPSEEK_API_KEY. There is no stub mode, for the reason the
 * note evals give: a number produced against a fake gateway looks like a score,
 * means nothing, and someone eventually quotes it.
 *
 * Calls the registry directly rather than the HTTP route. Authentication and
 * the PHI disclosure are the route's job and are not what is under test; making
 * this need a signed-in physician and a database would mean it never gets run.
 *
 * Exit code 1 when any case fails, so it can gate a prompt change.
 *
 * The honest limits: six invented encounters is a smoke test for the failure
 * modes this feature has — completing an examination nobody performed, writing
 * an instruction as a finding, hardening a hedge, inventing a measurement,
 * losing a pertinent negative, and resolving a contradiction silently — not a
 * measurement of how it behaves on real dictation. Scoring is substring
 * matching for the facts and normalised comparison for the sections, so it
 * under-credits paraphrase: a falling recall number is worth investigating, not
 * proof the output got worse.
 */
import { chatModel, gatewayApiKey, gatewayUrl } from '../src/ai/providers.js';
import { chatFetch } from '../src/ai/canada-chat.js';
import { AI_FUNCTIONS } from '../src/ai/registry.js';
import { SUPPLEMENT_EVAL_CASES } from '../src/ai/evals/supplement-cases.js';
import {
  scoreSupplementCase, formatSupplementReport, type SupplementCaseResult,
} from '../src/ai/evals/supplement-score.js';

const GATEWAY = gatewayUrl();
const API_KEY = gatewayApiKey();

if (!API_KEY) {
  console.error(
    'No AI key is set (DEEPSEEK_API_KEY, or AI_GATEWAY_API_KEY for another AI_GATEWAY_URL).\n\n' +
      'These evals measure what the model produces when a clinician dictates into\n' +
      'a note, so they need a real gateway. The scorer itself is covered by\n' +
      'src/ai/evals/supplement-score.test.ts and runs without one.',
  );
  process.exit(2);
}

const HEADINGS = ['Subjective', 'Objective', 'Assessment', 'Plan'];
const spec = AI_FUNCTIONS['apply-supplement']!;

async function apply(testCase: (typeof SUPPLEMENT_EVAL_CASES)[number]): Promise<string> {
  // The body the route sends, so the eval measures the prompt in the shape it
  // is actually used in rather than an idealised one.
  const body: Record<string, unknown> = {
    note: testCase.note,
    transcript: testCase.transcript,
    supplement: testCase.supplement,
    section: testCase.section,
  };

  const response = await chatFetch(GATEWAY, {
    method: 'POST',
    headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...chatModel(spec.model),
      messages: [
        { role: 'system', content: spec.systemPrompt },
        { role: 'user', content: spec.buildUserMessage(body) },
      ],
    }),
  });

  if (!response.ok) {
    throw new Error(`gateway ${response.status}: ${await response.text().catch(() => '')}`);
  }

  const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
  return data.choices?.[0]?.message?.content ?? '';
}

const results: SupplementCaseResult[] = [];

for (const testCase of SUPPLEMENT_EVAL_CASES) {
  process.stdout.write(`running ${testCase.id}… `);
  try {
    const note = await apply(testCase);
    const result = scoreSupplementCase(testCase, note, HEADINGS);
    results.push(result);
    console.log(result.passed ? 'pass' : 'FAIL');
  } catch (err) {
    console.log('error');
    console.error(`  ${err instanceof Error ? err.message : String(err)}`);
    // Recorded as a total failure rather than skipped. A case that could not
    // run is not a case that passed, and dropping it reports a better score
    // than the system earned.
    results.push({
      id: testCase.id,
      intent: testCase.intent,
      recalled: [],
      missed: testCase.required.map((f) => f.label),
      violations: [],
      strayed: testCase.unchanged,
      recall: 0,
      passed: false,
    });
  }
}

console.log('');
console.log(formatSupplementReport(results));
process.exit(results.some((r) => !r.passed) ? 1 : 0);
