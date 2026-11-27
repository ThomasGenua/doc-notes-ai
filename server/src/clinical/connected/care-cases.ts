import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { withActor, type Actor } from '../../db.js';
import { audit, chart, confirmedPatientIdentity, digest, id, parse, patientIdentity, patientIdentityHash, WorkflowError, writing, type Tx } from './shared.js';
import { calendarDay, recordDaily, replayDaily } from './daily-shared.js';
import { readSources, sourceHash } from './sources.js';
import { readResult } from './results.js';
import { decisionMemory, consultationReview, validateDecisionConsult, retainConsultation } from './decision-consult.js';
import {discrepancies,treatmentResponse,validateLongitudinal,retainLongitudinal} from './longitudinal-review.js';

import {eapFollowup,validateEap} from './eap-followup.js';
export const careKinds = ['discharge', 'renewal', 'condition', 'referral', 'decision', 'consultation','discrepancy','response','eap'] as const;
const sourceKind = z.enum(['note', 'document', 'lab', 'prescription', 'referral','checkin']);
const reference = z.object({ id, kind: sourceKind, hash: z.string().length(64) }).strict();
const scope = z.object({ id, patientId: id });
export const carePayload = z.object({
  eap:eapFollowup.nullable().optional(),
  sources: z.array(reference).max(20).refine(v => new Set(v.map(s => s.id)).size === v.length),
  decisionMemory: decisionMemory.nullable().optional(),
  consultation: consultationReview.nullable().optional(),
  discrepancies:discrepancies.nullable().optional(),
  treatmentResponse:treatmentResponse.nullable().optional(),
  notes: z.string().max(6000),
  // These are recorded descriptions, never executable orders or scheduling rules.
  details: z.object({
    date: calendarDay.nullable(), medication: z.string().max(200), dose: z.string().max(200),
    pharmacy: z.string().max(500), destination: z.string().max(300),
    requirementSource: z.string().max(1000), verifiedOn: calendarDay.nullable(),
    decision: z.enum(['pending', 'clarification', 'appointment', 'declined', 'prepared']),
    decisionReason: z.string().max(2000),
  }).strict(),
  items: z.array(z.object({
    id, category: z.enum(['medication', 'investigation', 'appointment', 'question', 'requirement', 'observation']),
    text: z.string().trim().min(1).max(2000), sourceId: id.nullable(), quote: z.string().max(2500),
    decision: z.enum(['pending', 'accept', 'reject', 'done', 'not_required']),
    responsible: z.string().max(200), dueOn: calendarDay.nullable(), outcome: z.string().max(2000),
  }).strict()).max(60).refine(v => new Set(v.map(i => i.id)).size === v.length),
}).strict();
type Payload = z.infer<typeof carePayload>;
export interface CareSource { id: string; kind: z.infer<typeof sourceKind>; label: string; hash: string; content: string; date: string | null; measurement?: { name: string; value: string; unit: string | null; range: string | null } }

export async function careSource(tx: Tx, actor: Actor, patientId: string, ref: { id: string; kind: CareSource['kind'] }): Promise<CareSource> {
  await chart(tx, actor, patientId);
  if(ref.kind==='checkin'){
    const row=(await tx.query("SELECT id,title,content,response,version,updated_at FROM public.practice_work_items WHERE id=$1 AND patient_id=$2 AND physician_id=$3 AND kind IN ('checkin','recall') AND state IN ('reviewed','closed') AND response IS NOT NULL FOR SHARE",[ref.id,patientId,actor.userId])).rows[0];
    if(!row)throw new WorkflowError(404,'A current clinician-reviewed patient report is required.');
    return {...ref,label:row.title,hash:digest(row),date:row.response.at,content:JSON.stringify({questions:row.content.questions,medicationUse:row.content.medicationUse??null,response:row.response},null,2)};
  }
  if (ref.kind === 'note' || ref.kind === 'document') {
    const table = ref.kind === 'note' ? 'patient_notes' : 'patient_documents';
    await tx.query(`SELECT id FROM public.${table} WHERE id=$1 AND patient_id=$2 AND physician_id=$3 FOR SHARE`, [ref.id, patientId, actor.userId]);
    if (ref.kind === 'document') await tx.query('SELECT id FROM public.document_text_reviews WHERE document_id=$1 AND patient_id=$2 AND physician_id=$3 FOR SHARE', [ref.id, patientId, actor.userId]);
    const sources = await readSources(tx, actor, patientId, [{ id: ref.id, kind: ref.kind }]), source = sources[0]!;
    return { ...ref, label: source.label, content: source.content, date: source.sourceDate ?? null, hash: sourceHash(sources) };
  }
  if (ref.kind === 'lab') {
    const source = await readResult(tx, actor, patientId, 'lab', ref.id), row = JSON.parse(source.content);
    return { ...ref, label: source.title, hash: source.hash, content: source.content, date: row.test_date ?? null,
      measurement: { name: row.test_name, value: row.value == null ? '' : String(row.value), unit: row.unit, range: row.reference_range } };
  }
  const row = ref.kind === 'prescription'
    // Prescriptions are read-only for the clinician role. A row-locking
    // SELECT applies UPDATE RLS and would silently hide existing prescriptions.
    ? (await tx.query('SELECT id,medication_name,dosage,frequency,status,created_at,expiration_date,refills_remaining FROM public.prescriptions WHERE id=$1 AND patient_id=$2 AND physician_id=$3', [ref.id, patientId, actor.userId])).rows[0]
    : (await tx.query('SELECT id,specialist_name,reason,notes,status,report_summary,created_at,updated_at FROM public.referrals WHERE id=$1 AND patient_id=$2 AND physician_id=$3 FOR SHARE', [ref.id, patientId, actor.userId])).rows[0];
  if (!row) throw new WorkflowError(404, 'Selected record is not available on this chart.');
  return { ...ref, label: String(row.medication_name ?? row.specialist_name), hash: digest(row), content: JSON.stringify(row, null, 2), date: row.created_at?.toISOString() ?? null };
}
export function validateCareDecisions(kind: typeof careKinds[number], payload: Payload, sources: CareSource[], closing: boolean) {
  validateEap(kind,payload.eap,sources);
  validateDecisionConsult(kind, payload, sources, closing);
  validateLongitudinal(kind,payload,sources,closing);
  for (const item of payload.items) {
    if (item.sourceId) {
      const source = sources.find(s => s.id === item.sourceId);
      if (!source || !item.quote.trim() || !source.content.includes(item.quote) || source.content.indexOf(item.quote) !== source.content.lastIndexOf(item.quote)) throw new WorkflowError(422, 'Every sourced item requires one exact, unambiguous passage from its selected record.');
    } else if (item.quote) throw new WorkflowError(422, 'Choose a source for this quotation, or remove the quotation and label the item clinician-entered.');
    if (['done', 'reject', 'not_required'].includes(item.decision) && item.outcome.trim().length < 5) throw new WorkflowError(400, 'Record the actual outcome or reason for each completed, rejected or unnecessary item.');
    if (item.decision === 'accept' && !item.responsible.trim()) throw new WorkflowError(400, 'Name the responsible person or service for each accepted action. This does not grant them access.');
    if (closing && ['pending', 'accept'].includes(item.decision)) throw new WorkflowError(400, 'Resolve every checklist item before closing this workspace.');
  }
  if (kind === 'renewal' && payload.details.decision !== 'pending' && payload.details.decisionReason.trim().length < 5) throw new WorkflowError(400, 'Record the reason for the renewal review decision.');
  if (closing && (payload.notes.trim().length < 5 || (kind === 'renewal' && payload.details.decision === 'pending'))) throw new WorkflowError(400, 'Record a final outcome before closing. Closing does not prescribe or transmit anything.');
}
async function sourcesFor(tx: Tx, actor: Actor, patientId: string, payload: Payload) {
  const sources: CareSource[] = [];
  for (const ref of payload.sources) {
    const source = await careSource(tx, actor, patientId, ref);
    if (source.hash !== ref.hash) throw new WorkflowError(409, 'A linked source changed. Open the current record, re-link it and review affected items.');
    sources.push(source);
  }
  return sources;
}
async function ownedCase(tx: Tx, actor: Actor, patientId: string, caseId: string) {
  await chart(tx, actor, patientId);
  const row = (await tx.query('SELECT id,kind,title,state,due_on::text,payload,version,created_at,updated_at FROM public.care_cases WHERE id=$1 AND patient_id=$2 AND physician_id=$3', [caseId, patientId, actor.userId])).rows[0];
  if (!row) throw new WorkflowError(404, 'Clinical workspace not found.');
  return row;
}
export async function careCaseAction(actor: Actor, action: string, raw: unknown): Promise<unknown> {
  if (action === 'close-unavailable') {
    const body = parse(scope.extend({ version: z.number().int().positive(), outcome: z.string().trim().min(5).max(2000), patientIdentityHash: z.string().length(64), confirmed: z.literal(true), mutationId: id }).strict(), raw);
    return withActor(actor, async tx => {
      await chart(tx, actor, body.patientId);
      const request = { action, ...body }, replay = await replayDaily(tx, actor, body.mutationId, request); if (replay) return replay;
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`care-case:${body.id}`]);
      const row = await ownedCase(tx, actor, body.patientId, body.id);
      await confirmedPatientIdentity(tx, actor, body.patientId, body.patientIdentityHash);
      if (row.version !== body.version || row.state !== 'open') throw new WorkflowError(409, 'Reload the open workspace before reconciliation.');
      let unavailable = false;
      for (const ref of parse(carePayload, row.payload).sources) {
        try { await careSource(tx, actor, body.patientId, ref); } catch (error) { if (!(error instanceof WorkflowError)) throw error; unavailable = true; }
      }
      if (!unavailable) throw new WorkflowError(409, 'The source is available. Use the reviewed workspace to record its outcome.');
      if ((await tx.query("SELECT t.id FROM public.care_case_tasks l JOIN public.tasks t ON t.id=l.id WHERE l.case_id=$1 AND t.status NOT IN ('completed','cancelled')", [body.id])).rowCount) throw new WorkflowError(409, 'Cancel or reconcile linked tasks first. No task is completed automatically.');
      await writing(tx);
      await tx.query("UPDATE public.care_cases SET state='closed',due_on=NULL,version=version+1,updated_at=now() WHERE id=$1", [body.id]);
      return recordDaily(tx, actor, body.patientId, 'care_case', body.id, body.mutationId, request, { version: row.version + 1, state: 'closed', outcome: body.outcome, unavailableSource: true }, { version: row.version + 1 });
    });
  }
  if(action==='link-task'){
    const body=parse(scope.extend({itemId:id,version:z.number().int().positive(),mutationId:id,patientIdentityHash:z.string().length(64),confirmed:z.literal(true)}).strict(),raw);
    return withActor(actor,async tx=>{
      await chart(tx,actor,body.patientId);
      const request={action,...body},replay=await replayDaily(tx,actor,body.mutationId,request);if(replay)return replay;
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`care-case:${body.id}`]);
      const row=await ownedCase(tx,actor,body.patientId,body.id);
      if(row.version!==body.version||row.state!=='open')throw new WorkflowError(409,'Save and reload the open workspace before preparing a task.');
      await confirmedPatientIdentity(tx,actor,body.patientId,body.patientIdentityHash);
      const payload=parse(carePayload,row.payload),sources=await sourcesFor(tx,actor,body.patientId,payload);
      validateCareDecisions(row.kind,payload,sources,false);
      const item=payload.items.find(i=>i.id===body.itemId);
      if(!item||item.decision!=='accept')throw new WorkflowError(400,'Explicitly accept the item and record its responsibility before creating a task.');
      if(item.dueOn && item.dueOn < (await tx.query('SELECT public.clinic_today()::text AS day')).rows[0].day) throw new WorkflowError(409,'Choose and save a current task due date before creating or refreshing it. Historical dates remain in workspace history.');
      const stamps=[];
      for(const source of payload.sources)stamps.push({...source,stamp:(await tx.query('SELECT public.care_source_stamp($1,$2) AS stamp',[source.kind,source.id])).rows[0].stamp});
      const prior=(await tx.query('SELECT id FROM public.care_case_tasks WHERE case_id=$1 AND item_id=$2 AND physician_id=$3 FOR UPDATE',[body.id,body.itemId,actor.userId])).rows[0];
      await writing(tx);
      const taskId=prior?.id??randomUUID();
      if(prior){
        const task=(await tx.query('SELECT status FROM public.tasks WHERE id=$1 AND patient_id=$2 AND physician_id=$3 FOR UPDATE',[taskId,body.patientId,actor.userId])).rows[0];
        if(!task||['completed','cancelled'].includes(task.status))throw new WorkflowError(409,'This item already has a closed task. Retain its history; create a new reviewed item for new work.');
        // Refresh instructions only; never silently complete or re-share a task.
        await tx.query('UPDATE public.care_case_tasks SET case_version=$2,source_stamps=$3::jsonb WHERE id=$1',[taskId,row.version,JSON.stringify(stamps)]);
        await tx.query('UPDATE public.tasks SET title=$2,description=$3,due_date=$4,updated_at=clock_timestamp() WHERE id=$1',[taskId,item.text.slice(0,180),`${item.text}\nResponsible: ${item.responsible}\n${item.quote?`Reviewed passage: ${item.quote}`:'Clinician-entered action.'}`,item.dueOn]);
      }else{
        await tx.query("INSERT INTO public.tasks(id,patient_id,physician_id,title,description,due_date,task_type,status) VALUES($1,$2,$3,$4,$5,$6,'general','pending')",[taskId,body.patientId,actor.userId,item.text.slice(0,180),`${item.text}\nResponsible: ${item.responsible}\n${item.quote?`Reviewed passage: ${item.quote}`:'Clinician-entered action.'}`,item.dueOn]);
        await tx.query('INSERT INTO public.care_case_tasks(id,patient_id,physician_id,case_id,item_id,case_version,source_stamps) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)',[taskId,body.patientId,actor.userId,body.id,item.id,row.version,JSON.stringify(stamps)]);
      }
      return recordDaily(tx,actor,body.patientId,'care_task',body.id,body.mutationId,request,{itemId:item.id,taskId},{taskId});
    });
  }
  if (action === 'source') {
    const body = parse(z.object({ patientId: id, id, kind: sourceKind }).strict(), raw);
    return withActor(actor, async tx => ({ source: await careSource(tx, actor, body.patientId, body) }));
  }
  if (action === 'context') {
    const body = parse(z.object({ patientId: id, includeCheckins:z.boolean().default(false), query: z.string().trim().max(100).default(''), cursor: z.object({ kind: sourceKind, id }).strict().optional() }).strict(), raw);
    return withActor(actor, async tx => {
      const patient = await patientIdentity(tx, actor, body.patientId), pattern = `%${body.query.replace(/[\\%_]/g, '\\$&')}%`;
      const rows = (await tx.query(`WITH records AS (
        SELECT id,'note'::text AS kind,coalesce(chief_complaint,'Clinical note') AS label,created_at::text AS date FROM public.patient_notes WHERE patient_id=$1 AND physician_id=$2 AND (signed_at IS NOT NULL OR status='approved')
        UNION ALL SELECT d.id,'document',d.file_name,d.uploaded_at::text FROM public.patient_documents d JOIN public.document_text_reviews r ON r.document_id=d.id AND r.patient_id=d.patient_id AND r.physician_id=d.physician_id WHERE d.patient_id=$1 AND d.physician_id=$2 AND d.withdrawn_at IS NULL AND r.state='approved'
        UNION ALL SELECT id,'lab',test_name,test_date::text FROM public.lab_results WHERE patient_id=$1 AND physician_id=$2
        UNION ALL SELECT id,'prescription',medication_name,created_at::text FROM public.prescriptions WHERE patient_id=$1 AND physician_id=$2
        UNION ALL SELECT id,'referral',specialist_name,created_at::text FROM public.referrals WHERE patient_id=$1 AND physician_id=$2
        UNION ALL SELECT id,'checkin',title,updated_at::text FROM public.practice_work_items WHERE $6 AND patient_id=$1 AND physician_id=$2 AND kind IN ('checkin','recall') AND state IN ('reviewed','closed') AND response IS NOT NULL
      ) SELECT * FROM records WHERE label ILIKE $3 AND ($4::text IS NULL OR (kind,id)>($4,$5::uuid)) ORDER BY kind,id LIMIT 21`,
      [body.patientId, actor.userId, pattern, body.cursor?.kind ?? null, body.cursor?.id ?? null,body.includeCheckins])).rows;
      const summary = (await tx.query('SELECT current_medications,allergies FROM public.patients WHERE id=$1 AND physician_id=$2', [body.patientId, actor.userId])).rows[0];
      return { patient, patientIdentityHash: patientIdentityHash(patient), summary, items: rows.slice(0, 20), nextCursor: rows.length > 20 ? { kind: rows[19].kind, id: rows[19].id } : null };
    });
  }
  if (action === 'list') {
    const body = parse(z.object({ patientId: id.optional(), kind: z.enum(careKinds).optional(), openOnly: z.boolean().default(true), cursor: id.optional() }).strict(), raw);
    return withActor(actor, async tx => {
      if (body.patientId) await chart(tx, actor, body.patientId);
      const rows = (await tx.query(`SELECT c.id,c.patient_id,c.kind,CASE WHEN public.care_case_withdrawn(c.id) THEN 'Workspace with unavailable source' ELSE c.title END AS title,c.state,c.due_on::text,c.version FROM public.care_cases c
        JOIN public.patients p ON p.id=c.patient_id AND p.physician_id=c.physician_id AND p.archived_at IS NULL
        WHERE c.physician_id=$1 AND ($2::uuid IS NULL OR c.patient_id=$2) AND ($3::text IS NULL OR c.kind=$3)
        AND (NOT $4 OR c.state='open') AND ($5::uuid IS NULL OR c.id>$5) ORDER BY c.id LIMIT 21`,
      [actor.userId, body.patientId ?? null, body.kind ?? null, body.openOnly, body.cursor ?? null])).rows;
      return { items: rows.slice(0, 20), nextCursor: rows.length > 20 ? rows[19].id : null };
    });
  }
  if (action === 'read' || action === 'history') {
    const body = parse(scope.extend({ cursor: id.optional() }).strict(), raw);
    return withActor(actor, async tx => {
      const item = await ownedCase(tx, actor, body.patientId, body.id);
      await audit(tx,actor,body.patientId,'care_case_viewed',body.id);
      const payload = parse(carePayload, item.payload), sources: CareSource[] = [], stale: string[] = [];
      for (const ref of payload.sources) {
        try { const source = await careSource(tx, actor, body.patientId, ref); sources.push(source); if (source.hash !== ref.hash) stale.push(ref.id); }
        catch (error) { if (!(error instanceof WorkflowError)) throw error; stale.push(ref.id); }
      }
      // Withheld-source content must not survive through copied checklist text/history.
      const unavailable = payload.sources.some(ref => !sources.some(s => s.id === ref.id && s.kind === ref.kind));
      if (unavailable) {
        const tasks = (await tx.query("SELECT t.id,l.item_id,'Task with unavailable source' AS title,t.status,t.due_date::text,t.updated_at::text,false AS source_current FROM public.care_case_tasks l JOIN public.tasks t ON t.id=l.id WHERE l.case_id=$1 AND l.physician_id=$2", [body.id, actor.userId])).rows;
        return { item: { ...item, payload: null, title: 'Workspace with unavailable source' }, tasks, sources: [], stale, unavailable: true, history: [], nextCursor: null };
      }
      const history = (await tx.query(`SELECT id,details,created_at FROM public.daily_workflow_events WHERE kind='care_case' AND record_id=$1 AND patient_id=$2 AND physician_id=$3
        AND ($4::uuid IS NULL OR id>$4) ORDER BY id LIMIT 21`, [body.id, body.patientId, actor.userId, body.cursor ?? null])).rows;
      const tasks=(await tx.query('SELECT l.item_id,t.id,t.title,t.description,t.status,t.due_date::text,t.updated_at::text,public.clinic_link_current(t.id) AS source_current FROM public.care_case_tasks l JOIN public.tasks t ON t.id=l.id AND t.patient_id=l.patient_id AND t.physician_id=l.physician_id WHERE l.case_id=$1 AND l.physician_id=$2',[body.id,actor.userId])).rows;
      return { item, sources, stale, unavailable: false, tasks, history: history.slice(0, 20), nextCursor: history.length > 20 ? history[19].id : null };
    });
  }
  const body = parse(scope.extend({
    kind: z.enum(careKinds), title: z.string().trim().min(1).max(180), state: z.enum(['open', 'closed']),
    dueOn: calendarDay.nullable(), version: z.number().int().nonnegative(), payload: carePayload,
    patientIdentityHash: z.string().length(64), confirmed: z.literal(true), mutationId: id,
  }).strict(), raw);
  if (action !== 'save') throw new WorkflowError(400, 'Unknown clinical workspace action.');
  return withActor(actor, async tx => {
    await chart(tx, actor, body.patientId);
    const request = { action, ...body }, replay = await replayDaily(tx, actor, body.mutationId, request); if (replay) return replay;
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`care-case:${body.id}`]);
    await confirmedPatientIdentity(tx, actor, body.patientId, body.patientIdentityHash);
    const prior = (await tx.query('SELECT version,kind,patient_id,physician_id,payload FROM public.care_cases WHERE id=$1 FOR UPDATE', [body.id])).rows[0];
    if ((prior?.version ?? 0) !== body.version || (prior && (prior.kind !== body.kind || prior.patient_id !== body.patientId || prior.physician_id !== actor.userId))) throw new WorkflowError(409, 'This workspace changed. Reload before saving.');
    // Retain all original source links so removing a link cannot launder withdrawn text.
    if (prior && (prior.payload as Payload).sources.some(ref => !body.payload.sources.some(s => s.id === ref.id && s.kind === ref.kind))) throw new WorkflowError(409, 'Retain existing source links. Create a separate workspace for unrelated material.');
    if(prior&&(prior.payload as Payload).items.some(item=>item.decision==='accept'&&!body.payload.items.some(i=>i.id===item.id)))throw new WorkflowError(409,'Retain accepted actions and record their outcome instead of deleting them.');
    if (prior) retainConsultation(parse(carePayload, prior.payload), body.payload);
    if(prior)retainLongitudinal(parse(carePayload,prior.payload),body.payload);
    if (['decision','consultation','discrepancy','response','eap'].includes(body.kind) && body.state === 'open' && !body.dueOn) throw new WorkflowError(400, 'Choose an explicit review date for this open clinical review.');
    if(body.state==='closed'&&(await tx.query("SELECT l.id FROM public.care_case_tasks l JOIN public.tasks t ON t.id=l.id WHERE l.case_id=$1 AND l.physician_id=$2 AND t.status NOT IN ('completed','cancelled') LIMIT 1",[body.id,actor.userId])).rowCount)throw new WorkflowError(409,'Reconcile linked tasks before closing this workspace.');
    const sources = await sourcesFor(tx, actor, body.patientId, body.payload);
    if(body.kind==='eap'){
      const current=await tx.query(`SELECT public.clinic_today()::text AS today,EXISTS(SELECT 1 FROM public.consent_directives WHERE physician_id=$1 AND patient_id=$2 AND effective_on<=public.clinic_today() AND (withdrawn_on IS NULL OR withdrawn_on>public.clinic_today())) AS restricted`,[actor.userId,body.patientId]);
      if(current.rows[0].restricted)throw new WorkflowError(409,'Check the active sharing directive before updating coverage follow-up.');
      if(prior?.payload.eap?.din&&prior.payload.eap.din!==body.payload.eap?.din)throw new WorkflowError(409,'Start a separate case for a different drug identifier.');
      validateEap(body.kind,body.payload.eap,sources,current.rows[0].today);
    }
    validateCareDecisions(body.kind, body.payload, sources, body.state === 'closed');
    await writing(tx);
    // Preserve the clinician's workspace date. The inbox computes its earliest
    // outstanding item date separately, without overwriting this recorded value.
    const due = body.dueOn;
    await tx.query(`INSERT INTO public.care_cases(id,physician_id,patient_id,kind,title,state,due_on,payload)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb) ON CONFLICT(id) DO UPDATE SET title=$5,state=$6,due_on=$7,payload=$8::jsonb,version=care_cases.version+1,updated_at=now()`,
    [body.id, actor.userId, body.patientId, body.kind, body.title, body.state, body.state === 'closed' ? null : due, JSON.stringify(body.payload)]);
    return recordDaily(tx, actor, body.patientId, 'care_case', body.id, body.mutationId, request,
      { version: body.version + 1, kind: body.kind, state: body.state, title: body.title, dueOn: due, payload: body.payload },
      { id: body.id, version: body.version + 1 });
  });
}
