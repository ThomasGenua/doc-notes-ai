import { z } from 'zod';
import { withActor, type Actor } from '../../db.js';
import { audit, chart, digest, id, parse, WorkflowError, writing } from './shared.js';
import { groundedModel, readSources, sourceHash, verifyEvidence } from './sources.js';

export const medicationChange = z.object({ action: z.enum(['add','change','stop']), before: z.string().min(1).max(500).nullable(),
  after: z.string().min(1).max(500).nullable(), quote: z.string().min(10).max(2500) }).strict()
  .refine(c => c.action === 'add' ? c.before === null && c.after !== null : c.action === 'stop' ? c.before !== null && c.after === null : c.before !== null && c.after !== null && c.before !== c.after);
export type MedicationChange = z.infer<typeof medicationChange>;
export function applyMedicationChanges(current: string[], changes: MedicationChange[]) {
  if (new Set(current).size !== current.length) throw new WorkflowError(409, 'The chart medication summary contains duplicate entries. Resolve those before comparing.');
  const used = new Set<string>(); let next = [...current];
  for (const change of changes) {
    if (change.before && (used.has(change.before) || !current.includes(change.before))) throw new WorkflowError(409, 'A medication change is duplicated or does not match the current chart summary.');
    if (change.before) used.add(change.before);
    if (change.action === 'add') next.push(change.after!);
    else next = next.flatMap(value => value === change.before ? change.action === 'stop' ? [] : [change.after!] : [value]);
  }
  if (new Set(next.map(s => s.trim().toLocaleLowerCase())).size !== next.length || next.length > 100) throw new WorkflowError(409, 'The proposed summary has duplicate or excessive entries.');
  return next;
}

export async function medicationAction(actor: Actor, action: string, raw: unknown) {
  const base = z.object({ patientId: id, documentId: id });
  if (action === 'prepare' || action === 'suggest') {
    const body = parse(base.strict(), raw); const selected = [{ id: body.documentId, kind: 'document' as const }];
    const initial = await withActor(actor, async tx => {
      const patient = await chart(tx, actor, body.patientId), sources = await readSources(tx, actor, body.patientId, selected);
      return { current: patient.current_medications ?? [], source: sources[0]!, sourceHash: sourceHash(sources), chartHash: digest(patient.current_medications ?? []) };
    });
    if (action === 'prepare') return initial;
    const result = await groundedModel(actor, body.patientId, selected, 'ai:medication-comparison',
      'Compare the reviewed document with the chart medication SUMMARY. Do not prescribe, infer absent medications were stopped, or invent doses. Only explicit documented additions, dose changes or stops may be proposed. Return {"changes":[{"action":"add|change|stop","before":exact chart entry or null,"after":exact contiguous medication description from the document or null,"quote":unique exact supporting passage}]}. Empty changes is valid. Do not propose duplicate changes. Ambiguous medication identity means no proposal.', { current: initial.current });
    if (result.hash !== initial.sourceHash) throw new WorkflowError(409, 'The source changed. Prepare this comparison again.');
    const changes = parse(z.object({ changes: z.array(medicationChange).max(30) }).strict(), result.output).changes;
    for (const change of changes) {
      verifyEvidence([{ sourceId: body.documentId, quote: change.quote }], result.sources);
      if (change.after && !change.quote.includes(change.after)) throw new WorkflowError(422, 'A proposed medication description was not copied from its source passage.');
    }
    applyMedicationChanges(initial.current, changes);
    return { ...initial, changes };
  }
  if (action !== 'apply') throw new WorkflowError(400, 'Unknown medication action.');
  const body = parse(base.extend({ id, chartHash: z.string().length(64), sourceHash: z.string().length(64),
    changes: z.array(medicationChange).min(1).max(30), confirmed: z.literal(true) }).strict(), raw);
  return withActor(actor, async tx => {
    await writing(tx);
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`medication-review:${actor.userId}:${body.patientId}`]);
    await chart(tx, actor, body.patientId);
    const hash = digest(body);
    const prior = (await tx.query<{ content_hash: string; resulting_list: string[] }>('SELECT content_hash,resulting_list FROM public.medication_comparison_reviews WHERE id=$1 AND patient_id=$2 AND physician_id=$3', [body.id, body.patientId, actor.userId])).rows[0];
    if (prior) { if (prior.content_hash !== hash) throw new WorkflowError(409, 'This review ID was already used for different changes.'); return { applied: true, medications: prior.resulting_list, replayed: true }; }
    const patient = (await tx.query<{ current_medications: string[] | null }>('SELECT current_medications FROM public.patients WHERE id=$1 AND physician_id=$2 FOR UPDATE', [body.patientId, actor.userId])).rows[0]!;
    const current = patient.current_medications ?? [];
    if (digest(current) !== body.chartHash) throw new WorkflowError(409, 'The chart medication summary changed. Compare again before applying.');
    const sources = await readSources(tx, actor, body.patientId, [{ id: body.documentId, kind: 'document' }]);
    if (sourceHash(sources) !== body.sourceHash) throw new WorkflowError(409, 'The reviewed document changed. Compare again before applying.');
    for (const change of body.changes) verifyEvidence([{ sourceId: body.documentId, quote: change.quote }], sources);
    const next = applyMedicationChanges(current, body.changes);
    await tx.query('UPDATE public.patients SET current_medications=$3 WHERE id=$1 AND physician_id=$2', [body.patientId, actor.userId, next]);
    await tx.query(`INSERT INTO public.medication_comparison_reviews(id,physician_id,patient_id,document_id,source_hash,changes,previous_list,resulting_list,content_hash)
      VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9)`, [body.id, actor.userId, body.patientId, body.documentId, body.sourceHash, JSON.stringify(body.changes), JSON.stringify(current), JSON.stringify(next), hash]);
    await audit(tx, actor, body.patientId, 'medication_summary_review_applied', body.id, { change_count: body.changes.length, document_id: body.documentId });
    return { applied: true, medications: next, replayed: false };
  });
}
