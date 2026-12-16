import { z } from 'zod';
import { digest, WorkflowError } from '../clinical/connected/shared.js';
import type { billingSource } from './visit-review.js';
import type { Scope } from './ohip-visit.js';
import { healthNumberValid } from './ohip.js';

type Source = Awaited<ReturnType<typeof billingSource>>;
export const externalCheck = z
  .object({
    result: z.enum(['eligible', 'ineligible', 'recheck']),
    reference: z
      .string()
      .trim()
      .regex(/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,63}$/),
    confirmed: z.literal(true),
  })
  .strict();

function identity(src: Source) {
  return digest({ patient: src.p.id, card: src.patient, day: src.day, clinic: src.clinic.id });
}

// A partner result belongs to the exact appointment, service date and card
// in its signed request. Superseded or mismatching evidence cannot clear a hold.
export async function eligibility(s: Scope, src: Source) {
  const check = (
    await s.tx.query<{
      id: string;
      method: 'external' | 'partner';
      result: 'eligible' | 'ineligible' | 'recheck';
      reference: string | null;
      recorded: Date;
      current: boolean;
    }>(
      `SELECT * FROM (
    SELECT id,'external' AS method,result,reference,created_at AS recorded,
      identity_hash=$4 AND service_day=$5::date AS current
    FROM private.ohip_eligibility
    WHERE physician_id=$1 AND practice_id=$2 AND note_id=$3
    UNION ALL
    SELECT id,'partner',stage,reference,updated_at,
      packet->'patient'=$6::jsonb AND packet->>'day'=$5::date::text
    FROM private.visit_accounts
    WHERE physician_id=$1 AND practice_id=$2 AND appointment_id=$7 AND patient_id=$8
      AND kind='eligibility' AND stage IN ('eligible','ineligible')
  ) checks ORDER BY recorded DESC,id LIMIT 1`,
      [
        s.actor.userId,
        s.clinic,
        src.record.note_id,
        identity(src),
        src.day,
        JSON.stringify(src.patient),
        src.record.appointment_id,
        src.p.id,
      ],
    )
  ).rows[0];
  if (!check) return null;
  return {
    token: digest(check),
    method: check.method,
    recorded: check.recorded,
    result: check.current ? check.result : ('recheck' as const),
    reference:
      check.current && !check.reference?.replace(/\D/g, '').includes(src.patient.healthNumber)
        ? check.reference
        : null,
  };
}

export async function recordEligibility(s: Scope, src: Source, check: z.infer<typeof externalCheck>) {
  if (src.restricted || !src.patient.dob || !healthNumberValid(src.patient.healthNumber) || src.day > s.today)
    throw new WorkflowError(422, 'Review the service date, consent and Ontario health card first.');
  if (check.reference.replace(/\D/g, '').includes(src.patient.healthNumber))
    throw new WorkflowError(422, 'Keep the health number out of the confirmation reference.');
  await s.tx.query(
    `INSERT INTO private.ohip_eligibility(physician_id,practice_id,note_id,identity_hash,service_day,result,reference)
     VALUES($1,$2,$3,$4,$5,$6,$7)`,
    [s.actor.userId, s.clinic, src.record.note_id, identity(src), src.day, check.result, check.reference],
  );
}
