import {z} from 'zod';
import {randomUUID} from 'node:crypto';
import {withActor,type Actor} from '../../db.js';
import {audit,confirmedPatientIdentity,digest,id,parse,patientIdentity,patientIdentityHash,WorkflowError,writing,type Tx} from './shared.js';
import {recordDaily} from './daily-shared.js';
async function copy(tx:Tx,actor:Actor,documentId:string,lock=false){
  const row=(await tx.query(`SELECT d.id,d.patient_id,d.file_name,d.file_path,d.withdrawn_at,f.intake_id,f.source_hash,f.page_numbers FROM public.patient_documents d
    JOIN public.document_intake_filings f ON f.document_id=d.id AND f.physician_id=d.physician_id
    WHERE d.id=$1 AND d.physician_id=$2 AND d.withdrawn_at IS NULL ${lock?'FOR UPDATE OF d':''}`,[documentId,actor.userId])).rows[0];
  if(!row)throw new WorkflowError(404,'Active intake-filed copy not found.');return row;
}
async function impact(tx:Tx,actor:Actor,documentId:string,patientId:string,lock=false){
  // Known lineage only. External exports and manually copied text cannot be recalled.
  const tasks=(await tx.query(`SELECT t.id,t.title FROM public.tasks t JOIN public.document_action_receipts a ON a.task_id=t.id
    JOIN public.document_action_reviews r ON r.id=a.review_id WHERE r.document_id=$1 AND r.patient_id=$2 AND r.physician_id=$3
    UNION SELECT t.id,t.title FROM public.care_case_tasks l JOIN public.tasks t ON t.id=l.id JOIN public.care_cases c ON c.id=l.case_id
    WHERE c.patient_id=$2 AND c.physician_id=$3 AND c.payload->'sources' @> jsonb_build_array(jsonb_build_object('kind','document','id',$1::text)) ORDER BY id`,[documentId,patientId,actor.userId])).rows;
  const messages=(await tx.query(`SELECT m.message_id AS id FROM public.document_message_releases m JOIN public.document_action_reviews r ON r.id=m.review_id
    WHERE r.document_id=$1 AND r.patient_id=$2 AND r.physician_id=$3
    UNION SELECT m.message_id AS id FROM public.result_message_releases m JOIN public.result_followthrough r ON r.id=m.result_id
    WHERE r.source_kind='document' AND r.source_id=$1 AND r.patient_id=$2 AND r.physician_id=$3 ORDER BY id`,[documentId,patientId,actor.userId])).rows;
  const replies=(await tx.query('SELECT id FROM public.portal_messages WHERE physician_id=$1 AND thread_root_id=ANY($2::uuid[]) ORDER BY id',[actor.userId,messages.map(m=>m.id)])).rows;
  const lineage=[{id:documentId,type:'imported-document'},...tasks.map(t=>({id:t.id,type:'task'})),...replies.map(m=>({id:m.id,type:'patient-message'}))];
  const briefs=(await tx.query(`SELECT appointment_id AS id FROM public.appointment_briefs WHERE patient_id=$1 AND physician_id=$2
    AND EXISTS(SELECT 1 FROM jsonb_array_elements($3::jsonb) source WHERE source_fingerprint @> jsonb_build_array(source)) ORDER BY appointment_id`,[patientId,actor.userId,JSON.stringify(lineage)])).rows;
  const expectedResults=(await tx.query(`SELECT id,title,version FROM public.expected_results WHERE patient_id=$1 AND physician_id=$2 AND source_kind='document' AND source_id=$3 AND state='matched' ORDER BY id ${lock?'FOR UPDATE':''}`,[patientId,actor.userId,documentId])).rows;
  const careCases=(await tx.query("SELECT id,title FROM public.care_cases WHERE patient_id=$1 AND physician_id=$2 AND payload->'sources' @> jsonb_build_array(jsonb_build_object('kind','document','id',$3::text)) ORDER BY id",[patientId,actor.userId,documentId])).rows;
  const results=(await tx.query("SELECT id,title FROM public.result_followthrough WHERE patient_id=$1 AND physician_id=$2 AND source_kind='document' AND source_id=$3 ORDER BY id",[patientId,actor.userId,documentId])).rows;
  return {tasks,messages,briefs,expectedResults,careCases,results};
}
export async function filingCorrectionAction(actor:Actor,action:string,raw:unknown):Promise<unknown>{
  const scope=z.object({documentId:id});
  if(action==='prepare'){
    const body=parse(scope.strict(),raw);
    return withActor(actor,async tx=>{const row=await copy(tx,actor,body.documentId),patient=await patientIdentity(tx,actor,row.patient_id),affected=await impact(tx,actor,row.id,row.patient_id);
      return {document:row,patient,patientIdentityHash:patientIdentityHash(patient),impact:affected,impactHash:digest(affected)};});
  }
  if(action!=='withdraw')throw new WorkflowError(400,'Unknown correction action.');
  const body=parse(scope.extend({mutationId:id,patientId:id,patientIdentityHash:z.string().length(64),impactHash:z.string().length(64),reason:z.string().trim().min(5).max(2000),confirmed:z.literal(true),impactReviewed:z.literal(true)}).strict(),raw);
  return withActor(actor,async tx=>{
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`correction:${actor.userId}:${body.mutationId}`]);
    const hash=digest(body),prior=(await tx.query('SELECT * FROM public.document_filing_corrections WHERE id=$1 AND physician_id=$2',[body.mutationId,actor.userId])).rows[0];
    if(prior){if(prior.request_hash!==hash)throw new WorkflowError(409,'Correction retry changed.');return {withdrawn:true,intakeId:prior.intake_id};}
    const initial=await copy(tx,actor,body.documentId);if(initial.patient_id!==body.patientId)throw new WorkflowError(409,'The filing changed. Reload its history.');
    await confirmedPatientIdentity(tx,actor,body.patientId,body.patientIdentityHash);
    // Same intake -> document -> duplicate-source lock order as filing. This
    // avoids a correction/file deadlock while retaining immutable chart identity.
    await tx.query('SELECT id FROM public.document_intakes WHERE id=$1 AND physician_id=$2 FOR UPDATE',[initial.intake_id,actor.userId]);
    const row=await copy(tx,actor,body.documentId,true);
    const affected=await impact(tx,actor,row.id,row.patient_id,true);if(digest(affected)!==body.impactHash)throw new WorkflowError(409,'Dependent work changed. Review the correction impact again.');
    await writing(tx);await tx.query("SET LOCAL app.document_correction_write='on'");await tx.query("SET LOCAL app.document_correction_read='on'");
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`intake-file:${actor.userId}:${row.source_hash}`]);
    await tx.query('INSERT INTO public.document_filing_corrections(id,physician_id,patient_id,document_id,intake_id,file_path,reason,impact,request_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9)',[body.mutationId,actor.userId,row.patient_id,row.id,row.intake_id,row.file_path,body.reason,JSON.stringify(affected),hash]);
    await tx.query('UPDATE public.patient_documents SET withdrawn_at=now() WHERE id=$1',[row.id]);
    for(const expected of affected.expectedResults){
      await tx.query("UPDATE public.expected_results SET state='awaiting',source_kind=NULL,source_id=NULL,source_hash=NULL,version=version+1,updated_at=now() WHERE id=$1",[expected.id]);
      await recordDaily(tx,actor,row.patient_id,'expected_result',expected.id,randomUUID(),{correctionId:body.mutationId,expectedId:expected.id},{action:'report_withdrawn',reason:'The matched chart copy was withdrawn. Verify the requested test and obtain the correct report.'},{id:expected.id,version:expected.version+1});
    }
    await tx.query("UPDATE public.document_intakes SET state='held',draft='{}',version=version+1,updated_at=now() WHERE id=$1 AND physician_id=$2 AND state IN ('held','filed')",[row.intake_id,actor.userId]);
    await audit(tx,actor,body.patientId,'document_filing_withdrawn',row.id);
    return {withdrawn:true,intakeId:row.intake_id};
  });
}
