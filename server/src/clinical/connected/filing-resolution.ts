import {z} from 'zod';
import {withActor,type Actor} from '../../db.js';
import {audit,confirmedPatientIdentity,id,parse,patientIdentity,patientIdentityHash,WorkflowError,writing} from './shared.js';
import {calendarDay,recordDaily,replayDaily} from './daily-shared.js';
const scope=z.object({id,patientId:id});
const check=z.object({state:z.enum(['open','done','not_required']),outcome:z.string().trim().max(1000)}).strict();
export function resolutionKeys(impact:Record<string,Array<{id:string}>>){
  return [...['tasks','messages','briefs','expectedResults','careCases','results'].flatMap(kind=>(impact[kind]??[]).map(row=>`${kind}:${row.id}`)), 'external_copies','disclosure','correct_filing'];
}
export async function filingResolutionAction(actor:Actor,action:string,raw:unknown):Promise<unknown>{
  if(action==='list'){
    const body=parse(z.object({state:z.enum(['open','resolved']).default('open'),cursor:id.optional()}).strict(),raw);
    return withActor(actor,async tx=>{const rows=(await tx.query(`SELECT c.id,c.patient_id,c.created_at,p.first_name,p.last_name,coalesce(w.state,'open') AS state,w.due_on
      FROM public.document_filing_corrections c JOIN public.patients p ON p.id=c.patient_id AND p.physician_id=c.physician_id AND p.archived_at IS NULL
      LEFT JOIN public.filing_resolution_work w ON w.id=c.id AND w.physician_id=c.physician_id
      WHERE c.physician_id=$1 AND coalesce(w.state,'open')=$2 AND ($3::uuid IS NULL OR c.id>$3) ORDER BY c.id LIMIT 21`,[actor.userId,body.state,body.cursor??null])).rows;
      return {items:rows.slice(0,20),nextCursor:rows.length>20?rows[19].id:null};});
  }
  if(action==='read'){
    const body=parse(scope.extend({before:z.object({at:z.string().datetime({offset:true}),id}).strict().optional()}).strict(),raw);
    return withActor(actor,async tx=>{
      const patient=await patientIdentity(tx,actor,body.patientId),correction=(await tx.query('SELECT id,document_id,intake_id,reason,impact,created_at FROM public.document_filing_corrections WHERE id=$1 AND patient_id=$2 AND physician_id=$3',[body.id,body.patientId,actor.userId])).rows[0];
      if(!correction)throw new WorkflowError(404,'Correction not found.');
      const work=(await tx.query('SELECT state,due_on,notes,checks,version FROM public.filing_resolution_work WHERE id=$1 AND physician_id=$2',[body.id,actor.userId])).rows[0];
      const history=(await tx.query(`SELECT id,details,created_at,to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at FROM public.daily_workflow_events
        WHERE kind='filing_resolution' AND record_id=$1 AND physician_id=$2 AND ($3::timestamptz IS NULL OR (created_at,id)<($3::timestamptz,$4::uuid)) ORDER BY created_at DESC,id DESC LIMIT 21`,[body.id,actor.userId,body.before?.at??null,body.before?.id??null])).rows;
      await audit(tx,actor,body.patientId,'filing_resolution_viewed',body.id);
      return {correction,patient,patientIdentityHash:patientIdentityHash(patient),keys:resolutionKeys(correction.impact),work:work??{state:'open',due_on:null,notes:'',checks:{},version:0},history:history.slice(0,20),older:history.length>20?{at:history[19].cursor_at,id:history[19].id}:null};
    });
  }
  if(action!=='save')throw new WorkflowError(400,'Unknown correction-resolution action.');
  const body=parse(scope.extend({patientIdentityHash:z.string().length(64),version:z.number().int().nonnegative(),mutationId:id,state:z.enum(['open','resolved']),dueOn:calendarDay.nullable(),notes:z.string().trim().max(3000),checks:z.record(z.string().max(80),check),confirmed:z.literal(true)}).strict(),raw);
  return withActor(actor,async tx=>{
    const request={action,...body},replay=await replayDaily(tx,actor,body.mutationId,request);if(replay)return replay;
    await confirmedPatientIdentity(tx,actor,body.patientId,body.patientIdentityHash);
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`filing-resolution:${actor.userId}:${body.id}`]);
    // Corrections are immutable and deliberately grant no UPDATE privilege.
    const correction=(await tx.query('SELECT impact FROM public.document_filing_corrections WHERE id=$1 AND patient_id=$2 AND physician_id=$3',[body.id,body.patientId,actor.userId])).rows[0];
    if(!correction)throw new WorkflowError(404,'Correction not found.');
    const work=(await tx.query('SELECT version FROM public.filing_resolution_work WHERE id=$1 AND physician_id=$2',[body.id,actor.userId])).rows[0];
    if((work?.version??0)!==body.version)throw new WorkflowError(409,'Resolution changed. Reload before saving.');
    const keys=resolutionKeys(correction.impact);
    if(Object.keys(body.checks).some(k=>!keys.includes(k)))throw new WorkflowError(400,'Unknown affected-work item.');
    for(const value of Object.values(body.checks))if(value.state!=='open'&&value.outcome.length<5)throw new WorkflowError(400,'Record the actual reconciliation outcome.');
    if(body.state==='resolved'&&(body.notes.length<5||keys.some(k=>!body.checks[k]||body.checks[k]!.state==='open')))throw new WorkflowError(400,'Resolve every affected-work item and record the overall outcome first.');
    await writing(tx);
    await tx.query(`INSERT INTO public.filing_resolution_work(id,physician_id,patient_id,state,due_on,notes,checks) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)
      ON CONFLICT(id) DO UPDATE SET state=$4,due_on=$5,notes=$6,checks=$7::jsonb,version=filing_resolution_work.version+1,updated_at=now()`,[body.id,actor.userId,body.patientId,body.state,body.dueOn,body.notes,JSON.stringify(body.checks)]);
    return recordDaily(tx,actor,body.patientId,'filing_resolution',body.id,body.mutationId,request,{state:body.state,dueOn:body.dueOn,notes:body.notes,checks:body.checks},{version:body.version+1});
  });
}
