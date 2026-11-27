import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { withActor, type Actor } from '../../db.js';
import { audit, chart, confirmedPatientIdentity, digest, id, parse, patientIdentity, patientIdentityHash, WorkflowError, writing, type Tx } from './shared.js';
import { calendarDay, recordDaily, replayDaily } from './daily-shared.js';
import { readResult } from './results.js';

const scope = z.object({ id, patientId: id });
async function tracked(tx: Tx, actor: Actor, patientId: string, resultId: string) {
  await chart(tx, actor, patientId);
  const row = (await tx.query('SELECT * FROM public.result_followthrough WHERE id=$1 AND patient_id=$2 AND physician_id=$3 FOR SHARE', [resultId, patientId, actor.userId])).rows[0];
  if (!row) throw new WorkflowError(404, 'Tracked result not found.');
  const source = await readResult(tx, actor, patientId, row.source_kind, row.source_id);
  return { row, source };
}
export async function resultCommunication(actor: Actor, action: string, raw: unknown) {
  if(action==='callback-prepare'){
    const b=parse(scope.strict(),raw);
    return withActor(actor,async tx=>{
      const {row,source}=await tracked(tx,actor,b.patientId,b.id),patient=await patientIdentity(tx,actor,b.patientId);
      const work=(await tx.query('SELECT version,follow_up_on::text FROM public.result_contact_work WHERE id=$1 AND physician_id=$2',[b.id,actor.userId])).rows[0]??null;
      const history=(await tx.query(`SELECT id,details FROM public.daily_workflow_events
        WHERE physician_id=$1 AND patient_id=$2 AND kind='result_contact' AND record_id=$3 AND details->>'action'='callback'
        ORDER BY created_at DESC,id DESC LIMIT 20`,[actor.userId,b.patientId,b.id])).rows;
      await audit(tx,actor,b.patientId,'result_communication_viewed',b.id);
      return {patient,title:row.title,patientIdentityHash:patientIdentityHash(patient),sourceHash:source.hash,
        resultCurrent:source.hash===row.source_hash,reviewed:row.state!=='received',work,history};
    });
  }
  if (action === 'prepare' || action === 'history') {
    const body = parse(scope.extend({ cursor: id.optional() }).strict(), raw);
    return withActor(actor, async tx => {
      const { row, source } = await tracked(tx, actor, body.patientId, body.id);
      await audit(tx,actor,body.patientId,'result_communication_viewed',body.id);
      const history = (await tx.query(`SELECT id,details,created_at FROM public.daily_workflow_events
        WHERE physician_id=$1 AND patient_id=$2 AND kind='result_contact' AND record_id=$3
        AND ($4::uuid IS NULL OR id>$4) ORDER BY id LIMIT 21`, [actor.userId, body.patientId, body.id, body.cursor ?? null])).rows;
      if (action === 'history') return { history: history.slice(0, 20), nextCursor: history.length > 20 ? history[19].id : null };
      const patient = await patientIdentity(tx, actor, body.patientId);
      const accounts = (await tx.query('SELECT id,email FROM public.patient_portal_accounts WHERE patient_id=$1 AND is_active=true ORDER BY id', [body.patientId])).rows;
      const draft = (await tx.query('SELECT body,version,source_hash FROM public.result_response_drafts WHERE id=$1 AND physician_id=$2', [body.id, actor.userId])).rows[0] ?? null;
      const releases = (await tx.query(`SELECT r.id,r.draft_version,m.id AS message_id,m.created_at AS sent_at,m.read_at,
        (SELECT min(reply.created_at) FROM public.portal_messages reply WHERE reply.thread_root_id=m.id AND reply.sender_type='patient') AS replied_at
        FROM public.result_message_releases r JOIN public.portal_messages m ON m.id=r.message_id
        WHERE r.result_id=$1 AND r.physician_id=$2 ORDER BY r.draft_version DESC LIMIT 21`, [body.id, actor.userId])).rows;
      const work = (await tx.query('SELECT state,follow_up_on::text,version FROM public.result_contact_work WHERE id=$1 AND physician_id=$2', [body.id, actor.userId])).rows[0] ?? null;
      return { patient, patientIdentityHash: patientIdentityHash(patient), accounts, accountsHash: digest(accounts), draft, work,
        sourceHash: source.hash, sourceCurrent: source.hash === row.source_hash && (!draft || draft.source_hash === source.hash),
        reviewed: row.state !== 'received', releases: releases.slice(0, 20), releasesLimited: releases.length > 20,
        history: history.slice(0, 20), nextCursor: history.length > 20 ? history[19].id : null };
    });
  }
  const body = parse(scope.extend({
    mutationId: id, version: z.number().int().nonnegative(), sourceHash: z.string().length(64),
    patientIdentityHash: z.string().length(64), confirmed: z.literal(true),
    followUpOn: calendarDay.nullable(), draftVersion: z.number().int().positive().optional(),
    accountsHash: z.string().length(64).optional(),
    outcome: z.string().trim().max(2000).default(''),
    occurredAt: z.string().datetime({ offset: true }).optional(),
    disposition: z.enum(['attempted', 'reached', 'not_appropriate']).optional(),
    taskTitle:z.string().trim().min(1).max(180).optional(),
  }).strict(), raw);
  if (!['send', 'contact', 'callback', 'follow-up', 'resolve'].includes(action)) throw new WorkflowError(400, 'Unknown result communication action.');
  if(body.taskTitle&&(action!=='callback'||!body.followUpOn))throw new WorkflowError(400,'Choose a due date for the callback task.');
  return withActor(actor, async tx => {
    // Verify present chart access even on a successful retry.
    await chart(tx, actor, body.patientId);
    const request = { action, ...body }, replay = await replayDaily(tx, actor, body.mutationId, request);
    if (replay) return replay;
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`result-contact:${body.id}`]);
    const { row, source } = await tracked(tx, actor, body.patientId, body.id);
    const patient=await confirmedPatientIdentity(tx, actor, body.patientId, body.patientIdentityHash);
    if (source.hash !== body.sourceHash || source.hash !== row.source_hash) throw new WorkflowError(409, 'The result changed. Review the current source before communicating.');
    const work = (await tx.query('SELECT version FROM public.result_contact_work WHERE id=$1 AND physician_id=$2 FOR UPDATE', [body.id, actor.userId])).rows[0];
    if ((work?.version ?? 0) !== body.version) throw new WorkflowError(409, 'Communication follow-up changed. Reload before continuing.');
    await writing(tx);
    let messageId: string | null = null;
    if (action === 'send') {
      if (row.state === 'received') throw new WorkflowError(409, 'Record your review of this result before sending a response.');
      const draft = (await tx.query('SELECT body,version,source_hash FROM public.result_response_drafts WHERE id=$1 AND physician_id=$2 FOR SHARE', [body.id, actor.userId])).rows[0];
      if (!draft?.body.trim() || draft.version !== body.draftVersion || draft.source_hash !== source.hash) throw new WorkflowError(409, 'Save and review the current response draft before sending.');
      const accounts = (await tx.query('SELECT id,email FROM public.patient_portal_accounts WHERE patient_id=$1 AND is_active=true ORDER BY id FOR SHARE', [body.patientId])).rows;
      if (!accounts.length || digest(accounts) !== body.accountsHash) throw new WorkflowError(409, 'Portal recipients changed. Reload and confirm the recipients.');
      if ((await tx.query('SELECT id FROM public.result_message_releases WHERE result_id=$1 AND draft_version=$2', [body.id, draft.version])).rowCount) throw new WorkflowError(409, 'This draft version was already sent. Open the existing conversation.');
      messageId = randomUUID();
      await tx.query(`INSERT INTO public.portal_messages(id,patient_id,physician_id,sender_type,subject,content)
        VALUES($1,$2,$3,'physician',$4,$5)`, [messageId, body.patientId, actor.userId, String(row.title).slice(0, 200), draft.body]);
      await tx.query('INSERT INTO public.result_message_releases(id,physician_id,patient_id,result_id,draft_version,message_id,source_hash) VALUES($1,$2,$3,$4,$5,$6,$7)', [body.mutationId, actor.userId, body.patientId, body.id, draft.version, messageId, source.hash]);
      await tx.query(`INSERT INTO public.portal_conversation_work(id,physician_id,patient_id,state,follow_up_on)
        VALUES($1,$2,$3,'waiting_patient',$4)`, [messageId, actor.userId, body.patientId, body.followUpOn]);
    }
    if ((action === 'contact'||action==='callback') && (!body.disposition || !body.occurredAt || body.outcome.length < 5)) throw new WorkflowError(400, 'Record the contact time, actual outcome and disposition.');
    if (body.occurredAt && Date.parse(body.occurredAt) > Date.now()) throw new WorkflowError(400, 'A contact attempt cannot be recorded in the future.');
    let noteId:string|null=null,taskId:string|null=null;
    if(action==='callback'){
      if(row.state==='received'||!['attempted','reached'].includes(body.disposition!))throw new WorkflowError(409,'Review the current result and choose the actual outcome of the call.');
      if(body.disposition==='reached'){
        noteId=randomUUID();
        await tx.query(`INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,chief_complaint,notes,template_name,status)
          VALUES($1,$2,$3,$4,$5,$6,'Telephone follow-up','draft')`,[noteId,actor.userId,body.patientId,patient.first_name+' '+patient.last_name,
          'Result callback: '+String(row.title).slice(0,150),'Telephone contact: '+body.occurredAt+'\n'+body.outcome]);
      }
      if(body.taskTitle){
        taskId=randomUUID();
        await tx.query("INSERT INTO public.tasks(id,physician_id,patient_id,patient_name,title,description,due_date,status,task_type,priority) VALUES($1,$2,$3,$4,$5,$6,$7,'pending','follow_up','medium')",
          [taskId,actor.userId,body.patientId,patient.first_name+' '+patient.last_name,body.taskTitle,'Result callback: '+String(row.title),body.followUpOn]);
      }
    }
    if (action === 'follow-up' && !body.followUpOn) throw new WorkflowError(400, 'Choose a follow-up date.');
    if (action === 'resolve' && body.outcome.length < 5) throw new WorkflowError(400, 'Record why communication follow-up is resolved. Clinical follow-up stays separate.');
    await tx.query(`INSERT INTO public.result_contact_work(id,physician_id,patient_id,state,follow_up_on)
      VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO UPDATE SET state=$4,follow_up_on=$5,version=result_contact_work.version+1,updated_at=now()`,
    [body.id, actor.userId, body.patientId, action === 'resolve' ? 'resolved' : 'open', action === 'resolve' ? null : body.followUpOn]);
    return recordDaily(tx, actor, body.patientId, 'result_contact', body.id, body.mutationId, request,
      { action, outcome: body.outcome, occurredAt: body.occurredAt ?? null, disposition: body.disposition ?? null, followUpOn: body.followUpOn, messageId,...(action==='callback'?{noteId,taskId}:{}) },
      { version: body.version + 1, messageId,...(action==='callback'?{noteId,taskId}:{}) });
  });
}
