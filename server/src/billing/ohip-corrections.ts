import { z } from 'zod';
import { id, parse, WorkflowError } from '../clinical/connected/shared.js';
import { deadline } from './visit-review.js';
import { audit, conflict, getVisit, type Scope } from './ohip-visit.js';
import { scheduleFor } from './ohip-schedule.js';

const request = z
  .object({
    practiceId: id,
    view: z.enum(['open', 'waiting', 'resolved', 'filing']),
    offset: z.int().min(0).max(10000000).default(0),
    date: z.iso.date().optional(),
    missing: z.literal(true).optional(),
  })
  .strict();
type Row = {
  noteId: string;
  day: string;
  patient: string;
  local: string | null;
  localRevision: string | null;
  correctionDue: string | null;
  amount: number;
  paid: number;
  rejected: number;
  history: { day: string; fee: string; reason: string; amount: number; file: string; current: boolean }[];
};

// One row per current visit. An adjustment to the accepted part of an old file
// cannot reopen a rejected service that has since been corrected in another file.
export async function corrections(s: Scope, raw: unknown) {
  const q = parse(request, raw);
  if (q.practiceId !== s.clinic) conflict();
  const { rows } = await s.tx.query<Row>(
    `
 WITH cases AS (
 SELECT n.id AS "noteId",concat_ws(' ',p.first_name,p.last_name) AS patient,
 (coalesce(a.scheduled_at,n.created_at) AT TIME ZONE 'America/Toronto')::date AS day,
 c.status AS local,r.revision AS "localRevision",r.correction_due AS "correctionDue",
 coalesce(r.total_cents-r.carried_fee,0) AS amount,coalesce(r.paid_cents,0) AS paid,
 coalesce(h.history,'[]') AS history,coalesce(h.rejected,0)::float8 AS rejected
 FROM public.patient_notes n JOIN public.patients p ON p.id=n.patient_id AND p.physician_id=$1 AND p.archived_at IS NULL
 LEFT JOIN public.appointments a ON a.id=n.appointment_id AND a.patient_id=p.id AND a.physician_id=$1
 LEFT JOIN public.ohip_claims c ON c.note_id=n.id AND c.physician_id=$1
 LEFT JOIN private.ohip_reviews r ON r.claim_id=c.id AND r.note_id=n.id AND r.physician_id=$1 AND r.practice_id=$2
 LEFT JOIN LATERAL (
   SELECT jsonb_agg(jsonb_build_object('fee',line->>'feeCode','reason',line->>'reason',
    'day',d.reported_on,'file',b.file_name,'amount',(x.payload->'items'->(pos::int-1)->>'feeCents')::int,
    'current',coalesce(c.batch_id=d.batch_id AND c.status='rejected',false)) ORDER BY d.id DESC,pos) AS history,
    sum((x.payload->'items'->(pos::int-1)->>'feeCents')::int) FILTER(WHERE c.batch_id=d.batch_id) AS rejected
   FROM (SELECT DISTINCT ON(batch_id) id,batch_id,lines,reported_on FROM private.ohip_advice
     WHERE physician_id=$1 AND claim_id=r.claim_id ORDER BY batch_id,id) d
   JOIN private.ohip_attempts x ON x.batch_id=d.batch_id AND x.claim_id=r.claim_id AND x.physician_id=$1
   JOIN public.ohip_claim_batches b ON b.id=d.batch_id AND b.physician_id=$1
   CROSS JOIN LATERAL jsonb_array_elements(d.lines) WITH ORDINALITY lines(line,pos)
   WHERE line->>'status'='rejected'
 ) h ON true
 WHERE n.physician_id=$1 AND n.signed_at IS NOT NULL AND (c.id IS NULL OR r.claim_id IS NOT NULL)
 AND NOT EXISTS (SELECT FROM private.visit_accounts v WHERE v.physician_id=$1 AND v.note_id=n.id)
 AND NOT EXISTS (SELECT FROM public.ohip_claims o WHERE o.physician_id=$1 AND o.note_id=n.id AND o.id<>c.id)
 )
 SELECT * FROM cases WHERE day<=$3::date AND (jsonb_array_length(history)>0 OR local IS NULL OR local IN ('draft','ready','batched'))
 `,
    [s.actor.userId, s.clinic, s.today],
  );
  const cases = rows.map((row) => {
    const correction = row.history.length > 0;
    const stage: typeof q.view =
      row.local === 'paid'
        ? 'resolved'
        : row.local === 'submitted'
          ? 'waiting'
          : correction
            ? 'open'
            : 'filing';
    const rules = scheduleFor(s.book, row.day);
    const due =
      stage === 'resolved' || stage === 'waiting'
        ? null
        : correction
          ? row.correctionDue
          : rules?.initial
            ? deadline(row.day, rules.initial)
            : null;
    return { ...row, stage, due, amount: row.local === 'rejected' ? row.rejected : row.amount };
  });
  const counts = { open: 0, waiting: 0, resolved: 0, filing: 0 };
  const dates = new Map<string, { date: string; count: number; amount: number }>();
  let missing = 0;
  for (const item of cases) {
    counts[item.stage]++;
    if (item.stage !== q.view) continue;
    if (!item.due) {
      missing++;
      continue;
    }
    const group = dates.get(item.due) ?? { date: item.due, count: 0, amount: 0 };
    group.count++;
    group.amount += item.amount;
    dates.set(item.due, group);
  }
  const selected = cases
    .filter((row) => row.stage === q.view && (!q.date || row.due === q.date) && (!q.missing || !row.due))
    .sort(
      (a, b) =>
        (a.due ?? 'z').localeCompare(b.due ?? 'z') || b.amount - a.amount || a.noteId.localeCompare(b.noteId),
    );
  await audit(s, 'corrections', s.clinic);
  return {
    counts,
    today: s.today,
    calendar: [...dates.values()].sort((a, b) => a.date.localeCompare(b.date)),
    missing,
    total: selected.length,
    items: selected.slice(q.offset, q.offset + 25),
  };
}

export async function auditPackage(s: Scope, raw: unknown) {
  const body = parse(
    z
      .object({ practiceId: id, noteId: id, stamp: z.string().length(64), confirmed: z.literal(true) })
      .strict(),
    raw,
  );
  if (body.practiceId !== s.clinic) conflict();
  const v = await getVisit(s, body.noteId);
  if (v.src.restricted) throw new WorkflowError(403, 'Resolve chart consent restrictions before export.');
  if (v.stamp !== body.stamp || !v.row) conflict();
  const events = await s.tx.query(
    `SELECT stage,next_day AS "nextDay",created_at AS recorded
   FROM private.ohip_followups WHERE physician_id=$1 AND practice_id=$2 AND claim_id=$3 ORDER BY id`,
    [s.actor.userId, s.clinic, v.row.id],
  );
  await audit(s, 'export', v.row.id, v.src.p.id);
  return {
    format: 'gptdoc-ontario-review-v1',
    day: s.today,
    serviceDay: v.src.day,
    changedSinceReview: v.source !== v.row.source_hash,
    claim: v.row.id,
    status: v.row.status,
    items: v.row.items,
    signed: v.src.record.signed_at,
    documentation: v.src.record.notes,
    addenda: v.src.record.additions,
    review: v.row.review,
    history: v.history,
    followUps: events.rows,
    billed: v.row.total_cents,
    paid: v.row.paid_cents,
  };
}
