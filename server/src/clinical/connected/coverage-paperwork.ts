import {z} from 'zod';
import {withActor,type Actor} from '../../db.js';
import {chart,digest,id,parse,WorkflowError} from './shared.js';

const refs=z.array(z.object({id,hash:z.string().regex(/^[a-f0-9]{64}$/)}).strict()).max(50)
  .refine(rows=>new Set(rows.map(r=>r.id)).size===rows.length);
type Rx={id:string;medication_name:string;dosage:string;frequency:string;duration:string|null;recorded_on:string};
const columns="id,medication_name,dosage,frequency,duration,(created_at AT TIME ZONE current_setting('app.clinic_time_zone'))::date::text AS recorded_on";
export async function coveragePaperworkAction(actor:Actor,action:string,raw:unknown){
  if(action!=='sources'&&action!=='verify')throw new WorkflowError(400,'Unknown coverage worksheet action.');
  const body=action==='sources'?parse(z.object({patientId:id,page:z.number().int().min(0).max(10000)}).strict(),raw)
    :parse(z.object({patientId:id,sources:refs}).strict(),raw);
  return withActor(actor,async tx=>{
    await chart(tx,actor,body.patientId);
    // Same inclusive start/exclusive withdrawal day as privacyRules.isDirectiveActive.
    // The worksheet cannot establish that the destination is exempt from a restricted scope.
    if((await tx.query(`SELECT 1 FROM public.consent_directives WHERE physician_id=$1 AND patient_id=$2
      AND effective_on<=public.clinic_today() AND (withdrawn_on IS NULL OR withdrawn_on>public.clinic_today()) LIMIT 1`,[actor.userId,body.patientId])).rowCount)
      throw new WorkflowError(409,'Check the active consent directive before preparing paperwork.');
    const read=`SELECT ${columns} FROM public.prescriptions WHERE physician_id=$1 AND patient_id=$2`;
    if('page' in body){
      const rows=(await tx.query<Rx>(read+' ORDER BY created_at DESC,id OFFSET $3 LIMIT 16',[actor.userId,body.patientId,body.page*15])).rows;
      return {items:rows.slice(0,15).map(r=>({...r,hash:digest(r)})),more:rows.length>15};
    }
    const current=(await tx.query<Rx>(read+' AND id=ANY($3::uuid[])',[actor.userId,body.patientId,body.sources.map(r=>r.id)])).rows;
    if(body.sources.some(ref=>!current.some(r=>r.id===ref.id&&digest(r)===ref.hash)))throw new WorkflowError(409,'A selected prescription changed or is unavailable. Reselect the current source.');
    return {verified:true};
  },{repeatableRead:true});
}
