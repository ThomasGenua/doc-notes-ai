import type {Actor} from '../../db.js';
import {chart,digest,WorkflowError,type Tx} from './shared.js';
import {readSources,sourceHash} from './sources.js';
export async function expectedSource(tx:Tx,actor:Actor,patientId:string,kind:'lab'|'document',sourceId:string){
  await chart(tx,actor,patientId);
  if(kind==='document'){
    if(!(await tx.query('SELECT id FROM public.patient_documents WHERE id=$1 AND patient_id=$2 AND physician_id=$3 AND withdrawn_at IS NULL FOR SHARE',[sourceId,patientId,actor.userId])).rowCount)throw new WorkflowError(404,'Active document not found.');
    const sources=await readSources(tx,actor,patientId,[{id:sourceId,kind:'document'}]);return {hash:sourceHash(sources),text:sources[0]!.content};
  }
  const row=(await tx.query('SELECT id,test_name,value,unit,reference_range,test_date,physician_notes FROM public.lab_results WHERE id=$1 AND patient_id=$2 AND physician_id=$3 FOR SHARE',[sourceId,patientId,actor.userId])).rows[0];
  if(!row)throw new WorkflowError(404,'Result not found.');return {hash:digest(row),text:JSON.stringify(row,null,2)};
}
/** Lock source before expectation: the same order used by correction and match. */
export async function verifyMatchedResult(tx:Tx,actor:Actor,patientId:string,expectedId:string,version:number){
  const initial=(await tx.query("SELECT source_kind,source_id FROM public.expected_results WHERE id=$1 AND patient_id=$2 AND physician_id=$3 AND state='matched'",[expectedId,patientId,actor.userId])).rows[0];
  if(!initial)throw new WorkflowError(409,'The expectation is no longer matched. Reload it.');
  const source=await expectedSource(tx,actor,patientId,initial.source_kind,initial.source_id);
  const row=(await tx.query("SELECT * FROM public.expected_results WHERE id=$1 AND patient_id=$2 AND physician_id=$3 AND state='matched' FOR SHARE",[expectedId,patientId,actor.userId])).rows[0];
  if(!row||row.version!==version||row.source_kind!==initial.source_kind||row.source_id!==initial.source_id||row.source_hash!==source.hash)throw new WorkflowError(409,'The matched report changed. Reopen and verify the match before continuing.');
  return row;
}
