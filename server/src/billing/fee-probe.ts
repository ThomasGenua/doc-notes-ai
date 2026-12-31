import { WorkflowError } from '../clinical/connected/shared.js';
import { evidenceIndex } from './ohip-evidence.js';
import type { FeeWindow } from './ohip-schedule.js';

function coverage(period?: FeeWindow) {
  if (!period) return null;
  const owners = new Map<string, string>();
  const shared = new Set<string>();
  let configured = 0,
    missingRate = 0;
  for (const fee of period.codes) {
    if (!fee.review) continue;
    configured++;
    if (fee.unitCents == null) missingRate++;
    for (const phrase of fee.review.phrases) {
      const key = phrase.toLowerCase();
      if (owners.has(key) && owners.get(key) !== fee.code) shared.add(key);
      owners.set(key, fee.code);
    }
  }
  return { source: period.source, fees: period.codes.length, configured, missingRate, shared: shared.size };
}

// Both columns use identical synthetic inputs and the same matcher as the
// board. Neither patient identifiers nor note text are accepted by this API.
export function simulateFees(
  current: FeeWindow | undefined,
  proposed: FeeWindow | undefined,
  request: { code?: string | undefined; phrase: number; base?: string | undefined },
  comparing: boolean,
) {
  const periods = [proposed, current];
  const selected = request.code
    ? periods.map((w) => w?.codes.find((c) => c.code === request.code && c.review)).find(Boolean)
    : periods.map((w) => w?.codes.find((c) => c.review)).find(Boolean);
  const summary = { current: coverage(current), proposed: coverage(proposed), comparing };
  if (!selected?.review) return { ...summary, rule: null };
  const { code } = selected;
  // A removed phrase or base can be the most important change to test.
  // Present both books' inputs with the proposed choices first.
  const rules = periods.map((p) => p?.codes.find((fee) => fee.code === code)?.review);
  const phrases = [...new Set(rules.flatMap((r) => r?.phrases ?? []))];
  const bases = [...new Set(rules.flatMap((r) => r?.withAny ?? []))];
  const phrase = phrases[request.phrase];
  const base = request.base ?? bases[0] ?? null;
  if (phrase == null || (base && !bases.includes(base)))
    throw new WorkflowError(400, 'Select a configured phrase and base service.');
  const chosen = base ? [base] : [];
  const scenarios = [
    { kind: 'performed', line: phrase, selected: chosen, elsewhere: [] },
    { kind: 'negative', line: 'No ' + phrase, selected: chosen, elsewhere: [] },
    { kind: 'planned', line: 'Plan:\n' + phrase, selected: chosen, elsewhere: [] },
    { kind: 'alreadySelected', line: phrase, selected: [...chosen, code], elsewhere: [] },
    { kind: 'elsewhere', line: phrase, selected: chosen, elsewhere: [code] },
    ...(base ? [{ kind: 'withoutBase', line: phrase, selected: [], elsewhere: [] }] : []),
  ];
  const before = current && evidenceIndex(current, true);
  const after = proposed && evidenceIndex(proposed, true);
  const cases = scenarios.map(({ kind, line, selected, elsewhere }) => {
    const run = (find: ReturnType<typeof evidenceIndex> | undefined) =>
      find?.(line, selected, elsewhere).map((m) => m.code) ?? [];
    return { kind, current: run(before), proposed: run(after) };
  });
  return {
    ...summary,
    rule: {
      code,
      description: selected.description,
      phrases,
      phrase: request.phrase,
      bases,
      base,
      cases,
    },
  };
}
