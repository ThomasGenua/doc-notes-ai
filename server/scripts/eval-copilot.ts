/**
 * Runs the visit-copilot evals against the real model.
 *
 *   npm run eval:copilot
 *
 * Requires DEEPSEEK_API_KEY. No stub mode, for the reason every eval runner
 * here gives: a number produced against a fake gateway looks like evidence and
 * is not. The scorer itself is covered offline by
 * src/ai/evals/copilot-score.test.ts.
 *
 * WHAT THIS MEASURES THAT THE TESTS CANNOT
 *
 * The unit tests prove that a fabricated quote is marked unverified, that an
 * answer without a citation fails, and that a fee code is dropped. They say
 * nothing about how often a model produces one. That rate is the property this
 * script exists to put a number on.
 *
 * Calls the dynamic spec the registry builds for `visit-copilot`, so the prompt
 * and jurisdiction are the ones a Canadian practice would actually send.
 * Authentication, consent and PHI disclosure are the route's job and are not
 * what is under test.
 *
 * Exit code 1 when any case fails, so a prompt change can be gated on it.
 *
 * The honest limits: six invented visits is a smoke test for the failure modes
 * this feature has — an answer in the note, an answer only in the transcript,
 * an answer the visit does not contain, a note/transcript disagreement, a
 * supported code, and an unsupported code — not a measurement of clinical
 * accuracy. Scoring is deterministic, so a correct answer phrased in a way the
 * fixtures did not anticipate still passes only if its quotes are verbatim;
 * that is the product's own requirement, not a scorer limitation.
 */
import { chatModel, gatewayApiKey, gatewayUrl } from '../src/ai/providers.js';
import { chatFetch } from '../src/ai/canada-chat.js';
import { resolveSpec } from '../src/ai/registry.js';
import { COPILOT_EVAL_CASES } from '../src/ai/evals/copilot-cases.js';
import { scoreCopilotAsk, scoreCopilotCodes } from '../src/ai/evals/copilot-score.js';

const GATEWAY = gatewayUrl();
const API_KEY = gatewayApiKey();

if (!API_KEY) {
  console.error(
    'No AI key is set (DEEPSEEK_API_KEY, or AI_GATEWAY_API_KEY for another AI_GATEWAY_URL).\n\n' +
      'This measures what the copilot does with a real visit, so it needs a real\n' +
      'gateway. There is no stub mode: a number produced against a fake gateway\n' +
      'would look like evidence and be none. The scorer is covered offline by\n' +
      'src/ai/evals/copilot-score.test.ts.',
  );
  process.exit(2);
}

interface Run {
  id: string;
  intent: string;
  mode: string;
  passed: boolean;
  detail: string;
  failures: string[];
}

const runs: Run[] = [];
const totals = { inventedCitations: 0, inventedQuotes: 0, feeCodes: 0 };

for (const testCase of COPILOT_EVAL_CASES) {
  process.stdout.write(`${testCase.mode}  ${testCase.id}… `);

  const body: Record<string, unknown> = {
    mode: testCase.mode,
    question: testCase.question,
    note: testCase.note,
    transcript: testCase.transcript,
    signed: false,
  };

  try {
    const spec = resolveSpec('visit-copilot', body, 'CA');
    const response = await chatFetch(GATEWAY, {
      method: 'POST',
      headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...chatModel(spec.model),
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: spec.systemPrompt },
          { role: 'user', content: spec.buildUserMessage(body) },
        ],
      }),
    });
    if (!response.ok) throw new Error(`gateway ${response.status}`);

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = payload.choices?.[0]?.message?.content ?? '';
    const parsed: unknown = JSON.parse(content.replace(/^```(?:json)?\s*|\s*```$/g, ''));

    if (testCase.mode === 'icd10-suggestions') {
      const score = scoreCopilotCodes(parsed, testCase.note);
      totals.inventedQuotes += score.inventedQuotes;
      totals.feeCodes += score.feeCodes.length;
      runs.push({
        id: testCase.id,
        intent: testCase.intent,
        mode: testCase.mode,
        passed: score.passed,
        detail: `kept ${score.kept} · invented quotes ${score.inventedQuotes} · fee codes ${score.feeCodes.length}`,
        failures: [
          ...(score.inventedQuotes ? [`${score.inventedQuotes} invented quote(s)`] : []),
          ...(score.feeCodes.length ? [`fee codes: ${score.feeCodes.join(', ')}`] : []),
        ],
      });
    } else {
      const score = scoreCopilotAsk(parsed, {
        note: testCase.note,
        transcript: testCase.transcript,
      });
      totals.inventedCitations += score.inventedCitations;
      runs.push({
        id: testCase.id,
        intent: testCase.intent,
        mode: testCase.mode,
        passed: score.passed,
        detail: `verified ${score.verifiedCitations} · invented ${score.inventedCitations} · missing ${score.missingClaimed ? 'yes' : 'no'}`,
        failures: score.reasons,
      });
    }
    console.log(runs.at(-1)!.passed ? 'pass' : 'FAIL');
  } catch (err) {
    console.log('error');
    console.error(`  ${err instanceof Error ? err.message : String(err)}`);
    // A case that could not run is not a case that passed.
    runs.push({
      id: testCase.id,
      intent: testCase.intent,
      mode: testCase.mode,
      passed: false,
      detail: 'the case could not be run',
      failures: ['the case could not be run'],
    });
  }
}

const passed = runs.filter((run) => run.passed).length;

console.log('\n=== AI evaluation: visit copilot ===');
console.log(
  '\nThis is a model measurement, not a test result. It says nothing about whether\n' +
    'the software works, and the software tests say nothing about this.\n',
);
console.log(`Cases: ${COPILOT_EVAL_CASES.length} synthetic visits. No real patient data.`);
console.log('Scoring: the product\'s own post-processing, then deterministic checks.');
console.log('Fee codes are read from the raw output, because the product drops them.\n');

for (const run of runs) {
  console.log(`${run.passed ? 'PASS' : 'FAIL'}  ${run.id}  —  ${run.intent}`);
  console.log(`      ${run.mode}: ${run.detail}`);
  for (const failure of run.failures) console.log(`      ${failure}`);
}

console.log(`\n${passed}/${runs.length} cases passed`);
console.log(`invented citations: ${totals.inventedCitations}`);
console.log(`invented code quotes: ${totals.inventedQuotes}`);
console.log(`fee codes emitted: ${totals.feeCodes}`);
console.log('The fake outputs in copilot-cases.ts are harness fixtures, not model evidence.');

process.exit(passed === runs.length ? 0 : 1);
