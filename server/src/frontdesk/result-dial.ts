import { RoutingRefusal } from '../ai/us-routing.js';
import {z} from 'zod';
import {adminPool,type Actor,type Executor} from '../db.js';
import {audit,digest,id,parse,WorkflowError} from '../clinical/connected/shared.js';
import {readResult} from '../clinical/connected/results.js';
import {noDirective} from '../clinical/connected/visit-booking.js';
import {frontDeskTransaction} from './access.js';
import {bridgeXml,dialSettings,patientNumber,ringDesk,type Settings} from './clinic-dial-provider.js';
import {dispatchReservedCall} from './clinic-dial-dispatch.js';
const scope=z.object({id,patientId:id,sourceHash:z.string().length(64)}).strict();
const start=scope.extend({attemptId:id,confirmed:z.literal(true),contactHash:z.string().length(64)}).strict();
const refuse=()=>new WorkflowError(409,'Clinic callback unavailable. Verify the result, clinic, contact permission and preferred number.');
async function contact(tx:Executor,actor:Actor,s:Settings,b:z.infer<typeof scope>){
  const practice = (await tx.query('SELECT country FROM public.practices WHERE id=$1',[s.practice])).rows[0];
  if (!practice || practice.country === 'US') throw new RoutingRefusal('click-to-call','Twilio','Keep CLINIC_DIAL_ENABLED=false for the US pilot.');
  const row=(await tx.query(`SELECT r.version,r.source_hash,r.source_id,r.source_kind,p.first_name,p.last_name,p.date_of_birth::text AS dob,p.phone,p.preferred_contact_method
    FROM public.result_followthrough r JOIN public.patients p ON p.id=r.patient_id AND p.physician_id=r.physician_id AND p.archived_at IS NULL
    JOIN public.practice_members m ON m.practice_id=$4 AND m.user_id=r.physician_id AND m.is_active AND m.role IN ('owner','admin','provider')
    JOIN public.users u ON u.id=m.user_id AND u.is_active
    WHERE r.id=$1 AND r.patient_id=$2 AND r.physician_id=$3 AND r.state<>'received' AND ${noDirective}
    AND NOT EXISTS(SELECT 1 FROM public.practice_members other WHERE other.user_id=m.user_id AND other.is_active AND other.practice_id<>m.practice_id)
    FOR UPDATE OF r FOR SHARE OF p,m,u`,[b.id,b.patientId,actor.userId,s.practice])).rows[0];
  if(!row||row.source_hash!==b.sourceHash)throw refuse();
  const source=await readResult(tx,actor,b.patientId,row.source_kind,row.source_id);
  const number=patientNumber(row.phone);
  if(source.hash!==b.sourceHash||!row.dob||!number||number===s.from||number===s.desk||row.preferred_contact_method&&!/^(phone|telephone|call)$/i.test(row.preferred_contact_method))throw refuse();
  return {name:row.first_name+' '+row.last_name,birthDate:row.dob,number,revision:row.version,
    contactHash:digest([actor.userId,b,row.version,row.first_name,row.last_name,row.dob,number,row.preferred_contact_method,s.practice,s.from,s.desk,s.account])};
}
export async function resultDial(actor:Actor,action:string,raw:unknown,s=dialSettings(),ring=ringDesk){
  if(action!=='preview'&&action!=='start')throw new WorkflowError(400,'Unknown result dial action.');
  const create=action==='start'?parse(start,raw):null,b=create?{id:create.id,patientId:create.patientId,sourceHash:create.sourceHash}:parse(scope,raw);
  if(!s){if(create)throw refuse();return {enabled:false};}
  const prepared=await frontDeskTransaction(actor.userId,async tx=>{
    const c=await contact(tx,actor,s,b);
    if(!create){await audit(tx,actor,b.patientId,'result_dial_preview',b.id);return {ready:{enabled:true,from:s.from,...c}};}
    if(c.contactHash!==create.contactHash)throw refuse();
    const old=(await tx.query('SELECT result_id,actor_id,contact_hash,state,requested_at FROM private.clinic_dial_attempts WHERE id=$1',[create.attemptId])).rows[0];
    if(old){if(old.result_id!==b.id||old.actor_id!==actor.userId||old.contact_hash!==c.contactHash)throw refuse();return {ready:{state:old.state,requestedAt:old.requested_at}};}
    if((await tx.query("SELECT 1 FROM private.clinic_dial_attempts WHERE result_id=$1 AND requested_at>now()-interval '5 minutes'",[b.id])).rowCount)throw refuse();
    const inserted=await tx.query('INSERT INTO private.clinic_dial_attempts(id,result_id,actor_id,revision,contact_hash) VALUES($1,$2,$3,$4,$5) RETURNING requested_at',[create.attemptId,b.id,actor.userId,c.revision,c.contactHash]);
    await audit(tx,actor,b.patientId,'result_dial_requested',b.id);
    return {at:inserted.rows[0].requested_at as Date};
  });
  return prepared.ready??dispatchReservedCall(s,create!.attemptId,prepared.at!,ring);
}
export async function connectResultCall(attempt:string,s:Settings,sid:string){
  const a=(await adminPool.query(`SELECT a.result_id,a.contact_hash,a.actor_id,r.source_hash,r.patient_id FROM private.clinic_dial_attempts a
    JOIN public.result_followthrough r ON r.id=a.result_id AND r.physician_id=a.actor_id
    WHERE a.id=$1 AND a.provider_sid=$2 AND a.state='desk_requested' AND a.requested_at>now()-interval '90 seconds'`,[attempt,sid])).rows[0];
  if(!a)throw refuse();
  return frontDeskTransaction(a.actor_id,async tx=>{
    const actor={userId:a.actor_id,email:''};
    const c=await contact(tx,actor,s,{id:a.result_id,patientId:a.patient_id,sourceHash:a.source_hash});
    if(c.contactHash!==a.contact_hash||!(await tx.query("UPDATE private.clinic_dial_attempts SET state='bridge_requested' WHERE id=$1 AND provider_sid=$2 AND state='desk_requested' AND requested_at>now()-interval '90 seconds' RETURNING id",[attempt,sid])).rowCount)throw refuse();
    await audit(tx,actor,a.patient_id,'result_dial_bridge',a.result_id);return bridgeXml(s,c.number);
  });
}
