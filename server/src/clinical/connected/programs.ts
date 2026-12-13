import { z } from 'zod';
import type { Actor, Executor } from '../../db.js';
import { regionalPractice } from '../../account/workspace-region.js';
import { digest, id, parse, WorkflowError } from './shared.js';
import { practiceTransaction } from './practice-work.js';

const base = z.object({
  name: z.string().trim().min(3).max(90),
  reference: z.string().trim().min(3).max(120),
  draft: z.string().trim().min(5).max(1800),
  dueDays: z.int().nonnegative().max(365),
});
const settings = z
  .discriminatedUnion('kind', [
    base
      .extend({
        kind: z.enum(['lab', 'vaccine']),
        match: z.string().trim().min(2).max(120),
        minAge: z.int().min(0).max(125),
        maxAge: z.int().min(0).max(125),
        interval: z.int().positive().max(36500),
        includeMissing: z.boolean(),
      })
      .strict(),
    base.extend({ kind: z.literal('insurance'), match: z.string().trim().min(2).max(120) }).strict(),
    base.extend({ kind: z.enum(['fax', 'referral', 'letter']) }).strict(),
  ])
  .refine((s) => !('minAge' in s) || s.minAge <= s.maxAge);
type Settings = z.infer<typeof settings>;
const subject = z.object({ programId: id }).strict();
const page = subject.extend({ after: z.object({ patient: id, source: id }).strict().optional() });
const queue = page.extend({
  confirmed: z.literal(true),
  stamps: z
    .array(z.string().length(64))
    .min(1)
    .max(30)
    .refine((a) => new Set(a).size === a.length),
});
type Row = {
  patient: string;
  source: string;
  name: string;
  dob: string | null;
  label: string;
  last: string | null;
  due: string;
  updated: string;
  sourceKey: string;
};

// Source names are a closed vocabulary. Free-text clinic criteria are always
// parameters. Never infer eligibility from an unreviewed fax or an age alone.
const sources = {
  lab: `SELECT l.id,l.patient_id,l.test_name AS label,l.test_date AS day,l.created_at AS changed
 FROM public.lab_results l WHERE l.physician_id=$1 AND lower(btrim(l.test_name))=lower($2) AND l.test_date IS NOT NULL`,
  vaccine: `SELECT i.id,i.patient_id,i.vaccine_name,i.administered_date,i.updated_at
 FROM public.immunizations i WHERE i.physician_id=$1 AND lower(btrim(i.vaccine_name))=lower($2) AND i.administered_date IS NOT NULL`,
  fax: `SELECT d.id,d.patient_id,d.file_name,d.uploaded_at::date,f.created_at FROM public.document_intake_filings f
 JOIN public.document_intakes i ON i.id=f.intake_id AND i.physician_id=f.physician_id AND i.source='efax'
 JOIN public.patient_documents d ON d.id=f.document_id AND d.physician_id=f.physician_id AND d.patient_id=f.patient_id
 WHERE f.physician_id=$1 AND d.withdrawn_at IS NULL`,
  insurance: `SELECT id,patient_id,template_name,created_at::date,updated_at FROM public.form_drafts
 WHERE physician_id=$1 AND status='draft' AND lower(btrim(template_name))=lower($2)`,
  referral: `SELECT w.id,w.patient_id,w.title,w.created_at::date,w.updated_at FROM public.practice_work_items w
 WHERE w.physician_id=$1 AND w.kind='referral' AND w.state='reviewed' AND NOT EXISTS
 (SELECT FROM public.referral_packages r WHERE r.physician_id=w.physician_id AND r.work_id=w.id)`,
  letter: `SELECT id,patient_id,title,created_at::date,updated_at FROM public.chart_letter_drafts
 WHERE physician_id=$1 AND state='active' AND saved_letter_id IS NULL`,
};
async function candidates(
  tx: Executor,
  actor: Actor,
  program: string,
  s: Settings,
  after: z.infer<typeof page>['after'],
) {
  const recall = 'interval' in s;
  const match = 'match' in s ? s.match : '';
  const rows = (
    await tx.query<Row>(
      `WITH events(id,patient_id,label,day,changed) AS (${sources[s.kind]}), eligible AS (
 SELECT p.id AS patient,coalesce(x.id,p.id) AS source,concat_ws(' ',p.first_name,p.last_name) AS name,p.date_of_birth AS dob,
   coalesce(x.label,$2::text) AS label,x.day AS last,public.clinic_today()+$3::int AS due,
   concat(p.updated_at,x.changed) AS updated,concat($4::text,':',lower($2::text),':',coalesce(x.id,p.id)) AS "sourceKey"
 FROM public.patients p ${recall ? 'LEFT JOIN LATERAL (SELECT * FROM events e WHERE e.patient_id=p.id ORDER BY e.day DESC,e.id LIMIT 1) x ON true' : 'JOIN events x ON x.patient_id=p.id'}
 WHERE p.physician_id=$1 AND p.archived_at IS NULL AND
  (NOT $5::boolean OR (p.marketing_opt_out IS NOT TRUE AND p.date_of_birth IS NOT NULL AND p.date_of_birth<=public.clinic_today()
    AND extract(year FROM age(public.clinic_today(),p.date_of_birth)) BETWEEN $6::int AND $7::int
    AND ((x.id IS NULL AND $8::boolean) OR x.day<=public.clinic_today()-$9::int)
    AND NOT EXISTS(SELECT FROM public.practice_work_items w WHERE w.physician_id=$1 AND w.patient_id=p.id AND w.kind='recall' AND w.state NOT IN ('cancelled','closed'))))
  AND NOT EXISTS(SELECT FROM public.consent_directives d WHERE d.patient_id=p.id AND d.physician_id=$1 AND d.effective_on<=public.clinic_today()
    AND (d.withdrawn_on IS NULL OR d.withdrawn_on>public.clinic_today()))
 ) SELECT * FROM eligible e WHERE ($10::uuid IS NULL OR (patient,source)>($10,$11::uuid))
  AND NOT EXISTS(SELECT FROM private.clinical_actions a WHERE a.physician_id=$1 AND a.patient_id=e.patient AND a.kind='clinic-program' AND a.source_id=e."sourceKey")
 ORDER BY patient,source LIMIT 31`,
      [
        actor.userId,
        match,
        s.dueDays,
        s.kind,
        recall,
        recall ? s.minAge : null,
        recall ? s.maxAge : null,
        recall && s.includeMissing,
        recall ? s.interval : null,
        after?.patient ?? null,
        after?.source ?? null,
      ],
    )
  ).rows;
  return rows.map((r) => ({ ...r, stamp: digest({ program, s, r }) }));
}

export async function programAction(actor: Actor, action: string, raw: unknown) {
  return practiceTransaction(actor, async (tx) => {
    const clinic = await regionalPractice(tx, actor);
    if (!clinic || !['provider', 'owner', 'admin'].includes(clinic.role))
      throw new WorkflowError(403, 'Join a clinical practice to use its protocols.');
    const manager = clinic.role !== 'provider';
    if (action === 'approve' || action === 'retire') {
      if (!manager) throw new WorkflowError(403, 'A clinic administrator must approve protocol changes.');
      const b =
        action === 'approve'
          ? parse(z.object({ practiceId: id, settings, confirmed: z.literal(true) }).strict(), raw)
          : parse(subject.extend({ practiceId: id, confirmed: z.literal(true) }), raw);
      if (b.practiceId !== clinic.id) throw new WorkflowError(409, 'The selected clinic changed.');
      const result =
        'settings' in b
          ? await tx.query(
              'INSERT INTO private.clinic_programs(practice_id,approved_by,settings) VALUES($1,$2,$3::jsonb) ON CONFLICT DO NOTHING RETURNING id',
              [clinic.id, actor.userId, JSON.stringify(b.settings)],
            )
          : await tx.query(
              'UPDATE private.clinic_programs SET retired_at=now() WHERE practice_id=$1 AND id=$2 AND retired_at IS NULL RETURNING id',
              [clinic.id, b.programId],
            );
      if (!result.rowCount) throw new WorkflowError(409, 'Check the current clinic protocol and its name.');
      await audit(tx, actor, result.rows[0]!.id, action);
    } else if (action === 'list') parse(z.object({}).strict(), raw);
    else if (action === 'preview' || action === 'queue') {
      const commit = action === 'queue' ? parse(queue, raw) : null;
      const b = commit ?? parse(page, raw);
      const program = (
        await tx.query(
          'SELECT settings FROM private.clinic_programs WHERE practice_id=$1 AND id=$2 AND retired_at IS NULL FOR SHARE',
          [clinic.id, b.programId],
        )
      ).rows[0];
      if (!program) throw new WorkflowError(409, 'Refresh the active clinic protocols.');
      const s = settings.parse(program.settings);
      if (commit)
        await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['clinic-programs:' + actor.userId]);
      const rows = await candidates(tx, actor, b.programId, s, b.after);
      const items = rows.slice(0, 30);
      await audit(tx, actor, b.programId, action);
      if (!commit)
        return {
          items,
          next: rows.length > 30 ? { patient: items[29]!.patient, source: items[29]!.source } : null,
        };
      const chosen = items.filter((r) => commit.stamps.includes(r.stamp));
      if (chosen.length !== commit.stamps.length)
        throw new WorkflowError(
          409,
          'A source, identity, due date or eligibility changed. Preview this group again.',
        );
      for (const r of chosen) {
        const draft = [s.draft, r.label, r.last, 'Protocol ' + s.reference].filter(Boolean).join('\n');
        const task = (
          await tx.query(
            `INSERT INTO public.tasks(physician_id,patient_id,patient_name,title,description,status,priority,due_date)
       VALUES($1,$2,$3,$4,$5,'pending','medium',$6) RETURNING id`,
            [
              actor.userId,
              r.patient,
              r.name,
              ('interval' in s ? 'Review recall · ' : 'Review · ') + s.name,
              draft,
              r.due,
            ],
          )
        ).rows[0]!;
        await tx.query(
          `INSERT INTO private.clinical_actions(physician_id,patient_id,kind,source_id,source_hash,task_id)
        VALUES($1,$2,'clinic-program',$3,$4,$5)`,
          [actor.userId, r.patient, r.sourceKey, r.stamp, task.id],
        );
        await audit(tx, actor, task.id, 'review-draft', r.patient);
      }
      return { created: chosen.length, transmitted: false };
    } else throw new WorkflowError(400, 'Unknown clinic protocol operation.');
    const programs = (
      await tx.query(
        'SELECT id,settings,approved_at FROM private.clinic_programs WHERE practice_id=$1 AND retired_at IS NULL ORDER BY approved_at DESC,id',
        [clinic.id],
      )
    ).rows;
    return { clinic: clinic.name, practiceId: clinic.id, manager, programs };
  });
}
async function audit(tx: Executor, actor: Actor, record: string, action: string, patient?: string) {
  await tx.query(
    `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id,new_values)
 VALUES($1,$1,$2,'clinic_programs',$3,$4,$5::jsonb)`,
    [
      actor.userId,
      action === 'preview' ? 'view' : 'update',
      record,
      patient ?? null,
      JSON.stringify({ action }),
    ],
  );
}
