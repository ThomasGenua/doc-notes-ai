import {z} from 'zod';
import type {Actor} from '../../db.js';
import {confirmedPatientIdentity,digest,id,parse,WorkflowError,writing,type Tx} from './shared.js';
import {practiceTransaction} from './practice-work.js';
import {careSource} from './care-cases.js';
import {linkedLibrary} from './workbench-library.js';
import {currentWorkbench,ownedWorkbench,workbenchAudit,type Workbench} from './workbench.js';
import type {WorkbenchPayload} from './workbench-model.js';

export interface SourceChange {id:string;kind:string;status:'changed'|'unavailable';hash?:string}
export function reconciledPayload(payload:WorkbenchPayload,changes:SourceChange[]):WorkbenchPayload {
  const affected=new Set(changes.map(c=>c.id)),withheld=changes.some(c=>c.status==='unavailable');
  return {...payload,
    sources:payload.sources.flatMap(s=>{const change=changes.find(c=>c.id===s.id);return change?.status==='unavailable'?[]:[{...s,hash:change?.hash??s.hash}];}),
    library:payload.library.filter(s=>!affected.has(s.id)),
    rows:withheld?[]:payload.rows.filter(r=>!affected.has(r.sourceId)),
    // Free text can repeat any source, even without an explicit row link. Never
    // silently preserve such text or an approval after reconciling its evidence.
    documents:[],brief:{question:'',entries:[],disagreements:'',limitations:''},questions:[],
    recipeId:payload.recipeId&&!affected.has(payload.recipeId)?payload.recipeId:null};
}
async function preview(tx:Tx,actor:Actor,item:Workbench){
  const changes:SourceChange[]=[];
  for(const ref of item.payload.sources){
    try {const source=await careSource(tx,actor,item.patient_id,ref);if(source.hash!==ref.hash)changes.push({id:ref.id,kind:ref.kind,status:'changed',hash:source.hash});}
    catch(error){if(!(error instanceof WorkflowError))throw error;changes.push({id:ref.id,kind:ref.kind,status:'unavailable'});}
  }
  for(const ref of item.payload.library){try{await linkedLibrary(tx,[ref]);}catch(error){if(!(error instanceof WorkflowError))throw error;changes.push({id:ref.id,kind:'library',status:'unavailable'});}}
  const payload=reconciledPayload(item.payload,changes),withheld=changes.some(c=>c.status==='unavailable');
  const plan={version:item.version,changes,affectedRowIds:item.payload.rows.filter(r=>withheld||changes.some(c=>c.id===r.sourceId)).map(r=>r.id),clearedDraftIds:item.payload.documents.map(d=>d.id),clearsAllNarrative:true};
  return {plan,previewHash:digest({plan,payload}),payload,title:withheld?'Recovered workbench':item.title};
}
export async function workbenchReconcileAction(actor:Actor,action:string,raw:unknown){
  const scope=z.object({id,patientId:id,patientIdentityHash:z.string().length(64)});
  if(action==='preview'){
    const body=parse(scope.strict(),raw);
    return practiceTransaction(actor,async tx=>{const item=await ownedWorkbench(tx,actor,body.patientId,body.id);await confirmedPatientIdentity(tx,actor,body.patientId,body.patientIdentityHash);
      const result=await preview(tx,actor,item);return {...result.plan,previewHash:result.previewHash};});
  }
  if(action!=='apply')throw new WorkflowError(400,'Unknown reconciliation action.');
  const body=parse(scope.extend({version:z.number().int().positive(),previewHash:z.string().length(64),mutationId:id,reason:z.string().trim().min(5).max(1000),confirmed:z.literal(true)}).strict(),raw);
  return practiceTransaction(actor,async tx=>{
    const item=await ownedWorkbench(tx,actor,body.patientId,body.id);await confirmedPatientIdentity(tx,actor,body.patientId,body.patientIdentityHash);
    const hash=digest(body),replay=(await tx.query('SELECT request_hash,version FROM public.workbench_versions WHERE id=$1 AND workbench_id=$2 AND physician_id=$3',[body.mutationId,body.id,actor.userId])).rows[0];
    if(replay){if(replay.request_hash!==hash)throw new WorkflowError(409,'This retry ID names different content.');return {id:body.id,version:replay.version};}
    const result=await preview(tx,actor,item);
    if(item.version!==body.version||result.previewHash!==body.previewHash)throw new WorkflowError(409,'Sources or workbench changed. Preview reconciliation again.');
    if(!result.plan.changes.length)throw new WorkflowError(409,'No source changes need reconciliation.');
    await currentWorkbench(tx,actor,body.patientId,result.payload);
    const stamps=[];for(const ref of result.payload.sources)stamps.push({...ref,stamp:(await tx.query('SELECT public.care_source_stamp($1,$2) AS stamp',[ref.kind,ref.id])).rows[0]?.stamp});
    await writing(tx);
    await tx.query("UPDATE public.clinical_workbenches SET title=$2,payload=$3::jsonb,prepared='{}',approvals='{}',source_stamps=$4::jsonb,version=version+1,updated_at=now() WHERE id=$1",[body.id,result.title,JSON.stringify(result.payload),JSON.stringify(stamps)]);
    await tx.query("INSERT INTO public.workbench_versions(id,workbench_id,physician_id,patient_id,version,operation,snapshot,request_hash) VALUES($1,$2,$3,$4,$5,'reconcile',$6::jsonb,$7)",[body.mutationId,body.id,actor.userId,body.patientId,item.version+1,JSON.stringify({title:result.title,payload:result.payload,prepared:{},approvals:{},reason:body.reason,changes:result.plan.changes}),hash]);
    await workbenchAudit(tx,actor,body.patientId,body.id,'sources_reconciled');return {id:body.id,version:item.version+1};
  });
}
