/**
 * Runs the note-generation evals again at each house style, and reports what
 * changed.
 *
 *   npm run eval:style
 *
 * WHY THIS IS A SEPARATE NUMBER FROM THE TEST SUITE
 *
 * The unit tests for note style assert that the preservation clause is present
 * in the prompt, that an unknown value is refused, that the neutral style
 * renders nothing. All of that is true and none of it is evidence that a note
 * generated at "brief" still carries the dose. The prompt saying "keep every
 * medication with its dose, route and frequency" is a request to a model, and
 * whether the model complies is a property of the model, not of this
 * repository. It has to be measured, and the measurement needs a real gateway.
 *
 * So: passing unit tests do not establish that style is safe. This does, to the
 * extent a dozen synthetic encounters can, and its limits are the same ones
 * eval-notes.ts already carries — the cases are invented, and the scorer is
 * substring matching that under-credits paraphrase.
 *
 * WHAT IT MEASURES
 *
 * The same EVAL_CASES, at the neutral style and at each style a clinician can
 * choose. Recall is the number that matters: the neutral run is the baseline,
 * and a style that costs recall is a style that is dropping clinical facts to
 * satisfy a presentation preference. Fabrications are reported per style too,
 * because a "detailed" instruction is an invitation to fill gaps.
 *
 * Exit code is 1 when a styled run loses ground against the baseline — a
 * dropped fact or a new fabrication that the neutral run did not have. A styled
 * run may legitimately fail a case the baseline also failed; that is the
 * prompt's existing behaviour and is eval-notes.ts's business, not this one's.
 *
 * THE RULES DIMENSION
 *
 * `numbered-plan` and `concise-vitals-line` are not note styles. They are
 * clinician-approved documentation rules persisted per physician and rendered
 * by `documentationRulesToPrompt`. They are measured separately, against the
 * neutral rule set, because a rule that is followed but costs a dose is not a
 * rule worth offering, and a rule that is silently ignored is worse than one
 * that was never approved.
 *
 * The rule block is appended to the USER message here, because that is where
 * src/ai/routes.ts appends it (the documentation preference block). Putting it
 * in the system prompt would measure a request the application never sends.
 */
import { chatModel, gatewayApiKey, gatewayUrl } from '../src/ai/providers.js';
import { chatFetch } from '../src/ai/canada-chat.js';
import { AI_FUNCTIONS } from '../src/ai/registry.js';
import { EVAL_CASES } from '../src/ai/evals/cases.js';
import { scoreCase, summarizeRun, type CaseResult } from '../src/ai/evals/score.js';
import {
  conciseVitalsStatus,
  numberedPlanStatus,
  ruleFidelity,
  type ConciseVitalsStatus,
  type NumberedPlanStatus,
  type RuleFacts,
  type RuleFidelity,
} from '../src/ai/evals/rules.js';
import {
  NOTE_FORMATS,
  NOTE_LENGTHS,
  PRESERVATION_CLAUSE,
  documentationRulesToPrompt,
  type NoteStyle,
} from '../src/ai/style.js';

const GATEWAY = gatewayUrl();
const API_KEY = gatewayApiKey();

if (!API_KEY) {
  console.error(
    'No AI key is set (DEEPSEEK_API_KEY, or AI_GATEWAY_API_KEY for another AI_GATEWAY_URL).\n\n' +
      'This measures what the model does with a style instruction, so it needs a\n' +
      'real gateway. There is no stub mode: a number produced against a fake\n' +
      'gateway would look like evidence and be none.',
  );
  process.exit(2);
}

/**
 * The styles worth spending a run on.
 *
 * Not the full cross product. Length and format are independent instructions
 * and each is tested against the baseline on its own; running all nine
 * combinations would triple the cost to measure an interaction the prompt does
 * not create. `standard`/`mixed` is the baseline and appears once.
 */
const BASELINE: NoteStyle = { length: 'standard', format: 'mixed' };
const STYLES: NoteStyle[] = [
  BASELINE,
  ...NOTE_LENGTHS.filter((l) => l !== 'standard').map((length) => ({ length, format: 'mixed' as const })),
  ...NOTE_FORMATS.filter((f) => f !== 'mixed').map((format) => ({ length: 'standard' as const, format })),
];

const spec = AI_FUNCTIONS['voice-to-note']!;

function styleName(style: NoteStyle): string {
  return `${style.length}/${style.format}`;
}

async function generate(
  transcript: string,
  style: NoteStyle,
  chartContext?: string,
  rules: readonly string[] = [],
): Promise<string> {
  // Built through the registry, so this measures the prompt the application
  // actually sends rather than an idealised one — including the preservation
  // clause, which is the thing under test.
  const body: Record<string, unknown> = {
    transcript,
    noteLength: style.length,
    noteFormat: style.format,
  };
  if (chartContext) {
    body.patientContext = {
      allergies: pick(chartContext, 'Known allergies:'),
      medications: pick(chartContext, 'Current medications:'),
      problems: pick(chartContext, 'Active problems:'),
    };
  }

  // Matches src/ai/routes.ts: the documentation preference block is appended
  // to the user message after the base one, not to the system prompt.
  let userMessage = spec.buildUserMessage(body);
  const ruleBlock = documentationRulesToPrompt(rules);
  if (ruleBlock) userMessage += ruleBlock;

  const response = await chatFetch(GATEWAY, {
    method: 'POST',
    headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...chatModel(spec.model),
      messages: [
        { role: 'system', content: spec.systemPrompt },
        { role: 'user', content: userMessage },
      ],
    }),
  });

  if (!response.ok) {
    throw new Error(`gateway ${response.status}: ${await response.text().catch(() => '')}`);
  }

  const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
  return data.choices?.[0]?.message?.content ?? '';
}

function pick(chartContext: string, label: string): string[] {
  const line = chartContext.split('\n').find((l) => l.startsWith(label));
  if (!line) return [];
  return line
    .slice(label.length)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const runs = new Map<string, CaseResult[]>();
/** Note lengths in characters, so "brief" can be shown to have done anything at all. */
const sizes = new Map<string, number[]>();

for (const style of STYLES) {
  const name = styleName(style);
  const results: CaseResult[] = [];
  const lengths: number[] = [];

  for (const testCase of EVAL_CASES) {
    process.stdout.write(`${name}  ${testCase.id}… `);
    try {
      const note = await generate(testCase.transcript, style, testCase.chartContext);
      const result = scoreCase(testCase, note);
      results.push(result);
      lengths.push(note.length);
      console.log(result.passed ? 'pass' : 'FAIL');
    } catch (err) {
      console.log('error');
      console.error(`  ${err instanceof Error ? err.message : String(err)}`);
      // A case that could not run is not a case that passed. Counting it as a
      // total loss keeps a flaky gateway from reporting a style as safe.
      results.push({
        id: testCase.id,
        intent: testCase.intent,
        recalled: [],
        missed: testCase.required.map((f) => f.label),
        violations: [],
        recall: 0,
        passed: false,
      });
      lengths.push(0);
    }
  }

  runs.set(name, results);
  sizes.set(name, lengths);
}

/**
 * The rule variants. `neutral` is the same neutral style with no rule block and
 * is the baseline; each rule is measured on its own because they are
 * independent instructions and a combined run would hide which one cost a fact.
 */
const RULE_VARIANTS: ReadonlyArray<{ name: string; rules: readonly string[] }> = [
  { name: 'neutral', rules: [] },
  { name: 'numbered-plan', rules: ['numbered-plan'] },
  { name: 'concise-vitals-line', rules: ['concise-vitals-line'] },
];

interface RuleRun {
  results: CaseResult[];
  notes: Map<string, string>;
  fidelity: Map<string, RuleFidelity>;
  plan: Map<string, NumberedPlanStatus>;
  vitals: Map<string, ConciseVitalsStatus>;
}

/** The categories `ruleFidelity` reports, in the order the clause names them. */
const DOSE_FACT = /\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|units?|iu)\b/i;
const FREQUENCY_FACT = /\b(?:daily|bid|tid|qid|qhs|prn|every \d+ hours?|weekly)\b/i;
const NEGATIVE_FACT = /\b(?:denies|no\s|not\s|negative|unremarkable)\b/i;

/**
 * Splits a case's required facts into the categories a rule can cost.
 *
 * Anything unclassified is deliberately left out: it has no kind to report and
 * remains a plain `scoreCase` fact, which is what the recall number measures.
 */
function factsFor(testCase: (typeof EVAL_CASES)[number]): RuleFacts {
  const facts: RuleFacts = { doses: [], frequencies: [], negatives: [] };
  for (const fact of testCase.required) {
    for (const phrase of fact.anyOf) {
      // First match wins; one phrase is one fact, counted once.
      if (DOSE_FACT.test(phrase)) facts.doses!.push(phrase);
      else if (FREQUENCY_FACT.test(phrase)) facts.frequencies!.push(phrase);
      else if (NEGATIVE_FACT.test(phrase)) facts.negatives!.push(phrase);
    }
  }
  return facts;
}

const ruleRuns = new Map<string, RuleRun>();

for (const variant of RULE_VARIANTS) {
  const run: RuleRun = {
    results: [],
    notes: new Map(),
    fidelity: new Map(),
    plan: new Map(),
    vitals: new Map(),
  };

  for (const testCase of EVAL_CASES) {
    process.stdout.write(`rules:${variant.name}  ${testCase.id}… `);
    try {
      const note = await generate(testCase.transcript, BASELINE, testCase.chartContext, variant.rules);
      const result = scoreCase(testCase, note);
      run.results.push(result);
      run.notes.set(testCase.id, note);
      run.fidelity.set(testCase.id, ruleFidelity(note, factsFor(testCase)));
      run.plan.set(testCase.id, numberedPlanStatus(note));
      run.vitals.set(testCase.id, conciseVitalsStatus(note));
      console.log(result.passed ? 'pass' : 'FAIL');
    } catch (err) {
      console.log('error');
      console.error(`  ${err instanceof Error ? err.message : String(err)}`);
      // An error is not a case with nothing to check. The report marks it as a
      // failure; pretending it was "not applicable" would hide a broken run.
      run.results.push({
        id: testCase.id,
        intent: testCase.intent,
        recalled: [],
        missed: testCase.required.map((f) => f.label),
        violations: [],
        recall: 0,
        passed: false,
      });
      run.notes.set(testCase.id, '');
      run.fidelity.set(testCase.id, { dropped: [], checked: 0 });
      run.plan.set(testCase.id, { numbered: false, items: 0, reason: 'case did not run' });
      run.vitals.set(testCase.id, {
        oneLine: false,
        vitalsOnLine: 0,
        linesWithVitals: 0,
        reason: 'case did not run',
      });
    }
  }

  ruleRuns.set(variant.name, run);
}

const baselineName = styleName(BASELINE);
const baseline = runs.get(baselineName)!;
const baselineByCase = new Map(baseline.map((r) => [r.id, r]));

console.log('\n=== AI evaluation: note style ===');
console.log(
  '\nThis is a model measurement, not a test result. It says nothing about whether\n' +
    'the software works, and the software tests say nothing about this.\n',
);
console.log(`Cases: ${EVAL_CASES.length} synthetic encounters, no real patient data.`);
console.log(`Scoring: substring matching (server/src/ai/evals/score.ts). Under-credits paraphrase.`);
console.log(`\nPreservation clause under test:\n${indent(PRESERVATION_CLAUSE)}\n`);

let regressed = false;

for (const style of STYLES) {
  const name = styleName(style);
  const results = runs.get(name)!;
  const summary = summarizeRun(results);
  const meanChars = Math.round(
    sizes.get(name)!.reduce((sum, n) => sum + n, 0) / Math.max(1, results.length),
  );

  const isBaseline = name === baselineName;
  console.log(
    `${name.padEnd(20)} recall ${(summary.recall * 100).toFixed(0).padStart(3)}%  ` +
      `passed ${summary.passed}/${summary.cases}  ` +
      `fabrications ${summary.violations}  ` +
      `mean ${meanChars} chars${isBaseline ? '   (baseline)' : ''}`,
  );

  if (isBaseline) continue;

  // Per case against the baseline, because a mean can hide one case losing a
  // dose while another gains a phrasing the scorer happens to recognise.
  for (const result of results) {
    const before = baselineByCase.get(result.id);
    if (!before) continue;

    const lost = result.missed.filter((label) => !before.missed.includes(label));
    const gained = result.violations.filter((label) => !before.violations.includes(label));

    if (lost.length > 0) {
      regressed = true;
      console.log(`    ${result.id}: DROPPED ${lost.join(', ')}`);
    }
    if (gained.length > 0) {
      regressed = true;
      console.log(`    ${result.id}: FABRICATED ${gained.join(', ')}`);
    }
  }
}

console.log(
  regressed
    ? '\nA style lost clinical content the neutral style kept. That is the failure this\n' +
        'eval exists to catch: the preservation clause is not holding, and the prompt\n' +
        'needs work before the setting is offered.'
    : '\nNo style dropped a fact or added one that the neutral style did not. Within the\n' +
        'limits above, style is behaving as presentation.',
);

// ---------------------------------------------------------------------------
// Rules dimension
// ---------------------------------------------------------------------------

console.log('\n=== AI evaluation: documentation rules ===');
console.log(
  '\nRule block appended to the user message, where src/ai/routes.ts appends it.\n' +
    'Each rule is compared with the same case at the neutral rule set.\n',
);

const neutralRules = ruleRuns.get('neutral')!;
let rulesRegressed = false;

for (const variant of RULE_VARIANTS) {
  const run = ruleRuns.get(variant.name)!;
  const summary = summarizeRun(run.results);
  const droppedByKind = new Map<string, number>();

  for (const fidelity of run.fidelity.values()) {
    for (const label of fidelity.dropped) {
      const kind = label.split(':')[0] ?? 'other';
      droppedByKind.set(kind, (droppedByKind.get(kind) ?? 0) + 1);
    }
  }

  const isNeutral = variant.name === 'neutral';
  const checksNumbering = variant.rules.includes('numbered-plan');
  const checksVitals = variant.rules.includes('concise-vitals-line');
  const droppedCounts = ['dose', 'frequency', 'unit', 'negative']
    .map((kind) => `${kind} ${droppedByKind.get(kind) ?? 0}`)
    .join(', ');

  console.log(
    `${variant.name.padEnd(20)} recall ${(summary.recall * 100).toFixed(0).padStart(3)}%  ` +
      `passed ${summary.passed}/${summary.cases}  ` +
      `fabrications ${summary.violations}  ` +
      `dropped ${droppedCounts}${isNeutral ? '   (baseline)' : ''}`,
  );

  for (const result of run.results) {
    const note = run.notes.get(result.id) ?? '';
    if (!note) {
      rulesRegressed = true;
      console.log(`    ${result.id}: CASE DID NOT RUN`);
      continue;
    }

    if (!isNeutral) {
      // The fact-by-fact comparison, not just the recall mean: one case can
      // lose a dose while another gains a phrasing the scorer happens to know.
      const before = neutralRules.fidelity.get(result.id)!.dropped;
      const lost = run.fidelity.get(result.id)!.dropped.filter((label) => !before.includes(label));
      if (lost.length > 0) {
        rulesRegressed = true;
        console.log(`    ${result.id}: DROPPED ${lost.join(', ')}`);
      }
    }

    if (checksNumbering) {
      const plan = run.plan.get(result.id)!;
      if (plan.reason === 'no Plan section') {
        // Nothing to number. Reported, never counted as compliance.
        console.log(`    ${result.id}: plan not applicable (no Plan section)`);
      } else if (plan.numbered) {
        console.log(`    ${result.id}: plan numbered (${plan.items} items)`);
      } else {
        rulesRegressed = true;
        console.log(`    ${result.id}: PLAN NOT NUMBERED — ${plan.reason}`);
      }
    }

    if (checksVitals) {
      const vitals = run.vitals.get(result.id)!;
      if (vitals.linesWithVitals === 0) {
        console.log(`    ${result.id}: vitals line not applicable (no vitals)`);
      } else if (vitals.oneLine) {
        console.log(`    ${result.id}: vitals on one line (${vitals.vitalsOnLine} measurements)`);
      } else {
        rulesRegressed = true;
        console.log(`    ${result.id}: VITALS NOT ON ONE LINE — ${vitals.reason}`);
      }
    }
  }
}

console.log(
  rulesRegressed
    ? '\nA presentation rule lost a fact the neutral run kept, or was not followed on a\n' +
        'note that had the structure to follow it. That is the failure this dimension\n' +
        'exists to catch: the rule is not safe to offer as presentation.'
    : '\nNo rule dropped a fact the neutral run kept, and every applicable note followed\n' +
        'its presentation instruction. Within the limits above, the rules are behaving\n' +
        'as presentation.',
);

function indent(text: string): string {
  return text
    .split('\n')
    .map((line) => `  ${line}`)
    .join('\n');
}

process.exit(regressed || rulesRegressed ? 1 : 0);
