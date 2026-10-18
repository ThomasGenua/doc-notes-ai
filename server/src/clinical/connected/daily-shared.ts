import {z} from 'zod';
import type {Actor} from '../../db.js';
import {audit,digest,WorkflowError,type Tx} from './shared.js';
export const calendarDay=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v=>Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v);
export async function replayDaily(tx:Tx,actor:Actor,mutationId:string,request:unknown){
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`daily:${actor.userId}:${mutationId}`]);
  const row=(await tx.query('SELECT request_hash,response FROM public.daily_workflow_events WHERE id=$1 AND physician_id=$2',[mutationId,actor.userId])).rows[0];
  if(!row)return null;
  if(row.request_hash!==digest(request))throw new WorkflowError(409,'This retry names different instructions.');
  return row.response;
}
export async function recordDaily(tx:Tx,actor:Actor,patientId:string,kind:string,recordId:string,mutationId:string,request:unknown,details:unknown,response:unknown){
  await tx.query('INSERT INTO public.daily_workflow_events(id,physician_id,patient_id,kind,record_id,request_hash,details,response) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)',[mutationId,actor.userId,patientId,kind,recordId,digest(request),JSON.stringify(details),JSON.stringify(response)]);
  await audit(tx,actor,patientId,`daily_${kind}`,recordId);return response;
}
