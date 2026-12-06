import { RoutingRefusal } from '../ai/us-routing.js';
import type {Express} from 'express';
import {z} from 'zod';
import {adminPool,type Executor} from '../db.js';
import {limiter} from '../middleware.js';
import {digest} from '../clinical/connected/shared.js';
import {bookingJoin,bookingState,noDirective} from '../clinical/connected/visit-booking.js';
import {confirmFrontDesk,frontDeskTransaction,FrontDeskRefusal,NOT_SHARED} from './access.js';
import {bridgeXml,dialSettings,patientNumber,ringDesk,validateDialWebhook,type Settings} from './clinic-dial-provider.js';
import {connectResultCall} from './result-dial.js';
import {dispatchReservedCall} from './clinic-dial-dispatch.js';

const uuid=z.string().uuid(),scope=z.object({practiceId:uuid,clinicianId:uuid,requestId:uuid,revision:z.number().int().nonnegative()}).strict();
const start=scope.extend({id:uuid,contactHash:z.string().regex(/^[a-f0-9]{64}$/),confirmed:z.literal(true)}).strict();
const stale=()=>new FrontDeskRefusal(409,'dial_changed','Refresh and verify the callback details before calling.');
type Scope=z.infer<typeof scope>;
async function contact(tx:Executor,actor:string,b:Scope,s:Settings){
  const practice = (await tx.query('SELECT country FROM public.practices WHERE id=$1',[s.practice])).rows[0];
  if (!practice || practice.country === 'US') throw new RoutingRefusal('click-to-call','Twilio','Keep CLINIC_DIAL_ENABLED=false for the US pilot.');
  if(b.practiceId!==s.practice)throw NOT_SHARED;
  await confirmFrontDesk(tx,actor,b.practiceId,b.clinicianId);
  const row=(await tx.query(`SELECT p.id,p.first_name,p.last_name,p.date_of_birth::text AS date_of_birth,p.phone,p.preferred_contact_method
    FROM private.visit_booking_requests r JOIN public.patients p ON p.id=r.patient_id AND p.physician_id=r.physician_id
    ${bookingJoin} WHERE r.id=$1 AND r.practice_id=$2 AND r.physician_id=$3 AND p.archived_at IS NULL AND ${noDirective}
    AND (${bookingState}) IN ('requested','rebook') AND coalesce(link.revision,0)=$4
    AND (SELECT c.outcome FROM private.booking_callbacks c WHERE c.request_id=r.id AND c.booking_revision=$4 ORDER BY c.sequence DESC LIMIT 1)
      IS DISTINCT FROM 'declined' FOR UPDATE OF r FOR SHARE OF p`,
    [b.requestId,b.practiceId,b.clinicianId,b.revision])).rows[0];
  if(!row)throw NOT_SHARED;
  const number=patientNumber(row.phone);
  if(!row.date_of_birth||!number||number===s.desk||number===s.from||(row.preferred_contact_method&&!/^(phone|telephone|call)$/i.test(row.preferred_contact_method)))throw stale();
  return {patientId:row.id,name:row.first_name+' '+row.last_name,birthDate:row.date_of_birth,number,contactHash:digest([actor,b.requestId,b.revision,row.id,row.first_name,row.last_name,row.date_of_birth,number,row.preferred_contact_method,s.from,s.desk,s.account])};
}
export async function clinicDial(actor:string,raw:unknown,action:'preview'|'start',s=dialSettings(),ring=ringDesk){
  const create=action==='start'?start.parse(raw):null,b=create??scope.parse(raw);
  if(!s||b.practiceId!==s.practice){if(create)throw stale();return {enabled:false};}
  const prepared=await frontDeskTransaction(actor,async tx=>{
    const c=await contact(tx,actor,b,s);
    if(!create){
      await tx.query("INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id) VALUES($1,$2,'view','clinic_dial_preview',$3,$4)",[b.clinicianId,actor,b.requestId,c.patientId]);
      return {preview:{enabled:true,name:c.name,birthDate:c.birthDate,number:c.number,from:s.from,contactHash:c.contactHash}};
    }
    if(c.contactHash!==create.contactHash)throw stale();
    const existing=(await tx.query('SELECT request_id,actor_id,contact_hash,state,requested_at FROM private.clinic_dial_attempts WHERE id=$1',[create.id])).rows[0];
    if(existing){if(existing.actor_id!==actor||existing.request_id!==b.requestId||existing.contact_hash!==c.contactHash)throw stale();
      return {existing:{state:existing.state,requestedAt:existing.requested_at}};}
    if((await tx.query("SELECT 1 FROM private.clinic_dial_attempts WHERE request_id=$1 AND requested_at>now()-interval '5 minutes'",[b.requestId])).rowCount)throw stale();
    const row=(await tx.query('INSERT INTO private.clinic_dial_attempts(id,request_id,actor_id,revision,contact_hash) VALUES($1,$2,$3,$4,$5) RETURNING requested_at',
      [create.id,b.requestId,actor,b.revision,c.contactHash])).rows[0];
    await tx.query("INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id) VALUES($1,$2,'create','clinic_dial_attempts',$3,$4)",[b.clinicianId,actor,create.id,c.patientId]);
    return {at:row.requested_at as Date};
  });
  if(prepared.preview)return prepared.preview;if(prepared.existing)return prepared.existing;
  return dispatchReservedCall(s,create!.id,prepared.at!,ring);
}
export async function connectClinicCall(id:string,s:Settings,sid:string){
  const a=(await adminPool.query(`SELECT a.actor_id,a.contact_hash,a.revision,a.request_id,r.practice_id,r.physician_id
    FROM private.clinic_dial_attempts a JOIN private.visit_booking_requests r ON r.id=a.request_id
    WHERE a.id=$1 AND a.provider_sid=$2 AND a.state='desk_requested' AND a.requested_at>now()-interval '90 seconds'`,[id,sid])).rows[0];
  if(!a)return connectResultCall(id,s,sid);
  return frontDeskTransaction(a.actor_id,async tx=>{
    const c=await contact(tx,a.actor_id,{practiceId:a.practice_id,clinicianId:a.physician_id,requestId:a.request_id,revision:a.revision},s);
    if(c.contactHash!==a.contact_hash||!(await tx.query("UPDATE private.clinic_dial_attempts SET state='bridge_requested' WHERE id=$1 AND provider_sid=$2 AND state='desk_requested' AND requested_at>now()-interval '90 seconds' RETURNING id",[id,sid])).rowCount)throw stale();
    await tx.query("INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id) VALUES($1,$2,'update','clinic_dial_attempts',$3,$4)",[a.physician_id,a.actor_id,id,c.patientId]);
    return bridgeXml(s,c.number);
  });
}
export function clinicDialRoutes(app:Express){
  app.post('/telephony/clinic-dial/:id/connect',limiter(60,60000),async(req,res)=>{
    res.set('Cache-Control','no-store');const s=dialSettings(),id=String(req.params.id);
    const form=z.record(z.string(),z.string()).safeParse(req.body);
    if(!s||!uuid.safeParse(id).success||!req.is('application/x-www-form-urlencoded')||!form.success||
      !validateDialWebhook(s,id,req.get('x-twilio-signature')??'',form.data))return res.sendStatus(403);
    try{return res.type('text/xml').send(await connectClinicCall(id,s,form.data.CallSid!));}
    catch{return res.type('text/xml').send('<Response><Hangup/></Response>');}
  });
}
