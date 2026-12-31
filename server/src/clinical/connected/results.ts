import { labFields } from './result-checks.js';
import { z } from 'zod';
import { withActor, type Actor } from '../../db.js';
import { audit, chart, digest, id, parse, WorkflowError, writing, type Tx } from './shared.js';
import { readSources, sourceHash } from './sources.js';
import {verifyMatchedResult} from './expected-source.js';
import {recordDaily,replayDaily} from './daily-shared.js';
import {reportCatalog} from './report-catalog.js';

export const resultStates = ['received','reviewed','communicated','follow_up','completed'] as const;
type State = typeof resultStates[number];
interface ResultRow { id: string; patient_id: string; source_kind: 'lab' | 'document'; source_id: string; source_hash: string;
  title: string; state: State; plan: string; communication: string; due_date: string | null; version: number; mutation_id: string; mutation_hash: string }
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v);
export function requireTransition(from: State, to: State, plan: string, communication: string, due: string | null) {
  const allowed: Record<State, State[]> = { received: ['reviewed'], reviewed: ['communicated'], communicated: ['follow_up','completed'], follow_up: ['follow_up','completed'], completed: [] };
  if (!allowed[from].includes(to)) throw new WorkflowError(409, 'Complete the preceding review and communication steps first.');
  if (to !== 'reviewed' && !communication.trim()) throw new WorkflowError(400, 'Record how and when the patient was informed, or why communication was not appropriate.');
  if ((to === 'follow_up' || to === 'completed') && !plan.trim()) throw new WorkflowError(400, 'Record the follow-up plan or the reason no further action is needed.');
  if (to === 'follow_up' && !due) throw new WorkflowError(400, 'A follow-up due date is required.');
}
export async function readResult(tx: Tx, actor: Actor, patientId: string, kind: 'lab' | 'document', sourceId: string) {
  await chart(tx, actor, patientId);
  if (kind === 'document') {
    if(!(await tx.query('SELECT id FROM public.patient_documents WHERE id=$1 AND patient_id=$2 AND physician_id=$3 AND withdrawn_at IS NULL FOR SHARE',[sourceId,patientId,actor.userId])).rowCount)throw new WorkflowError(404,'Active document not found.');
    const sources = await readSources(tx, actor, patientId, [{ id: sourceId, kind: 'document' }]);
    return { title: sources[0]!.label, hash: sourceHash(sources), content: sources[0]!.content };
  }
  const row = (await tx.query(`SELECT ${labFields.join(',')} FROM public.lab_results
    WHERE id=$1 AND patient_id=$2 AND physician_id=$3 FOR SHARE`, [sourceId, patientId, actor.userId])).rows[0];
  if (!row) throw new WorkflowError(404, 'Result not found.');
  return { title: String(row.test_name), hash: digest(row), content: JSON.stringify(row, null, 2) };
}
// The chart timeline and referral monitor omit charts with active restrictions.
// Recheck on every transition opened from those views, even with a previously
// loaded source. The original results register retains its own access rules.
async function checkReviewAccess(tx:Tx, actor:Actor, patientId:string) {
  const restricted=await tx.query(`SELECT FROM public.consent_directives
    WHERE patient_id=$1 AND physician_id=$2 AND effective_on<=public.clinic_today()
      AND (withdrawn_on IS NULL OR withdrawn_on>public.clinic_today()) LIMIT 1`,[patientId,actor.userId]);
  if (restricted.rowCount) throw new WorkflowError(403,'Review the consent directive.');
}

export async function resultAction(actor: Actor, action: string, raw: unknown) {
  if(action==='sources')return reportCatalog(actor,raw);
  if(action==='save-response'){
    const body=parse(z.object({id,patientId:id,version:z.number().int().nonnegative(),sourceHash:z.string().length(64),body:z.string().max(3000),mutationId:id}).strict(),raw);
    return withActor(actor,async tx=>{
      const request={action,...body},replay=await replayDaily(tx,actor,body.mutationId,request);if(replay)return replay;
      await chart(tx,actor,body.patientId);
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`results:${actor.userId}:${body.patientId}`]);
      const row=(await tx.query<ResultRow>('SELECT * FROM public.result_followthrough WHERE id=$1 AND patient_id=$2 AND physician_id=$3 FOR SHARE',[body.id,body.patientId,actor.userId])).rows[0];
      if(!row)throw new WorkflowError(404,'Tracked result not found.');
      const source=await readResult(tx,actor,body.patientId,row.source_kind,row.source_id);
      if(source.hash!==body.sourceHash||source.hash!==row.source_hash)throw new WorkflowError(409,'The source changed. Restart review before saving a response draft.');
      const prior=(await tx.query('SELECT version FROM public.result_response_drafts WHERE id=$1 AND physician_id=$2',[body.id,actor.userId])).rows[0];
      if((prior?.version??0)!==body.version)throw new WorkflowError(409,'The response draft changed. Reload before saving.');
      await writing(tx);
      await tx.query(`INSERT INTO public.result_response_drafts(id,physician_id,patient_id,source_hash,body) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(id) DO UPDATE SET source_hash=$4,body=$5,version=result_response_drafts.version+1,updated_at=now()`,[body.id,actor.userId,body.patientId,source.hash,body.body]);
      return recordDaily(tx,actor,body.patientId,'result_response',body.id,body.mutationId,request,{action,sourceHash:source.hash},{version:body.version+1});
    });
  }
  if (action === 'read') {
    const body = parse(z.object({ patientId: id, id, fromReview: z.literal(true).optional() }).strict(), raw);
    return withActor(actor, async tx => {
      await chart(tx, actor, body.patientId);
      if (body.fromReview) await checkReviewAccess(tx, actor, body.patientId);
      const row = (await tx.query<ResultRow>('SELECT * FROM public.result_followthrough WHERE id=$1 AND patient_id=$2 AND physician_id=$3', [body.id, body.patientId, actor.userId])).rows[0];
      if (!row) throw new WorkflowError(404, 'Tracked result not found.');
      const source = await readResult(tx, actor, body.patientId, row.source_kind, row.source_id);
      return { item: row, source, sourceCurrent: source.hash === row.source_hash,
        sourceStamp:(await tx.query('SELECT public.clinic_result_source_stamp($1) AS stamp',[row.id])).rows[0].stamp,
        linkedTaskId:(await tx.query("SELECT task_id FROM public.clinic_action_links WHERE physician_id=$1 AND source_kind='result' AND source_id=$2",[actor.userId,row.id])).rows[0]?.task_id??null,
        responseDraft:(await tx.query('SELECT body,source_hash,version FROM public.result_response_drafts WHERE id=$1 AND physician_id=$2',[row.id,actor.userId])).rows[0]??null,
        events: (await tx.query('SELECT state,version,details,created_at FROM public.result_followthrough_events WHERE followthrough_id=$1 AND physician_id=$2 ORDER BY version DESC LIMIT 100', [row.id, actor.userId])).rows };
    });
  }
  if (action === 'list') {
    const body = parse(z.object({ patientId: id.optional(), cursor: id.optional(), openOnly: z.boolean().default(true) }).strict(), raw);
    return withActor(actor, async tx => {
      if (body.patientId) await chart(tx, actor, body.patientId);
      const rows = (await tx.query(`SELECT r.id,r.patient_id,r.title,r.state,r.plan,r.communication,r.due_date::text,r.version,p.first_name,p.last_name,
        (r.due_date < (now() AT TIME ZONE current_setting('app.clinic_time_zone'))::date AND r.state<>'completed') AS overdue
        FROM public.result_followthrough r JOIN public.patients p ON p.id=r.patient_id AND p.physician_id=r.physician_id
        WHERE r.physician_id=$1 AND p.archived_at IS NULL AND ($2::uuid IS NULL OR r.patient_id=$2)
          AND NOT EXISTS(SELECT 1 FROM public.document_filing_corrections c WHERE r.source_kind='document' AND c.document_id=r.source_id)
          AND ($3::uuid IS NULL OR r.id>$3) AND (NOT $4 OR r.state<>'completed') ORDER BY r.id LIMIT 21`, [actor.userId, body.patientId ?? null, body.cursor ?? null, body.openOnly])).rows;
      return { items: rows.slice(0, 20), nextCursor: rows.length > 20 ? rows[19]!.id : null, scope: 'Results explicitly added to this worklist; not all clinic results. You remain the accountable clinician.' };
    });
  }
  if (action === 'options') {
    const body = parse(z.object({ patientId: id }).strict(), raw);
    return withActor(actor, async tx => { await chart(tx, actor, body.patientId); const rows = (await tx.query('SELECT id,test_name AS label,test_date AS date FROM public.lab_results WHERE patient_id=$1 AND physician_id=$2 ORDER BY test_date DESC,id LIMIT 51', [body.patientId, actor.userId])).rows;
      return { items: rows.slice(0, 50), limited: rows.length > 50 }; });
  }
  if (action === 'source') {
    const body = parse(z.object({ patientId: id, kind: z.enum(['lab','document']), sourceId: id, fromReview: z.literal(true).optional() }).strict(), raw);
    return withActor(actor, async tx => {
      if (body.fromReview) await checkReviewAccess(tx, actor, body.patientId);
      const source = await readResult(tx, actor, body.patientId, body.kind, body.sourceId);
      const existing = (await tx.query<{ id: string }>('SELECT id FROM public.result_followthrough WHERE physician_id=$1 AND patient_id=$2 AND source_kind=$3 AND source_id=$4', [actor.userId, body.patientId, body.kind, body.sourceId])).rows[0];
      return { ...source, existingId: existing?.id ?? null };
    });
  }
  const body = parse(z.object({ patientId: id, id, version: z.number().int().nonnegative(), mutationId: id,
    kind: z.enum(['lab','document']).optional(), sourceId: id.optional(), state: z.enum(resultStates).optional(),
    fromReview:z.literal(true).optional(),expectedId:id.optional(),expectedVersion:z.number().int().positive().optional(),
    sourceHash: z.string().length(64), plan: z.string().max(3000).default(''), communication: z.string().max(2000).default(''), dueDate: day.nullable().default(null), confirmed: z.literal(true) }).strict(), raw);
  if (!['start','advance','reopen'].includes(action)) throw new WorkflowError(400, 'Unknown result action.');
  return withActor(actor, async tx => {
    await chart(tx, actor, body.patientId); await writing(tx);
    if (body.fromReview) await checkReviewAccess(tx, actor, body.patientId);
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`results:${actor.userId}:${body.patientId}`]);
    let row = (await tx.query<ResultRow>('SELECT * FROM public.result_followthrough WHERE id=$1 AND patient_id=$2 AND physician_id=$3 FOR UPDATE', [body.id, body.patientId, actor.userId])).rows[0];
    const hash = digest({ action, body });
    if (row && row.mutation_id === body.mutationId) { if (row.mutation_hash !== hash) throw new WorkflowError(409, 'This retry ID names different content.'); return { item: row }; }
    if (action === 'start') {
      if (row || body.version !== 0 || !body.kind || !body.sourceId) throw new WorkflowError(409, 'Reload this result before starting.');
      const source = await readResult(tx, actor, body.patientId, body.kind, body.sourceId);
      if(body.expectedId){
        if(!body.expectedVersion)throw new WorkflowError(400,'Expected-result version is required.');
        const expected=await verifyMatchedResult(tx,actor,body.patientId,body.expectedId,body.expectedVersion);
        if(expected.source_kind!==body.kind||expected.source_id!==body.sourceId)throw new WorkflowError(409,'The matched report differs from the selected source.');
      }
      if (source.hash !== body.sourceHash) throw new WorkflowError(409, 'The result changed. Open its current source first.');
      const duplicate = (await tx.query('SELECT * FROM public.result_followthrough WHERE physician_id=$1 AND patient_id=$2 AND source_kind=$3 AND source_id=$4', [actor.userId, body.patientId, body.kind, body.sourceId])).rows[0];
      if(duplicate&&body.expectedId)return {item:duplicate};
      if (duplicate) throw new WorkflowError(409, 'This source is already tracked. Open its existing workflow.');
      row = (await tx.query<ResultRow>(`INSERT INTO public.result_followthrough(id,physician_id,patient_id,source_kind,source_id,source_hash,title,mutation_id,mutation_hash)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`, [body.id, actor.userId, body.patientId, body.kind, body.sourceId, source.hash, source.title.slice(0, 200), body.mutationId, hash])).rows[0]!;
    } else {
      if (!row) throw new WorkflowError(404, 'Tracked result not found.');
      const source = await readResult(tx, actor, body.patientId, row.source_kind, row.source_id);
      if (row.version !== body.version) throw new WorkflowError(409, 'The workflow changed. Reload it before saving.');
      if (source.hash !== body.sourceHash || (action !== 'reopen' && source.hash !== row.source_hash)) throw new WorkflowError(409, 'The source changed. Open and explicitly restart review of the current result.');
      const state = action === 'reopen' ? 'received' : body.state;
      if (!state) throw new WorkflowError(400, 'Choose the next workflow state.');
      if (action !== 'reopen') requireTransition(row.state, state, body.plan, body.communication, body.dueDate);
      row = (await tx.query<ResultRow>(`UPDATE public.result_followthrough SET state=$4,plan=$5,communication=$6,due_date=$7,source_hash=$8,title=$11,
        version=version+1,mutation_id=$9,mutation_hash=$10,updated_at=now() WHERE id=$1 AND patient_id=$2 AND physician_id=$3 RETURNING *`,
      [body.id, body.patientId, actor.userId, state, action === 'reopen' ? '' : body.plan, action === 'reopen' ? '' : body.communication, action === 'reopen' ? null : body.dueDate, source.hash, body.mutationId, hash, source.title.slice(0,200)])).rows[0]!;
    }
    await tx.query(`INSERT INTO public.result_followthrough_events(physician_id,patient_id,followthrough_id,state,version,details) VALUES($1,$2,$3,$4,$5,$6::jsonb)`,
      [actor.userId, body.patientId, row.id, row.state, row.version, JSON.stringify({ action, plan: row.plan, communication: row.communication, dueDate: row.due_date, sourceHash: row.source_hash })]);
    await audit(tx, actor, body.patientId, 'result_followthrough_changed', row.id, { state: row.state, version: row.version });
    return { item: row };
  });
}
