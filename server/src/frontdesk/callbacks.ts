import {z} from 'zod';
import type {Executor} from '../db.js';
import {calendarDay} from '../clinical/connected/daily-shared.js';
import {digest} from '../clinical/connected/shared.js';
import {bookingJoin,bookingState,noDirective} from '../clinical/connected/visit-booking.js';
import {callbackHistory} from '../clinical/connected/booking-callback-data.js';
import {confirmFrontDesk,frontDeskTransaction,FrontDeskRefusal,NOT_SHARED} from './access.js';

const id=z.string().uuid();
const scope=z.object({practiceId:id,clinicianId:id,requestId:id}).strict();
const attempt=scope.extend({bookingRevision:z.number().int().nonnegative(),sequence:z.number().int().nonnegative(),mutationId:id,
  calledAt:z.string().datetime({offset:true}),outcome:z.enum(['no_answer','voicemail','callback_requested','declined']),
  ownerId:id.nullable(),nextDay:calendarDay.nullable(),confirmed:z.literal(true)}).strict();
const changed=()=>new FrontDeskRefusal(409,'callback_changed','Refresh the request and check its call history before retrying.');
const invalid=()=>new FrontDeskRefusal(400,'callback_invalid','Check the call time, next attempt date and responsible staff member.');
async function roster(tx:Executor,practice:string) {
  // Same seat ordering used by staffMemberships. Do not disclose other practices' staff.
  // Where the clinic requires two-factor, somebody without it cannot open the desk, so a call is not theirs to be given.
  return (await tx.query<{id:string;name:string}>(`SELECT m.id,coalesce(nullif(trim(p.full_name),''),nullif(trim(u.user_metadata->>'full_name'),''),'Staff '||left(m.id::text,8)) AS name
    FROM (SELECT user_id AS id,row_number() OVER(ORDER BY joined_at,user_id) AS seat FROM public.practice_members
      WHERE practice_id=$1 AND is_active AND role='staff') m JOIN public.practice_staff_subscriptions s ON s.practice_id=$1 AND m.seat<=s.seats
    JOIN public.users u ON u.id=m.id AND u.is_active LEFT JOIN public.profiles p ON p.user_id=m.id
    LEFT JOIN public.practice_front_desk_policy pol ON pol.practice_id=$1
    WHERE NOT coalesce(pol.require_two_factor,false) OR coalesce(p.two_factor_enabled,false) ORDER BY m.seat`,[practice])).rows;
}
export async function deskCallbacks(actor:string,raw:unknown,write:boolean) {
  const input=write?attempt.parse(raw):null;
  const b=input??scope.extend({before:z.number().int().positive().optional()}).parse(raw);
  return frontDeskTransaction(actor,async tx=>{
    await confirmFrontDesk(tx,actor,b.practiceId,b.clinicianId);
    const args=[b.requestId,b.practiceId,b.clinicianId];
    const request=(await tx.query(`SELECT r.id,r.patient_id FROM private.visit_booking_requests r JOIN public.patients p
      ON p.id=r.patient_id AND p.physician_id=r.physician_id AND p.archived_at IS NULL WHERE r.id=$1 AND r.practice_id=$2 AND r.physician_id=$3
      AND r.withdrawn_at IS NULL AND ${noDirective} FOR ${write?'UPDATE':'SHARE'} OF r FOR SHARE OF p`,args)).rows[0];
    if(!request)throw NOT_SHARED;
    const members=await roster(tx,b.practiceId);
    if(!input){
      await tx.query(`INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id)
        VALUES($1,$2,'view','booking_callbacks',$3,$4)`,[b.clinicianId,actor,b.requestId,request.patient_id]);
      return {...await callbackHistory(tx,b.requestId,'before' in b?b.before:undefined),members,self:actor};
    }
    const hash=digest([actor,input]);
    const previous=(await tx.query('SELECT sequence,fingerprint FROM private.booking_callbacks WHERE request_id=$1 AND mutation_id=$2',[b.requestId,input.mutationId])).rows[0];
    if(previous){if(previous.fingerprint!==hash)throw changed();return {sequence:previous.sequence};}
    const state=(await tx.query(`SELECT ${bookingState} AS state,coalesce(link.revision,0) AS rev,
      coalesce(c.sequence,0) AS sequence,($2::timestamptz<=clock_timestamp() AND $2::timestamptz>=date_trunc('minute',r.created_at)
      AND (c.called_at IS NULL OR $2::timestamptz>=c.called_at) AND ($3::date IS NULL OR $3::date>=public.clinic_today())) AS valid
      FROM private.visit_booking_requests r ${bookingJoin} LEFT JOIN LATERAL (SELECT sequence,called_at FROM private.booking_callbacks
      WHERE request_id=r.id ORDER BY sequence DESC LIMIT 1) c ON true WHERE r.id=$1`,[b.requestId,input.calledAt,input.nextDay])).rows[0];
    if(!state||!['requested','rebook'].includes(state.state)||state.rev!==input.bookingRevision||state.sequence!==input.sequence)throw changed();
    if(!state.valid||(input.outcome==='declined'?(input.ownerId!==null||input.nextDay!==null):(!input.ownerId||!input.nextDay)))throw invalid();
    const caller=members.find(m=>m.id===actor),owner=members.find(m=>m.id===input.ownerId);
    if(!caller||input.ownerId&&!owner)throw invalid();
    // Taken again under the lock. A refusal here is about the colleague named, not about the person recording the
    // call: passed on as it is, it told them to turn on their own two-factor, or that they had no seat.
    if(owner&&owner.id!==actor)await confirmFrontDesk(tx,owner.id,b.practiceId,b.clinicianId)
      .catch((error:unknown)=>{throw error instanceof FrontDeskRefusal?invalid():error;});
    await tx.query(`INSERT INTO private.booking_callbacks(request_id,sequence,booking_revision,actor_id,actor_name,called_at,outcome,next_day,owner_id,owner_name,mutation_id,fingerprint)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,[b.requestId,input.sequence+1,state.rev,actor,caller.name,input.calledAt,input.outcome,input.nextDay,input.ownerId,owner?.name??null,input.mutationId,hash]);
    await tx.query(`INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id)
      VALUES($1,$2,'insert','booking_callbacks',$3,$4)`,[b.clinicianId,actor,b.requestId,request.patient_id]);
    return {sequence:input.sequence+1};
  });
}
