import { z } from 'zod';
import type { Actor, Executor } from '../db.js';
import { practiceTransaction } from '../clinical/connected/practice-work.js';
import { digest, id, parse, WorkflowError } from '../clinical/connected/shared.js';
import { practiceBilling } from './visit-review.js';
import { readBook } from './ohip-schedule.js';
import { audit, conflict, getVisit, type Scope } from './ohip-visit.js';
import { evidenceIndex } from './ohip-evidence.js';

// Include fees carried forward after partial rejection, and other notes
// routed to the partner. Return codes only, scoped to this physician.
export async function feesElsewhere(
  tx: Executor,
  physician: string,
  visits: { note: string; patient: string; day: string }[],
) {
  const codes = new Map<string, string[]>();
  if (!visits.length) return codes;
  const rows = await tx.query<{ note: string; code: string }>(
    `WITH targets AS (
      SELECT t.*,left(regexp_replace(p.health_card_number,'[^0-9]','','g'),10) AS card
      FROM jsonb_to_recordset($2::jsonb) t(note uuid,patient uuid,day text)
      JOIN public.patients p ON p.id=t.patient AND p.physician_id=$1
    ), other AS (
      SELECT t.note,t.day,c.id,c.items FROM targets t
      JOIN public.ohip_claims c ON c.physician_id=$1 AND c.note_id IS DISTINCT FROM t.note
        AND (c.patient_id=t.patient OR (length(t.card)=10 AND c.health_number=t.card))
    )
    SELECT o.note,i->>'feeCode' AS code FROM other o
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(o.items)='array' THEN o.items ELSE '[]'::jsonb END) i
      WHERE i->>'serviceDate'=o.day
    UNION
    SELECT o.note,l->>'feeCode' FROM other o
      JOIN private.ohip_attempts a ON a.claim_id=o.id AND a.physician_id=$1
      JOIN private.ohip_advice d ON d.claim_id=o.id AND d.batch_id=a.batch_id AND d.physician_id=$1
      CROSS JOIN LATERAL jsonb_array_elements(d.lines) l
      WHERE a.payload->'items'->0->>'serviceDate'=o.day AND l->>'status'<>'rejected'
    UNION
    SELECT t.note,i->>'code' FROM targets t
      JOIN private.visit_accounts a ON a.physician_id=$1 AND a.note_id<>t.note AND a.kind='claim'
        AND a.packet->>'day'=t.day AND (a.patient_id=t.patient OR (length(t.card)=10 AND a.packet->'patient'->>'healthNumber'=t.card))
      CROSS JOIN LATERAL jsonb_array_elements(coalesce(a.packet->'services',jsonb_build_array(a.packet))) i`,
    [physician, JSON.stringify(visits)],
  );
  for (const row of rows.rows) {
    const list = codes.get(row.note) ?? [];
    list.push(row.code);
    codes.set(row.note, list);
  }
  return codes;
}

const query = z
  .object({
    noteId: id,
    stamp: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    partner: z.literal(true).optional(),
    selected: z.array(z.string().regex(/^[A-Z]\d{3}[A-Z]$/)).max(99),
  })
  .strict();

export async function visitSuggestions(
  s: Scope,
  raw: unknown,
  event: 'suggestions' | 'ai-review' | 'recheck',
) {
  const { noteId, stamp, selected, partner } = parse(query, raw);
  const v = await getVisit(s, noteId);
  if (
    (partner
      ? stamp !== undefined || v.row || v.src.contract?.claimProtocol !== 'services-v2'
      : v.stamp !== stamp) ||
    !v.schedule ||
    v.src.restricted ||
    v.src.day > s.today ||
    (v.row && !['draft', 'ready'].includes(v.row.status)) ||
    v.history.some((a) => a.submitted) ||
    (v.check && v.check.result !== 'eligible')
  )
    conflict();
  const patientId = v.src.p.id;
  const other = await feesElsewhere(s.tx, s.actor.userId, [
    { note: noteId, patient: patientId, day: v.src.day },
  ]);
  // A partner draft may use only services covered by both dated books.
  // Reuse the local rates and add the partner's documentation checklist.
  const rules = new Map(v.src.rules?.codes.map((r) => [r.code, r.requirements]));
  const schedule = partner
    ? {
        ...v.schedule,
        codes: v.schedule.codes
          .filter((f) => rules.has(f.code))
          .map((f) => ({ ...f, requirements: [...new Set([...f.requirements, ...rules.get(f.code)!])] })),
      }
    : v.schedule;
  const matches = evidenceIndex(schedule)(
    [v.src.record.notes, v.src.record.additions].filter(Boolean).join('\n'),
    selected,
    other.get(noteId),
  );
  if (event !== 'recheck') await audit(s, event, noteId, patientId);
  return {
    patientId,
    matches,
    fingerprint: digest({ stamp: v.stamp, selected, matches, partner: partner ? v.src.hash : null }),
  };
}

export function aiFeeReview(actor: Actor, raw: unknown, recheck = false) {
  const {
    aiConsent: _consent,
    fingerprint,
    ...input
  } = parse(
    query.extend({
      aiConsent: z.literal(true),
      fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    }),
    raw,
  );
  return practiceTransaction(actor, async (tx) => {
    const access = await practiceBilling(tx, actor);
    if (!access) throw new WorkflowError(403, 'Ontario practice membership required.');
    const clinic = access.clinic.id;
    const book = await readBook(tx, actor.userId, clinic);
    const today = (await tx.query("SELECT (now() AT TIME ZONE 'America/Toronto')::date AS day")).rows[0]!.day;
    const result = await visitSuggestions(
      { tx, actor, clinic, book, today },
      input,
      recheck ? 'recheck' : 'ai-review',
    );
    if (!result.matches.length || result.fingerprint !== fingerprint) conflict();
    return result;
  });
}
