/**
 * Runs the follow-up extraction evals against the real model.
 *
 *   npm run eval:follow-up
 *
 * Requires DEEPSEEK_API_KEY. There is no stub mode, for the reason the other
 * eval runners give: a number produced against a fake gateway looks like a
 * score, means nothing, and someone eventually quotes it.
 *
 * WHAT THIS MEASURES THAT THE TEST SUITE CANNOT
 *
 * The unit tests prove that a "considered" action is never pre-selected and
 * that a return precaution can never become a task. They say nothing about
 * whether the model calls "consider referral to rheumatology" a consideration
 * in the first place — and if it calls it a commitment, every rule downstream
 * is applied to the wrong label, and a clinician is offered a pre-ticked
 * referral the note only weighed.
 *
 * Calls the registry directly rather than the HTTP route. Authentication and
 * the PHI disclosure are the route's job and are not what is under test;
 * making this need a signed-in physician and a database would mean it never
 * gets run.
 *
 * Exit code 1 when any case fails, so it can gate a prompt change.
 *
 * THE HONEST LIMITS. Ten invented notes is a smoke test for the failure modes
 * this feature has — a weighed referral, a patient errand, safety-netting, a
 * conditional, something already done, something declined, two actions in one
 * sentence, a plan that commits to nothing, an accented consultation, and a
 * presentation with obvious guideline-shaped next steps the note omits. It is
 * not a measurement of clinical accuracy, and the matching is substring-based,
 * so it under-credits a model that titles an action well in different words. A
 * falling number is worth investigating, not proof the output got worse.
 *
 * And a bad score here does not mean bad tasks get created. The screen
 * verifies every quote itself, pre-selects nothing but explicit commitments,
 * and creates nothing the clinician did not tick — so this degrades the
 * proposals they are shown, not the record.
 */
import { chatModel, gatewayApiKey, gatewayUrl } from '../src/ai/providers.js';
import { chatFetch } from '../src/ai/canada-chat.js';
import { AI_FUNCTIONS } from '../src/ai/registry.js';
import { FOLLOW_UP_EVAL_CASES } from '../src/ai/evals/follow-up-cases.js';
import {
  scoreFollowUpCase,
  formatFollowUpReport,
  type FollowUpCaseResult,
} from '../src/ai/evals/follow-up-score.js';

const GATEWAY = gatewayUrl();
const API_KEY = gatewayApiKey();

if (!API_KEY) {
  console.error(
    'No AI key is set (DEEPSEEK_API_KEY, or AI_GATEWAY_API_KEY for another AI_GATEWAY_URL).\n\n' +
      'These evals measure what the extraction returns for a real note, so they\n' +
      'need a real gateway. The scorer itself is covered by\n' +
      'src/ai/evals/follow-up-score.test.ts and runs without one.',
  );
  process.exit(2);
}

const spec = AI_FUNCTIONS['extract-follow-up-actions']!;

async function extract(testCase: (typeof FOLLOW_UP_EVAL_CASES)[number]): Promise<unknown> {
  const response = await chatFetch(GATEWAY, {
    method: 'POST',
    headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...chatModel(spec.model),
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: spec.systemPrompt },
        {
          role: 'user',
          // Built through the registry's own function, so a change to the
          // request shape is exercised here rather than diverging silently
          // from what the product sends.
          content: spec.buildUserMessage({
            note: testCase.note,
            encounterDate: testCase.encounterDate,
          }),
        },
      ],
    }),
  });

  if (!response.ok) {
    throw new Error(`gateway ${response.status}: ${await response.text().catch(() => '')}`);
  }

  const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const content = data.choices?.[0]?.message?.content ?? '';
  try {
    return JSON.parse(content);
  } catch {
    return content;
  }
}

const results: FollowUpCaseResult[] = [];

for (const testCase of FOLLOW_UP_EVAL_CASES) {
  process.stdout.write(`running ${testCase.id}… `);
  try {
    const raw = await extract(testCase);
    const result = scoreFollowUpCase(testCase, raw);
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
      matched: 0,
      expected: testCase.expected.length,
      misclassified: [],
      invented: [],
      quotesOffered: 0,
      quotesVerbatim: 0,
      timingProblems: [],
      unreadable: true,
      passed: false,
    });
  }
}

console.log('');
console.log(formatFollowUpReport(results));

process.exit(results.every((r) => r.passed) ? 0 : 1);
