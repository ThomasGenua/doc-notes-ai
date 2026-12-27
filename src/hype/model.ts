import {
  BILLING_EXERCISES,
  billingPilot,
  summarizeBillingPilot,
} from '../../server/src/release/billing-pilot';

export type CaseId = (typeof BILLING_EXERCISES)[number]['id'];
export type PilotSheet = ReturnType<typeof billingPilot>;
export type Arm = 'usual' | 'handoff';
export type Observation = PilotSheet['exercises'][number][Arm];
export type Measurement = Exclude<keyof Observation, 'outcome'>;

export interface Receipt {
  revision: number;
  reference: string;
  paidCents: number;
  services: { code: string; status: string; paidCents: number }[];
}
export interface Exercise {
  id: CaseId;
  day: string;
  receipts: Receipt[];
}
export interface Recording {
  audio: string;
  duration: number;
  peaks: number[];
  turns: { speaker: string; text: string; start: number }[];
}
export interface Demo {
  revision: string;
  clean: boolean;
  name: string;
  recording: Recording;
  services: { code: string; amount: number; units: number; diagnosis: string }[];
  account: string;
  cases: Exercise[];
}

export const scenarios = {
  'mixed-correction': { title: 'Partial payment', action: 'Apply corrected report' },
  replacement: { title: 'Full rejection', action: 'Approve linked replacement' },
  reduction: { title: 'Payment reduction', action: 'Apply reduced payment' },
  'duplicate-and-conflict': { title: 'Duplicate and conflict', action: 'Replay first receipt' },
} satisfies Record<CaseId, { title: string; action: string }>;

export type Visit = {
  phase: 'draft' | 'corrected' | 'services' | 'report' | 'replay' | 'done';
  selected: string[];
};
export const startVisit = (): Visit => ({ phase: 'draft', selected: [] });
export type Action =
  | 'correct'
  | 'undo'
  | 'sign'
  | 'approve'
  | 'resolve'
  | 'conflict'
  | 'reset'
  | { toggle: string };

// Case changes switch between independent visits. Only the two fixed test
// services can be selected, and changing a signed visit requires a fresh run.
export function advance(visit: Visit, action: Action, id: CaseId, services: Demo['services']): Visit {
  const { phase, selected } = visit;
  if (action === 'reset') return startVisit();
  if (phase === 'draft' && action === 'correct') return { ...visit, phase: 'corrected' };
  if (phase === 'corrected' && action === 'undo') return startVisit();
  if (phase === 'corrected' && action === 'sign') return { ...visit, phase: 'services' };
  if (phase === 'services') {
    if (typeof action === 'object' && services.some((item) => item.code === action.toggle)) {
      const code = action.toggle;
      return {
        ...visit,
        selected: selected.includes(code) ? selected.filter((c) => c !== code) : [...selected, code],
      };
    }
    if (action === 'approve' && services.length === 2 && services.every((s) => selected.includes(s.code)))
      return { ...visit, phase: 'report' };
  }
  if (phase === 'report' && action === 'resolve')
    return { ...visit, phase: id === 'duplicate-and-conflict' ? 'replay' : 'done' };
  if (phase === 'replay' && action === 'conflict' && id === 'duplicate-and-conflict')
    return { ...visit, phase: 'done' };
  return visit;
}

export function decisions(exercise: Exercise, visit: Visit) {
  if (visit.phase === 'done' && exercise.id !== 'duplicate-and-conflict') return exercise.receipts;
  if (['report', 'replay', 'done'].includes(visit.phase)) return exercise.receipts.slice(0, 1);
  return [];
}

const cad = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' });
export const money = (cents: number) => cad.format(cents / 100);

export const fields = {
  entrySeconds: ['Entry', 'seconds', 86400],
  reconciliationSeconds: ['Reconciliation', 'seconds', 86400],
  retypedFields: ['Retyped fields', 'count', 10000],
  firstPaidCents: ['First payment', 'CAD cents', 999999],
  currentPaidCents: ['Current payment', 'CAD cents', 999999],
  decisions: ['Decisions', 'count', 1000],
} as const satisfies Record<Measurement, [string, string, number]>;

export const outcomes = {
  NOT_RUN: 'Not run',
  OBSERVED: 'Observed',
  BLOCKED: 'Blocked',
  WRONG_VISIT: 'Wrong visit',
  DUPLICATE_CLAIM: 'Duplicate claim',
  INVALID_RECEIPT_ACCEPTED: 'Invalid receipt accepted',
} satisfies Record<Observation['outcome'], string>;

// Playback never supplies an observation or changes the environment. Validate
// the worksheet with the same rules as the CLI before replacing a saved row.
export function saveObservation(sheet: PilotSheet, id: CaseId, arm: Arm, row: Observation): PilotSheet {
  const next = structuredClone(sheet);
  const pair = next.exercises.find((p) => p.id === id);
  if (!pair) throw Error('Unknown exercise');
  pair[arm] = { ...row };
  const empty = next.exercises.every((p) => p.usual.outcome === 'NOT_RUN' && p.handoff.outcome === 'NOT_RUN');
  next.environment = empty ? 'NOT_RUN' : 'LOCAL_REHEARSAL';
  summarizeBillingPilot(next, sheet.revision);
  return next;
}

export { BILLING_EXERCISES, billingPilot, summarizeBillingPilot };
