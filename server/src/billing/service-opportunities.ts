import { z } from 'zod';
import { digest, id, parse } from '../clinical/connected/shared.js';
import { evidenceIndex } from './ohip-evidence.js';
import { feesElsewhere } from './ohip-suggestions.js';
import { scheduleFor, type FeeWindow } from './ohip-schedule.js';
import { conflict, getVisit, type Scope } from './ohip-visit.js';

type Previous = { code: string; revision: number; hash: string; decision: string };
type Target = {
  note: string;
  day: string;
  patient: string;
  selected: string[];
  revision: string | null;
  status: string | null;
};
type Note = Target & { id: string; content: string; prior: Previous[] };
type Signal = {
  hash: string;
  snapshot: string;
  source: string;
  matches: Array<
    ReturnType<ReturnType<typeof evidenceIndex>>[number] & { revision: number; decision: string | null }
  >;
};

// Apply the same access, chart, eligibility, destination and filing checks for
// a board suggestion and a comparison against a proposed fee book.
export async function eligibleNotes(s: Scope, ids: string[]) {
  const { tx, actor, clinic } = s;
  return tx.query<Note>(
    `SELECT n.id,n.id AS note,n.patient_id AS patient,
   (coalesce(a.scheduled_at,n.created_at) AT TIME ZONE 'America/Toronto')::date AS day,
   o.revision,l.status,
   ARRAY(SELECT line->>'feeCode' FROM jsonb_array_elements(CASE WHEN jsonb_typeof(l.items)='array' THEN l.items ELSE '[]'::jsonb END) line) AS selected,
   concat_ws(E'\n',n.notes,(SELECT string_agg(a.body,E'\n' ORDER BY a.created_at,a.id)
   FROM public.note_addenda a WHERE a.physician_id=$1 AND a.note_id=n.id)) AS content,
   coalesce((SELECT jsonb_agg(d ORDER BY d.code) FROM (
     SELECT DISTINCT ON (r.code) r.code,r.revision,r.evidence_hash AS hash,r.decision
     FROM private.ohip_service_decisions r WHERE r.physician_id=$1 AND r.practice_id=$3 AND r.patient_id=n.patient_id
       AND r.note_id=n.id ORDER BY r.code,r.revision DESC
   ) d),'[]') AS prior
   FROM public.patient_notes n JOIN public.patients p ON p.id=n.patient_id AND p.physician_id=n.physician_id
   LEFT JOIN public.appointments a ON a.id=n.appointment_id AND a.patient_id=n.patient_id AND a.physician_id=n.physician_id
   LEFT JOIN LATERAL (SELECT id,status,items,count(*) OVER() AS nclaims FROM public.ohip_claims c
     WHERE c.physician_id=$1 AND c.note_id=n.id LIMIT 1) l ON true
   LEFT JOIN private.ohip_reviews o ON o.claim_id=l.id AND o.note_id=n.id AND o.physician_id=$1
     AND o.practice_id=$3 AND o.service_day=(coalesce(a.scheduled_at,n.created_at) AT TIME ZONE 'America/Toronto')::date
   WHERE n.physician_id=$1 AND n.id=ANY($2::uuid[]) AND n.signed_at<=now() AND p.archived_at IS NULL
    AND (l.id IS NULL OR (l.nclaims=1 AND o.revision IS NOT NULL AND NOT EXISTS(
       SELECT FROM private.ohip_advice d WHERE d.claim_id=l.id AND d.physician_id=$1)))
    AND NOT EXISTS (SELECT FROM public.consent_directives d WHERE d.patient_id=n.patient_id AND d.physician_id=$1
      AND effective_on<=public.clinic_today() AND (withdrawn_on IS NULL OR withdrawn_on>public.clinic_today()))
    AND NOT EXISTS (SELECT FROM private.visit_accounts a WHERE a.physician_id=$1 AND a.note_id=n.id)
    AND NOT EXISTS (SELECT FROM public.ohip_claims c WHERE c.physician_id=$1 AND c.note_id=n.id AND
      (c.patient_id IS DISTINCT FROM n.patient_id OR c.batch_id IS NOT NULL OR c.status NOT IN ('draft','ready')
      OR EXISTS(SELECT FROM public.ohip_remittance_lines l WHERE l.claim_id=c.id AND l.physician_id=$1 AND l.match_status='matched')
      OR EXISTS(SELECT FROM private.ohip_attempts a JOIN public.ohip_claim_batches b ON b.id=a.batch_id
        WHERE a.claim_id=c.id AND a.physician_id=$1 AND b.submitted_at IS NOT NULL)))
    AND coalesce((SELECT result FROM (
      SELECT id,result,created_at AS at FROM private.ohip_eligibility
        WHERE physician_id=$1 AND note_id=n.id AND practice_id=$3
      UNION ALL
      SELECT id,stage,updated_at FROM private.visit_accounts WHERE physician_id=$1 AND practice_id=$3
        AND patient_id=p.id AND appointment_id=n.appointment_id AND kind='eligibility' AND stage IN ('eligible','ineligible')
    ) checks ORDER BY at DESC,id LIMIT 1),'eligible')='eligible'`,
    [actor.userId, ids, clinic],
  );
}

// Only explicit phrases from the dated clinic book participate. Scan in
// batches, including signed visits before anyone has opened a draft.
async function scan(s: Scope, visits: Target[]) {
  const { tx, actor, book, today } = s;
  const signals = new Map<string, Signal>();
  const indexes = new Map<FeeWindow, ReturnType<typeof evidenceIndex>>();
  for (const period of new Set(visits.map((v) => scheduleFor(book, v.day)))) {
    if (period?.codes.some((f) => f.review)) indexes.set(period, evidenceIndex(period, true));
  }
  const targets = visits.filter((v) => {
    const period = scheduleFor(book, v.day);
    return v.day <= today && period && indexes.has(period);
  });
  if (!targets.length) return signals;
  const byNote = new Map(targets.map((t) => [t.note, t]));
  const notes = await eligibleNotes(
    s,
    targets.map((t) => t.note),
  );
  const elsewhere = await feesElsewhere(
    tx,
    actor.userId,
    notes.rows.map((row) => byNote.get(row.id)!),
  );
  for (const row of notes.rows) {
    const visit = byNote.get(row.id)!;
    const period = scheduleFor(book, visit.day)!;
    const used = [...new Set(elsewhere.get(row.id))].sort();
    const found = indexes.get(period)!(row.content, visit.selected, used);
    if (!found.length) continue;
    const hash = decisionStamp(s, visit, row.content, used);
    const matches = found.map((m) => {
      const prior = row.prior.find((r) => r.code === m.code);
      const decision = prior?.hash === hash && prior.decision !== 'restore' ? prior.decision : null;
      return { ...m, revision: prior?.revision ?? 0, decision };
    });
    signals.set(row.id, { source: period.source, hash, matches, snapshot: digest([hash, matches]) });
  }
  return signals;
}

export function decisionStamp(s: Scope, visit: Target, content: string, used: string[]) {
  const { note, patient, day, selected, revision, status } = visit;
  return digest([
    s.clinic,
    s.book.version,
    { note, patient, day, selected, revision, status },
    content,
    used,
  ]);
}

export async function boardOpportunities(s: Scope, visits: Target[]) {
  const signals = await scan(s, visits);
  // The board never carries clinical quotations. Reviewers must open the
  // matching visit against the current chart to see supporting evidence.
  return new Map(
    [...signals].map(([note, signal]) => [
      note,
      {
        missingServices: signal.matches
          .filter((m) => !m.decision)
          .map(({ code, unitCents }) => ({ code, unitCents })),
        serviceReview: {
          snapshot: signal.snapshot,
          reviewed: signal.matches.filter((m) => m.decision).length,
        },
      },
    ]),
  );
}

const selection = z.object({ practiceId: id, noteId: id, snapshot: z.string().length(64) }).strict();
const review = selection.extend({
  code: z.string().regex(/^[A-Z]\d{3}[A-Z]$/),
  decision: z.enum(['included', 'unsupported', 'inapplicable', 'restore']),
  confirmed: z.literal(true),
});
export async function serviceReview(s: Scope, action: string, raw: unknown) {
  const change = action === 'review-service' ? parse(review, raw) : null;
  const b = change ?? parse(selection, raw);
  if (b.practiceId !== s.clinic) conflict();
  const { src, row, check } = await getVisit(s, b.noteId);
  if (src.restricted || (check && check.result !== 'eligible')) conflict();
  const signal = (
    await scan(s, [
      {
        note: b.noteId,
        patient: src.p.id,
        day: src.day,
        selected: row?.items.map((i) => i.feeCode) ?? [],
        revision: row?.revision ?? null,
        status: row?.status ?? null,
      },
    ])
  ).get(b.noteId);
  if (!signal || signal.snapshot !== b.snapshot) conflict();
  const args = [s.actor.userId, src.p.id, s.clinic, b.noteId];
  if (change) {
    const m = signal.matches.find((m) => m.code === change.code);
    if (!m || Boolean(m.decision) !== (change.decision === 'restore')) conflict();
    const saved = await s.tx.query(
      `INSERT INTO private.ohip_service_decisions
      (physician_id,patient_id,practice_id,note_id,code,revision,evidence_hash,decision)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,
      [...args, m.code, m.revision + 1, signal.hash, change.decision],
    );
    if (!saved.rowCount) conflict();
  }
  await s.tx.query(
    `INSERT INTO public.audit_logs(physician_id,actor_id,patient_id,record_id,table_name,action,new_values)
   VALUES($1,$1,$2,$3,'ohip_service_decisions',$4,$5::jsonb)`,
    [
      s.actor.userId,
      src.p.id,
      b.noteId,
      change ? 'update' : 'view',
      JSON.stringify({ decision: change?.decision }),
    ],
  );
  if (change) return { saved: true };
  return {
    source: signal.source,
    day: src.day,
    patient: src.p.first_name + ' ' + src.p.last_name,
    matches: signal.matches,
  };
}
