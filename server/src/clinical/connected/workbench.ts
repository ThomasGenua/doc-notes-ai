import { z } from 'zod';
import type { Actor } from '../../db.js';
import { chart, confirmedPatientIdentity, digest, id, parse, WorkflowError, writing, type Tx } from './shared.js';
import { practiceTransaction } from './practice-work.js';
import { careSource, type CareSource } from './care-cases.js';
import { linkedLibrary } from './workbench-library.js';
import { documentCandidates, stepBlockers, stepHash, validateWorkbench, workbenchPayload, type Prepared, type WorkbenchPayload } from './workbench-model.js';

export interface Workbench { id:string; patient_id:string; physician_id:string; title:string; payload:WorkbenchPayload; prepared:Record<string,Prepared>; approvals:Record<string,string>; version:number }
export async function ownedWorkbench(tx:Tx,actor:Actor,patientId:string,workbenchId:string) {
  await chart(tx,actor,patientId);
  const row=(await tx.query<Workbench>('SELECT * FROM public.clinical_workbenches WHERE id=$1 AND patient_id=$2 AND physician_id=$3 FOR UPDATE',[workbenchId,patientId,actor.userId])).rows[0];
  if(!row)throw new WorkflowError(404,'Workbench not found.');return row;
}
export async function currentWorkbench(tx:Tx,actor:Actor,patientId:string,payload:WorkbenchPayload) {
  const sources:CareSource[]=[];
  for(const ref of payload.sources){const source=await careSource(tx,actor,patientId,ref);if(source.hash!==ref.hash)throw new WorkflowError(409,'A source changed. Reopen and re-link it, then review affected rows and drafts.');sources.push(source);}
  const library=await linkedLibrary(tx,payload.library);validateWorkbench(payload,sources,library);return {sources,library};
}
export async function workbenchAudit(tx:Tx,actor:Actor,patientId:string,recordId:string,operation:string) {
  const action=operation==='selected_packet_shared'?'disclose':operation==='unsigned_draft_exported'?'export':'update';
  await tx.query("INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id,new_values) VALUES($1,$1,$5,'clinical_workbenches',$2,$3,$4::jsonb)",[actor.userId,recordId,patientId,JSON.stringify({operation}),action]);
}
export async function workbenchAction(actor:Actor,action:string,raw:unknown):Promise<unknown> {
  if(action==='list') {
    const body=parse(z.object({patientId:id,cursor:id.optional()}).strict(),raw);
    return practiceTransaction(actor,async tx=>{await chart(tx,actor,body.patientId);
      const rows=(await tx.query("SELECT id,version,CASE WHEN public.workbench_available(id) THEN title ELSE 'Workbench with unavailable source' END AS title FROM public.clinical_workbenches WHERE physician_id=$1 AND patient_id=$2 AND ($3::uuid IS NULL OR id>$3) ORDER BY id LIMIT 21",[actor.userId,body.patientId,body.cursor??null])).rows;
      return {items:rows.slice(0,20),nextCursor:rows.length>20?rows[19]!.id:null};});
  }
  const scope=z.object({id,patientId:id});
  if(action==='export-draft'||action==='editor-draft'){
    const body=parse(scope.extend({version:z.number().int().positive(),documentId:id,candidateHash:z.string().length(64),confirmed:z.literal(true),patientIdentityHash:z.string().length(64).optional(),kind:z.enum(['note','referral','instructions']).optional()}).strict(),raw);
    return practiceTransaction(actor,async tx=>{
      const item=await ownedWorkbench(tx,actor,body.patientId,body.id);await currentWorkbench(tx,actor,body.patientId,item.payload);
      if(action==='editor-draft'){
        if(!body.patientIdentityHash||!body.kind||item.payload.documents.find(d=>d.id===body.documentId)?.kind!==body.kind)throw new WorkflowError(409,'Check the destination editor and patient.');
        await confirmedPatientIdentity(tx,actor,body.patientId,body.patientIdentityHash);
      }
      const candidate=documentCandidates(item.payload)[body.documentId];
      if(item.version!==body.version||!candidate||candidate.hash!==body.candidateHash||item.prepared[body.documentId]?.hash!==candidate.hash||item.approvals[body.documentId]!==candidate.hash)throw new WorkflowError(409,'Apply and review this exact saved draft before exporting.');
      if(action==='editor-draft'&&candidate.text.length>(body.kind==='instructions'?30000:100000))throw new WorkflowError(413,'This draft is too long for the destination editor. Shorten the linked draft and review it again. Nothing was truncated or inserted.');
      await workbenchAudit(tx,actor,body.patientId,body.id,action==='editor-draft'?'unsigned_editor_preview':'unsigned_draft_exported');return {text:candidate.text,unsigned:true};
    });
  }
  if(action==='read'||action==='history') {
    const body=parse(scope.extend({before:z.number().int().positive().optional()}).strict(),raw);
    return practiceTransaction(actor,async tx=>{
      const item=await ownedWorkbench(tx,actor,body.patientId,body.id),sources:CareSource[]=[],stale:string[]=[];
      let unavailable=!(await tx.query('SELECT public.workbench_available($1) AS ok',[body.id])).rows[0]?.ok;
      for(const ref of item.payload.sources){try{const s=await careSource(tx,actor,body.patientId,ref);sources.push(s);if(s.hash!==ref.hash)stale.push(ref.id);}catch(error){if(!(error instanceof WorkflowError))throw error;unavailable=true;}}
      await workbenchAudit(tx,actor,body.patientId,body.id,action);
      if(unavailable)return {item:null,sources:[],stale:[],unavailable:true,history:[],before:null};
      const library=await linkedLibrary(tx,item.payload.library);
      const recipe=library.find(l=>l.id===item.payload.recipeId);
      const history=action==='history'?(await tx.query('SELECT id,version,operation,created_at,CASE WHEN public.workbench_version_available(workbench_id,version) THEN snapshot ELSE NULL END AS snapshot,NOT public.workbench_version_available(workbench_id,version) AS withheld FROM public.workbench_versions WHERE workbench_id=$1 AND physician_id=$2 AND ($3::int IS NULL OR version<$3) ORDER BY version DESC LIMIT 21',[body.id,actor.userId,body.before??null])).rows:[];
      return {item:{...item,approvals:stale.length?{}:item.approvals},sources,stale,unavailable:false,library,candidates:documentCandidates(item.payload),
        recipeSteps:recipe?.content.steps.map((step,index)=>({step,index,reviewed:!stale.length&&item.approvals[`step:${index}`]===stepHash(item.payload,index),blockers:stepBlockers(item.payload,recipe,index,item.prepared,item.approvals)}))??[],
        history:history.slice(0,20),before:history.length>20?history[19]!.version:null};
    });
  }
  const base={version:z.number().int().nonnegative(),mutationId:id,patientIdentityHash:z.string().length(64),confirmed:z.literal(true)};
  const body=action==='save'?parse(scope.extend({...base,title:z.string().trim().min(1).max(180),payload:workbenchPayload}).strict(),raw)
    :parse(scope.extend({...base,documentId:id.optional(),candidateHash:z.string().length(64).optional(),step:z.number().int().min(0).max(3).optional()}).strict(),raw);
  if(!['save','apply','approve','review-step'].includes(action))throw new WorkflowError(400,'Unknown workbench action.');
  return practiceTransaction(actor,async tx=>{
    await chart(tx,actor,body.patientId);await confirmedPatientIdentity(tx,actor,body.patientId,body.patientIdentityHash);
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`workbench:${body.id}`]);
    const hash=digest({action,body}),replay=(await tx.query('SELECT request_hash,version,workbench_id FROM public.workbench_versions WHERE id=$1 AND physician_id=$2',[body.mutationId,actor.userId])).rows[0];
    if(replay){if(replay.request_hash!==hash)throw new WorkflowError(409,'This retry ID names different content.');return {id:replay.workbench_id,version:replay.version};}
    const old=(await tx.query<Workbench>('SELECT * FROM public.clinical_workbenches WHERE id=$1 AND physician_id=$2 FOR UPDATE',[body.id,actor.userId])).rows[0];
    if((old?.version??0)!==body.version||(old&&old.patient_id!==body.patientId)||(!old&&action!=='save'))throw new WorkflowError(409,'Workbench changed. Reload before editing.');
    const payload='payload' in body?body.payload:old!.payload;
    if(old&&(old.payload.sources.some(s=>!payload.sources.some(n=>n.id===s.id&&n.kind===s.kind))||old.payload.library.some(s=>!payload.library.some(n=>n.id===s.id))))throw new WorkflowError(409,'Retain linked sources and library versions. Start a separate workbench for unrelated material.');
    const {library}=await currentWorkbench(tx,actor,body.patientId,payload);
    // Maps while editing: document ids come from the payload the user saved, and a
    // Map treats every key as data rather than a possible prototype write.
    const prepared=new Map<string,Prepared>(Object.entries(old?.prepared??{}));
    const approvals=new Map<string,string>(action==='save'?[]:Object.entries(old?.approvals??{}));
    if(!('payload' in body)){
      if(action==='review-step'){
        const recipe=library.find(l=>l.id===payload.recipeId);if(!recipe||body.step===undefined)throw new WorkflowError(400,'Select a recipe step.');
        const blockers=stepBlockers(payload,recipe,body.step,Object.fromEntries(prepared),Object.fromEntries(approvals));if(blockers.length)throw new WorkflowError(409,blockers.join(' '));
        approvals.set(`step:${body.step}`,stepHash(payload,body.step));
      }else{
        const document=typeof body.documentId==='string'?payload.documents.find(d=>d.id===body.documentId):undefined;
        const candidate=document?documentCandidates(payload)[document.id]:undefined;
        if(!document||!candidate||candidate.hash!==body.candidateHash)throw new WorkflowError(409,'Preview the current candidate before applying or reviewing it.');
        if(action==='apply'){
          prepared.set(document.id,candidate);approvals.delete(document.id);
          // Reapplying even identical wording revokes that document's review;
          // an earlier recipe completion must not bypass the new review gate.
          for(const key of [...approvals.keys()])if(key.startsWith('step:'))approvals.delete(key);
        }
        else{if(prepared.get(document.id)?.hash!==candidate.hash)throw new WorkflowError(409,'Apply the proposed changes first.');approvals.set(document.id,candidate.hash);}
      }
    }
    // Deleted draft IDs cannot reappear through stale prepared copies.
    for(const key of [...prepared.keys()])if(!payload.documents.some(d=>d.id===key))prepared.delete(key);
    const stamps=[];for(const ref of payload.sources)stamps.push({...ref,stamp:(await tx.query('SELECT public.care_source_stamp($1,$2) AS stamp',[ref.kind,ref.id])).rows[0]?.stamp});
    await writing(tx);
    const title='title' in body?body.title:old!.title;
    await tx.query(`INSERT INTO public.clinical_workbenches(id,physician_id,patient_id,title,payload,prepared,approvals,source_stamps) VALUES($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8::jsonb)
      ON CONFLICT(id) DO UPDATE SET title=$4,payload=$5::jsonb,prepared=$6::jsonb,approvals=$7::jsonb,source_stamps=$8::jsonb,version=clinical_workbenches.version+1,updated_at=now()`,[body.id,actor.userId,body.patientId,title,JSON.stringify(payload),JSON.stringify(Object.fromEntries(prepared)),JSON.stringify(Object.fromEntries(approvals)),JSON.stringify(stamps)]);
    await tx.query('INSERT INTO public.workbench_versions(id,workbench_id,physician_id,patient_id,version,operation,snapshot,request_hash) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8)',[body.mutationId,body.id,actor.userId,body.patientId,body.version+1,action,JSON.stringify({title,payload,prepared:Object.fromEntries(prepared),approvals:Object.fromEntries(approvals)}),hash]);
    await workbenchAudit(tx,actor,body.patientId,body.id,action);return {id:body.id,version:body.version+1};
  });
}
