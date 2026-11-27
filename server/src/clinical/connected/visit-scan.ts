import {z} from 'zod';
import {withActor,type Actor} from '../../db.js';
import {extractDocument,DocumentTextError} from '../../documents/extract.js';
import {audit,confirmedPatientIdentity,id,parse,patientIdentity,patientIdentityHash,WorkflowError} from './shared.js';
// Fits the existing 10 MB JSON envelope, including base64 overhead.
const maxBytes=6*1024*1024,maxEncoded=4*Math.ceil(maxBytes/3);
const scope=z.object({patientId:id}).strict();
const verify=scope.extend({identityHash:z.string().length(64),confirmed:z.literal(true)}).strict();
const extract=verify.extend({language:z.enum(['en','fr','es','pt','zh','ja','it']),base64:z.string().min(4).max(maxEncoded)}).strict();
const active=new Set<string>();
export async function visitScanAction(actor:Actor,action:string,raw:unknown,recognize=extractDocument){
  if(action==='prepare'){
    const b=parse(scope,raw);return withActor(actor,async tx=>{const patient=await patientIdentity(tx,actor,b.patientId);return {patient,identityHash:patientIdentityHash(patient)};});
  }
  if(action==='verify'){
    const b=parse(verify,raw);return withActor(actor,async tx=>{await confirmedPatientIdentity(tx,actor,b.patientId,b.identityHash);return {patientId:b.patientId};});
  }
  if(action!=='extract')throw new WorkflowError(400,'Unknown scan action.');
  const b=parse(extract,raw);
  if(active.has(actor.userId)||active.size>=2)throw new WorkflowError(429,'Scan review is busy. Try again shortly.');
  active.add(actor.userId);
  try{
    await withActor(actor,async tx=>{await confirmedPatientIdentity(tx,actor,b.patientId,b.identityHash);await audit(tx,actor,b.patientId,'daily_visit_scan_requested',b.patientId);});
    const bytes=Buffer.from(b.base64,'base64');
    if(!bytes.length||bytes.length>maxBytes||bytes.toString('base64')!==b.base64)throw new WorkflowError(400,'Invalid scan bytes.');
    // The bounded native extractor uses private temporary files; no permanent
    // document, object storage, external model, patient note or medication write.
    const pages=await recognize(bytes,b.language,undefined,true);
    await withActor(actor,tx=>confirmedPatientIdentity(tx,actor,b.patientId,b.identityHash));
    return {patientId:b.patientId,pages};
  }catch(e){if(e instanceof DocumentTextError)throw new WorkflowError(e.status,e.message);throw e;}
  finally{active.delete(actor.userId);}
}
