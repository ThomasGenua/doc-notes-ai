import { z } from 'zod';
import { withActor, type Actor } from '../../db.js';
import { reviewDirections } from '../../shared/medicationDirections.js';
import { id, parse, digest, WorkflowError, type Tx } from './shared.js';

type Sample = {
  id: string;
  signed: string;
  template: string | null;
  original: string;
  final: string;
  ms: number | null;
  sections: number | null;
  version: number | null;
  reviewedHash: string | null;
  omission: boolean | null;
  directions: boolean | null;
};
const signature = (row: Sample) => digest([row.id, row.original, row.final]);
export function summarizeDocumentation(rows: Sample[]) {
  const groups = new Map<string, Sample[]>();
  for (const row of rows) {
    const key = row.template?.trim() || '';
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }
  return [...groups].map(([template, notes]) => {
    const times = notes.flatMap((n) => (n.ms == null ? [] : [n.ms])).sort((a, b) => a - b);
    const middle = Math.floor(times.length / 2);
    const median = times.length ? Math.round((times[middle]! + times[times.length - middle - 1]!) / 2) : null;
    const fields: Record<string, number> = {};
    const sections = [1, 2, 4, 8, 16].map(
      (bit) => notes.filter((n) => n.sections != null && (n.sections & bit) !== 0).length,
    );
    const samples = notes.map((n) => {
      const reviewed = n.reviewedHash === signature(n);
      const flags = new Set(
        reviewDirections({ draft: n.original, baseline: n.final }).flatMap((r) => r.changes),
      );
      for (const field of flags) fields[field] = (fields[field] ?? 0) + 1;
      return {
        id: n.id,
        signed: n.signed,
        reviewed,
        omission: reviewed && n.omission === true,
        directions: reviewed && n.directions === true,
        flagged: flags.size > 0,
      };
    });
    return {
      template,
      samples,
      median,
      timed: times.length,
      sections,
      fields,
      sectionSamples: notes.filter((n) => n.sections != null).length,
      edited: notes.filter((n) => n.original !== n.final).length,
      reviewed: samples.filter((s) => s.reviewed).length,
      omissions: samples.filter((s) => s.omission).length,
      directions: samples.filter((s) => s.directions).length,
      flagged: samples.filter((s) => s.flagged).length,
    };
  });
}

const source = `SELECT n.id,n.patient_id AS "patientId",n.signed_at::text AS signed,n.template_name AS template,n.ai_draft AS original,
 n.notes AS final,m.duration_ms AS ms,m.edited_sections AS sections,r.version,r.reviewed_hash AS "reviewedHash",r.omission,r.directions
 FROM public.patient_notes n JOIN public.patients p ON p.id=n.patient_id AND p.physician_id=n.physician_id
 LEFT JOIN private.documentation_ratings r ON r.note_id=n.id AND r.physician_id=n.physician_id
 LEFT JOIN LATERAL (SELECT duration_ms,edited_sections FROM public.pilot_metric_events e
   WHERE e.physician_id=n.physician_id AND e.note_id=n.id AND e.event='note_approved' ORDER BY e.created_at,e.id LIMIT 1)m ON true
 WHERE n.physician_id=$1 AND p.archived_at IS NULL AND n.signed_at IS NOT NULL AND n.signed_at<=now()
 AND nullif(btrim(n.ai_draft),'') IS NOT NULL AND nullif(btrim(n.notes),'') IS NOT NULL`;
async function audit(tx: Tx, actor: Actor, action: string, row?: { id: string; patientId: string }) {
  await tx.query(
    `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id,new_values)
 VALUES($1,$1,$2,'patient_notes',$3,$4,$5::jsonb)`,
    [
      actor.userId,
      action === 'rate' ? 'update' : 'view',
      row?.id ?? null,
      row?.patientId ?? null,
      JSON.stringify({ workflow: 'documentation-' + action }),
    ],
  );
}
export async function documentationQuality(actor: Actor, action: string, raw: unknown) {
  return withActor(actor, async (tx) => {
    await tx.query("SELECT set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({ sub: actor.userId, role: 'authenticated' }),
    ]);
    if (action === 'list') {
      const b = parse(
        z.object({ days: z.union([z.literal(7), z.literal(30), z.literal(90)]) }).strict(),
        raw,
      );
      const rows = (
        await tx.query<Sample>(
          source +
            ` AND n.signed_at>=public.clinic_today()-($2::int-1) ORDER BY n.signed_at DESC,n.id LIMIT 251`,
          [actor.userId, b.days],
        )
      ).rows;
      await audit(tx, actor, action);
      return { groups: summarizeDocumentation(rows.slice(0, 250)), limited: rows.length > 250 };
    }
    const open = z.object({ noteId: id }).strict();
    const review =
      action === 'rate'
        ? parse(
            open.extend({
              stamp: z.string().length(64),
              version: z.int().nonnegative(),
              omission: z.boolean(),
              directions: z.boolean(),
              confirmed: z.literal(true),
            }),
            raw,
          )
        : null;
    if (action !== 'read' && !review) throw new WorkflowError(400, 'Unknown quality action.');
    const { noteId } = review ?? parse(open, raw);
    if (review) await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['documentation:' + noteId]);
    const row = (
      await tx.query<Sample & { patientId: string }>(source + ' AND n.id=$2 FOR SHARE OF n,p', [
        actor.userId,
        noteId,
      ])
    ).rows[0];
    if (!row) throw new WorkflowError(404, 'Signed draft unavailable.');
    const stamp = signature(row);
    await audit(tx, actor, action, row);
    if (!review)
      return {
        id: row.id,
        original: row.original,
        final: row.final,
        signed: row.signed,
        version: row.version ?? 0,
        stamp,
        omission: row.reviewedHash === stamp ? row.omission : null,
        directions: row.reviewedHash === stamp ? row.directions : null,
      };
    if (stamp !== review.stamp || review.version !== (row.version ?? 0))
      throw new WorkflowError(409, 'Review changed. Reload the signed note.');
    await tx.query(
      `INSERT INTO private.documentation_ratings(note_id,physician_id,reviewed_hash,omission,directions)
   VALUES($1,$2,$3,$4,$5) ON CONFLICT(note_id) DO UPDATE SET reviewed_hash=EXCLUDED.reviewed_hash,
   omission=EXCLUDED.omission,directions=EXCLUDED.directions,version=documentation_ratings.version+1,reviewed_at=now()`,
      [row.id, actor.userId, stamp, review.omission, review.directions],
    );
    return { saved: true };
  });
}
