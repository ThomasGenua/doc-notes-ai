import { practiceBilling } from '../../billing/visit-review.js';
import { z } from 'zod';
import { chart, digest, id, parse, WorkflowError, type Tx } from './shared.js';
import type { Actor } from '../../db.js';

const scope = z.object({ patientId: id }).strict();
const correction = scope.extend({
  addendum: id,
  artifact: id,
  category: z.enum(['letter', 'packet', 'handoff', 'instructions', 'claim', 'partner', 'referral']),
  outcome: z.enum(['addressed', 'unaffected']),
  confirmed: z.literal(true),
});
const stale = () => new WorkflowError(409, 'Refresh the chart and check the source records.');

// Only explicit source links count. A shared patient or a similar date cannot
// establish that an instruction or referral came from this visit.
export const impacts = `WITH amended AS (
 SELECT n.id AS note,n.patient_id,n.physician_id,a.created_at AS amended,a.id AS addendum
 FROM public.patient_notes n JOIN public.note_addenda a ON a.note_id=n.id AND a.physician_id=n.physician_id
 WHERE n.physician_id=$1 AND ($2::uuid IS NULL OR n.patient_id=$2) AND n.signed_at IS NOT NULL
), affected AS (
 SELECT m.patient_id,m.note,m.addendum,m.amended,d.category,d.artifact,d.created
 FROM amended m CROSS JOIN LATERAL (
  SELECT 'letter' AS category,l.id AS artifact,l.created_at AS created FROM public.chart_letters l
   WHERE l.source_note_id=m.note AND l.physician_id=$1 AND l.patient_id=m.patient_id
  UNION ALL SELECT 'instructions',i.id,i.created_at FROM public.patient_instructions i
   WHERE i.note_id=m.note AND i.physician_id=$1 AND i.patient_id=m.patient_id
  UNION ALL SELECT 'referral',r.id,r.sent_at FROM public.referrals r
   JOIN public.chart_letters l ON l.id=r.chart_letter_id AND l.physician_id=r.physician_id AND l.patient_id=r.patient_id
   WHERE l.source_note_id=m.note AND r.physician_id=$1 AND r.patient_id=m.patient_id
  UNION ALL SELECT 'packet',v.id,v.created_at FROM public.visit_packets v
   WHERE v.note_id=m.note AND v.physician_id=$1 AND v.patient_id=m.patient_id AND v.status IN ('ready','expired')
  UNION ALL SELECT 'handoff',h.id,h.attempted_at FROM public.emr_handoffs h
   WHERE h.note_id=m.note AND h.physician_id=$1 AND h.patient_id=m.patient_id
  UNION ALL SELECT 'claim',c.id,c.created_at FROM public.ohip_claims c
   JOIN private.ohip_reviews r ON r.claim_id=c.id AND r.physician_id=c.physician_id AND r.practice_id=$3
   WHERE c.note_id=m.note AND c.physician_id=$1 AND c.patient_id=m.patient_id
  UNION ALL SELECT 'partner',p.id,p.created_at FROM private.visit_accounts p
   WHERE p.note_id=m.note AND p.physician_id=$1 AND p.patient_id=m.patient_id AND p.kind='claim' AND p.practice_id=$3
 ) d WHERE d.created<m.amended
)`;

export async function chartImpact(tx: Tx, actor: Actor, action: string, raw: unknown) {
  const change = action === 'resolve-impact' ? parse(correction, raw) : null;
  const { patientId } = change ?? parse(scope, raw);
  await chart(tx, actor, patientId);
  const args = [actor.userId, patientId];
  const clinic = (await practiceBilling(tx, actor))?.clinic.id ?? null;
  if (change) {
    const updated = await tx.query(
      impacts +
        `
    INSERT INTO private.clinical_correction_reviews(physician_id,patient_id,addendum_id,category,artifact_id,outcome)
    SELECT $1,$2,addendum,category,artifact,$7 FROM affected WHERE addendum=$4 AND category=$5 AND artifact=$6
    ON CONFLICT DO NOTHING`,
      [...args, clinic, change.addendum, change.category, change.artifact, change.outcome],
    );
    if (!updated.rowCount) throw stale();
  }
  const corrections = (
    await tx.query(
      impacts +
        `
  SELECT a.*,r.outcome FROM affected a LEFT JOIN private.clinical_correction_reviews r
   ON r.physician_id=$1 AND r.patient_id=$2 AND r.addendum_id=a.addendum AND r.artifact_id=a.artifact AND r.category=a.category
  ORDER BY r.outcome IS NULL DESC,a.amended DESC,a.category,a.artifact LIMIT 101`,
      [...args, clinic],
    )
  ).rows;
  const medication = (
    await tx.query(
      `SELECT medication_name AS name,dosage,frequency,status,created_at AS at FROM public.prescriptions
   WHERE physician_id=$1 AND patient_id=$2 ORDER BY created_at DESC,id LIMIT 101`,
      args,
    )
  ).rows;
  const symptoms = (
    await tx.query(
      `SELECT screening_type AS name,total_score AS score,completed_at AS at FROM public.behavioral_screenings
   WHERE physician_id=$1 AND patient_id=$2 AND completed_at IS NOT NULL AND total_score IS NOT NULL
   ORDER BY completed_at DESC,id LIMIT 101`,
      args,
    )
  ).rows;
  return {
    corrections: corrections.slice(0, 100),
    medication: medication.slice(0, 100),
    symptoms: symptoms.slice(0, 100),
    partial: [corrections, medication, symptoms].some((list) => list.length > 100),
  };
}

const packet = scope.extend({
  purpose: z.enum(['insurance', 'disability']),
  notes: z
    .array(id)
    .min(1)
    .max(8)
    .refine((ids) => new Set(ids).size === ids.length),
});
const exportPacket = packet.extend({
  confirmed: z.literal(true),
  stamp: z.string().regex(/^[a-f0-9]{64}$/),
  passages: z
    .array(
      z
        .object({
          note: id,
          quote: z.string().trim().min(5).max(1800),
          topic: z.enum(['onset', 'limitations', 'treatment', 'followup']),
        })
        .strict(),
    )
    .min(1)
    .max(24),
});
export async function evidencePacket(tx: Tx, actor: Actor, action: string, raw: unknown) {
  const download = action === 'packet-export' ? parse(exportPacket, raw) : null;
  const b = download ?? parse(packet, raw);
  await chart(tx, actor, b.patientId);
  if (
    (
      await tx.query(
        `SELECT 1 FROM public.consent_directives WHERE patient_id=$1 AND physician_id=$2
    AND effective_on<=public.clinic_today() AND (withdrawn_on IS NULL OR withdrawn_on>public.clinic_today()) LIMIT 1`,
        [b.patientId, actor.userId],
      )
    ).rowCount
  )
    throw new WorkflowError(409, 'Review the current consent directive before preparing paperwork.');
  const notes = (
    await tx.query<{ id: string; at: Date; body: string; additions: { at: Date; body: string }[] }>(
      `SELECT n.id,n.signed_at AS at,n.notes AS body,
  coalesce((SELECT jsonb_agg(jsonb_build_object('at',a.created_at,'body',a.body) ORDER BY a.created_at,a.id)
    FROM public.note_addenda a WHERE a.note_id=n.id AND a.physician_id=$1),'[]') AS additions
 FROM public.patient_notes n WHERE n.physician_id=$1 AND n.patient_id=$2 AND n.signed_at IS NOT NULL AND n.id=ANY($3::uuid[])
 ORDER BY n.signed_at,n.id FOR SHARE OF n`,
      [actor.userId, b.patientId, b.notes],
    )
  ).rows;
  if (notes.length !== b.notes.length || notes.some((n) => !n.body)) throw stale();
  if (JSON.stringify(notes).length > 160000) throw new WorkflowError(413, 'Choose fewer source notes.');
  const stamp = digest(
    JSON.stringify({ owner: actor.userId, patient: b.patientId, purpose: b.purpose, notes }),
  );
  if (!download) return { stamp, notes };
  if (stamp !== download.stamp) throw stale();
  const passages = download.passages.map((p) => {
    const n = notes.find((v) => v.id === p.note);
    if (!n) throw stale();
    const sources = [{ at: n.at, body: n.body }, ...n.additions];
    const matches = sources.filter((s) => s.body.includes(p.quote));
    const source = matches[0];
    if (!source || matches.length !== 1 || source.body.indexOf(p.quote) !== source.body.lastIndexOf(p.quote))
      throw new WorkflowError(422, 'Use one exact, unambiguous passage from each source.');
    return {
      topic: p.topic,
      excerpt: p.quote,
      signed: n.at,
      sourceDate: source.at,
      fromAddendum: source !== sources[0],
      addendaReviewed: n.additions.length,
    };
  });
  return { format: 'gptdoc-supporting-excerpts-v1', purpose: b.purpose, reviewRequired: true, passages };
}
