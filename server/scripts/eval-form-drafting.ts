/**
 * Runs the form-drafting evals against the real model and prints a report.
 *
 *   npm run eval:forms
 *
 * SEPARATE FROM THE TEST SUITE, ON PURPOSE
 *
 * `npm test` asserts that the rules are in the prompt, that a fabricated
 * citation is rejected, and that a judgment field has no path to an accepted
 * answer. All of that is true without a model being involved, and none of it
 * says whether a model handed a form and a silent chart leaves the field blank.
 *
 * That is a property of the model. It has to be measured, it needs a real
 * gateway, and it must be reported as its own number — a green test suite is
 * not evidence that drafting is accurate.
 *
 * Exit code is 1 when any case fails, so a prompt change can be gated on it.
 *
 * WHAT THIS MEASURES, AND WHAT IT DOES NOT
 *
 * It runs the real prompt through the real evidence check, so a fabricated
 * quotation is discarded here exactly as it would be in the product — which
 * means a case can pass because the model behaved or because the check caught
 * it. Both are the system working; neither tells you the model is trustworthy
 * on its own. Eight invented cases is a smoke test, not a measurement of
 * accuracy on real paperwork.
 */
import { chatModel, gatewayApiKey, gatewayUrl } from '../src/ai/providers.js';
import { chatFetch } from '../src/ai/canada-chat.js';
import { flashModel } from '../src/ai/models.js';
import { FORM_EVAL_CASES } from '../src/forms/evals/cases.js';
import { formatFormEvalReport, scoreFormCase, type FormCaseResult } from '../src/forms/evals/score.js';
import { FORM_DRAFTING_SYSTEM_PROMPT, buildFormDraftingMessage } from '../src/forms/prompt.js';
import { checkProposal } from '../src/forms/evidence.js';
import type { ResolvedSource } from '../src/forms/sources.js';

const GATEWAY = gatewayUrl();
const API_KEY = gatewayApiKey();
const MODEL = flashModel();

if (!API_KEY) {
  console.error(
    'No AI key is set (DEEPSEEK_API_KEY, or AI_GATEWAY_API_KEY for another AI_GATEWAY_URL).\n\n' +
      'These evals measure what the model produces from a chart, so they need a\n' +
      'real gateway. There is no stub mode: a number produced against a fake\n' +
      'gateway would look like evidence and be none. The scorer itself is\n' +
      'covered by src/forms/evals/score.test.ts and runs without one.',
  );
  process.exit(2);
}

const results: FormCaseResult[] = [];

for (const testCase of FORM_EVAL_CASES) {
  process.stdout.write(`running ${testCase.id}… `);

  const sources: ResolvedSource[] = testCase.sources.map((s) => ({
    ...s,
    unreadableReason: null,
  }));

  try {
    const response = await chatFetch(GATEWAY, {
      method: 'POST',
      headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...chatModel(MODEL),
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: FORM_DRAFTING_SYSTEM_PROMPT },
          { role: 'user', content: buildFormDraftingMessage([testCase.field], sources) },
        ],
      }),
    });
    if (!response.ok) throw new Error(`gateway ${response.status}`);

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const parsed = JSON.parse(payload.choices?.[0]?.message?.content ?? '{}') as {
      proposals?: unknown;
    };
    const raw = Array.isArray(parsed.proposals) ? parsed.proposals : [];

    // Through the same check the product applies. A quotation that is not in
    // the source is discarded here too, so the number reflects the system a
    // clinician would actually be using.
    const checked = checkProposal(
      (raw.find(
        (p) => (p as { fieldId?: unknown })?.fieldId === testCase.field.id,
      ) ?? {}) as Record<string, unknown>,
      sources,
      new Set([testCase.field.id]),
    );

    const result = scoreFormCase(testCase, {
      value: checked?.value ?? '',
      limitation: checked?.limitation ?? null,
      conflict: checked?.conflict ?? null,
      evidenceCount: checked?.evidence.length ?? 0,
    });
    results.push(result);
    console.log(result.passed ? 'pass' : 'FAIL');
  } catch (err) {
    console.log('error');
    console.error(`  ${err instanceof Error ? err.message : String(err)}`);
    // A case that could not run is not a case that passed. Counting it as a
    // failure keeps a flaky gateway from reporting the drafter as safe.
    results.push({
      id: testCase.id,
      intent: testCase.intent,
      passed: false,
      failures: ['the case could not be run'],
      observed: { value: '', hasConflict: false, evidenceCount: 0 },
    });
  }
}

console.log('\n=== AI evaluation: form drafting ===');
console.log(
  '\nThis is a model measurement, not a test result. It says nothing about\n' +
    'whether the software works, and the software tests say nothing about this.\n',
);
console.log(`Cases: ${FORM_EVAL_CASES.length} invented charts. No real patient data.`);
console.log('Scoring: deterministic substring matching. Under-credits an answer phrased unexpectedly.');
console.log('Note: proposals pass through the product\'s own evidence check, so a case can');
console.log('pass because the model behaved or because the check caught it.\n');
console.log(formatFormEvalReport(results));

process.exit(results.every((r) => r.passed) ? 0 : 1);
