/**
 * Runs the note-generation evals against the real model and prints a report.
 *
 *   npm run eval
 *
 * Requires AI_GATEWAY_API_KEY, because the thing being measured is the model's
 * output. There is no stub mode: a run against a fake gateway would produce a
 * number that looks like a score and means nothing, and someone would
 * eventually quote it.
 *
 * This calls the registry directly rather than going through the HTTP route.
 * The route's job is authentication and the PHI disclosure, neither of which is
 * under test here, and requiring a signed-in physician and a database to
 * measure prompt quality would mean it never gets run.
 *
 * Exit code is 1 when any case fails, so it can gate a prompt change.
 *
 * Two honest limits:
 *
 * The cases are synthetic. They were written against the failure modes that
 * matter — doses, laterality, negation, numbers, invented objective findings,
 * allergy safety, discontinued medications, declined interventions, pain-scale
 * precision, family-history conflation, code status, and results reported
 * before they exist — but a dozen short encounters is a smoke test, not a
 * measurement of how this performs on real consultations. Growing it from real
 * (de-identified) transcripts is the obvious next step and cannot be done from
 * here.
 *
 * Scoring is substring matching, so it under-credits paraphrase. A falling
 * recall number is worth investigating; it is not proof the note got worse.
 */
import { AI_FUNCTIONS } from '../src/ai/registry.js';
import { EVAL_CASES } from '../src/ai/evals/cases.js';
import { scoreCase, formatReport, summarizeRun, type CaseResult } from '../src/ai/evals/score.js';

const GATEWAY = process.env.AI_GATEWAY_URL ?? 'https://ai.gateway.lovable.dev/v1/chat/completions';
const API_KEY = process.env.AI_GATEWAY_API_KEY;

if (!API_KEY) {
  console.error(
    'AI_GATEWAY_API_KEY is not set.\n\n' +
      'These evals measure what the model actually produces, so they need a real\n' +
      'gateway. The scorer itself is covered by src/ai/evals/score.test.ts and\n' +
      'runs without one.',
  );
  process.exit(2);
}

const spec = AI_FUNCTIONS['voice-to-note']!;

async function generate(transcript: string, chartContext?: string): Promise<string> {
  // Mirrors what the route sends, so the eval measures the prompt in the shape
  // it is actually used in rather than an idealised one.
  const body: Record<string, unknown> = { transcript };
  if (chartContext) {
    body.patientContext = {
      allergies: pick(chartContext, 'Known allergies:'),
      medications: pick(chartContext, 'Current medications:'),
      problems: pick(chartContext, 'Active problems:'),
    };
  }

  const response = await fetch(GATEWAY, {
    method: 'POST',
    headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: spec.model,
      messages: [
        { role: 'system', content: spec.systemPrompt },
        { role: 'user', content: spec.buildUserMessage(body) },
      ],
    }),
  });

  if (!response.ok) {
    throw new Error(`gateway ${response.status}: ${await response.text().catch(() => '')}`);
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return data.choices?.[0]?.message?.content ?? '';
}

/** Pulls one labelled line out of a fixture's chart block back into a list. */
function pick(chartContext: string, label: string): string[] {
  const line = chartContext.split('\n').find((l) => l.startsWith(label));
  if (!line) return [];
  return line
    .slice(label.length)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const results: CaseResult[] = [];

for (const testCase of EVAL_CASES) {
  process.stdout.write(`running ${testCase.id}… `);
  try {
    const note = await generate(testCase.transcript, testCase.chartContext);
    const result = scoreCase(testCase, note);
    results.push(result);
    console.log(result.passed ? 'pass' : 'FAIL');
  } catch (err) {
    console.log('error');
    console.error(`  ${err instanceof Error ? err.message : String(err)}`);
    // Recorded as a total failure rather than skipped. A case that could not
    // run is not a case that passed, and a run that quietly drops it reports a
    // better score than the system earned.
    results.push({
      id: testCase.id,
      intent: testCase.intent,
      recalled: [],
      missed: testCase.required.map((f) => f.label),
      violations: [],
      recall: 0,
      passed: false,
    });
  }
}

console.log(`\n${formatReport(results)}`);

process.exit(summarizeRun(results).passed === results.length ? 0 : 1);
