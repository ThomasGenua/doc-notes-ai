import { z } from 'zod';

// The amounts belong to invented test services. Keep the expected results
// in the candidate, separate from the observer's worksheet.
export const BILLING_EXERCISES = [
  {
    id: 'mixed-correction',
    task: 'Pay the $50 service, reject the $12 service, then pay both on a revision of the same request.',
    first: 5000,
    current: 6200,
    decisions: 2,
  },
  {
    id: 'replacement',
    task: 'Reject both services, then pay a linked replacement in full. Check that the original stays rejected.',
    first: 0,
    current: 6200,
    decisions: 2,
  },
  {
    id: 'reduction',
    task: 'Pay both services, then reduce the first payment by $12 in a later adjustment.',
    first: 6200,
    current: 5000,
    decisions: 2,
  },
  {
    id: 'duplicate-and-conflict',
    task: 'Pay only the $50 service. Repeat the receipt, then present a conflicting full payment with the same revision. Verify the balance and history stay unchanged.',
    first: 5000,
    current: 5000,
    decisions: 1,
  },
] as const;

const seconds = z.int().min(0).max(86400).nullable();
const cents = z.int().min(0).max(999999).nullable();
const observation = z
  .object({
    outcome: z.enum([
      'NOT_RUN',
      'BLOCKED',
      'OBSERVED',
      'WRONG_VISIT',
      'DUPLICATE_CLAIM',
      'INVALID_RECEIPT_ACCEPTED',
    ]),
    entrySeconds: seconds,
    reconciliationSeconds: seconds,
    retypedFields: z.int().min(0).max(10000).nullable(),
    firstPaidCents: cents,
    currentPaidCents: cents,
    decisions: z.int().min(0).max(1000).nullable(),
  })
  .strict();
const schema = z
  .object({
    schema: z.literal(1),
    revision: z.string().regex(/^[a-f0-9]{40}$/),
    environment: z.enum(['NOT_RUN', 'LOCAL_REHEARSAL', 'PARTNER_SANDBOX']),
    exercises: z
      .array(
        z
          .object({
            id: z.string(),
            usual: observation,
            handoff: observation,
          })
          .strict(),
      )
      .length(BILLING_EXERCISES.length),
  })
  .strict();

export function billingPilot(revision: string) {
  const blank = () => ({
    outcome: 'NOT_RUN',
    entrySeconds: null,
    reconciliationSeconds: null,
    retypedFields: null,
    firstPaidCents: null,
    currentPaidCents: null,
    decisions: null,
  });
  return schema.parse({
    schema: 1,
    revision,
    environment: 'NOT_RUN',
    exercises: BILLING_EXERCISES.map(({ id }) => ({ id, usual: blank(), handoff: blank() })),
  });
}

export function summarizeBillingPilot(input: unknown, revision: string) {
  const sheet = schema.parse(input);
  if (sheet.revision !== revision) throw Error('Candidate changed');
  const unresolved: { id: string; workflow: 'usual' | 'handoff'; reason: string }[] = [];
  const savings = { entrySeconds: 0, reconciliationSeconds: 0, retypedFields: 0 };
  let matchedPairs = 0;
  let stop = false;
  sheet.exercises.forEach((pair, i) => {
    const expected = BILLING_EXERCISES[i]!;
    if (pair.id !== expected.id) throw Error('Exercise changed');
    const prior = unresolved.length;
    for (const workflow of ['usual', 'handoff'] as const) {
      const { outcome, ...values } = pair[workflow];
      if (outcome !== 'NOT_RUN' && sheet.environment === 'NOT_RUN') throw Error('Missing environment');
      if (outcome !== 'OBSERVED') {
        if (Object.values(values).some((n) => n !== null)) throw Error('Unexpected measurement');
        unresolved.push({ id: pair.id, workflow, reason: outcome });
        if (outcome !== 'NOT_RUN' && outcome !== 'BLOCKED') stop = true;
        continue;
      }
      if (
        Object.values(values).some((n) => n === null) ||
        (!values.entrySeconds && !values.reconciliationSeconds)
      )
        throw Error('Incomplete observation');
      if (
        values.firstPaidCents !== expected.first ||
        values.currentPaidCents !== expected.current ||
        values.decisions !== expected.decisions
      ) {
        unresolved.push({ id: pair.id, workflow, reason: 'LEDGER_MISMATCH' });
        stop = true;
      }
    }
    if (unresolved.length === prior) {
      matchedPairs++;
      for (const key of ['entrySeconds', 'reconciliationSeconds', 'retypedFields'] as const)
        savings[key] += pair.usual[key]! - pair.handoff[key]!;
    }
  });
  return {
    revision,
    environment: sheet.environment,
    plannedPairs: sheet.exercises.length,
    matchedPairs,
    stop,
    unresolved,
    usualMinusHandoff: matchedPairs && !stop ? savings : null,
    limitation:
      'Synthetic observations only. Operator declarations require independent verification. No partner or clinical approval is implied.',
  };
}
