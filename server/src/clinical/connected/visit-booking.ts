import { z } from 'zod';
import { withActor, type Actor } from '../../db.js';
import { calendarDay } from './daily-shared.js';
import {callbackHistory,latestCallbackJoin} from './booking-callback-data.js';
import {bookingIssueInput,latestIssueReviewJoin,recordBookingIssueReview} from './booking-issue-review.js';
import { audit, chart, id, parse, WorkflowError, type Tx } from './shared.js';

export const bookingJoin = `LEFT JOIN LATERAL (SELECT revision,appointment_id FROM private.visit_booking_links
  WHERE request_id=r.id ORDER BY revision DESC LIMIT 1) link ON true
  LEFT JOIN public.appointments a ON a.id=link.appointment_id AND a.patient_id=r.patient_id AND a.physician_id=r.physician_id`;
export const bookingState = `CASE WHEN r.withdrawn_at IS NOT NULL THEN 'withdrawn' WHEN link.revision IS NULL THEN 'requested'
  WHEN a.id IS NULL OR a.status IN ('cancelled','no-show') THEN 'rebook' ELSE 'booked' END`;
export const noDirective = `NOT EXISTS(SELECT 1 FROM public.consent_directives d WHERE d.physician_id=r.physician_id
  AND d.patient_id=r.patient_id AND d.effective_on<=public.clinic_today() AND (d.withdrawn_on IS NULL OR d.withdrawn_on>public.clinic_today()))`;

export async function signedChartNote(tx:Tx,actor:Actor,patientId:string,noteId:string) {
  await chart(tx,actor,patientId);
  const note=(await tx.query<{visit_day:string}>(`SELECT (coalesce(a.scheduled_at,n.created_at) AT TIME ZONE current_setting('app.clinic_time_zone'))::date::text AS visit_day
    FROM public.patient_notes n LEFT JOIN public.appointments a ON a.id=n.appointment_id AND a.patient_id=n.patient_id AND a.physician_id=n.physician_id
    WHERE n.id=$1 AND n.patient_id=$2 AND n.physician_id=$3 AND n.signed_at IS NOT NULL FOR SHARE OF n`,[noteId,patientId,actor.userId])).rows[0];
  if(!note)throw new WorkflowError(404,'Signed note not found on this chart.');
  return note;
}
const scope=z.object({noteId:id,patientId:id}).strict();
const send=scope.extend({id,practiceId:id,fromDay:calendarDay,throughDay:calendarDay,confirmed:z.literal(true)}).strict();
export async function visitBookingAction(actor:Actor,action:string,raw:unknown){
  if(action==='review-issue'){
    const b=parse(bookingIssueInput,raw);
    return withActor(actor,async tx=>{
      await signedChartNote(tx,actor,b.patientId,b.noteId);
      return recordBookingIssueReview(tx,actor,b);
    });
  }
  if(action==='history'){
    const b=parse(z.object({requestId:id,before:z.number().int().positive().optional()}).strict(),raw);
    return withActor(actor,async tx=>{
      const r=(await tx.query('SELECT patient_id FROM private.visit_booking_requests WHERE id=$1 AND physician_id=$2',[b.requestId,actor.userId])).rows[0];
      if(!r)throw new WorkflowError(404,'Request not found.');
      await chart(tx,actor,r.patient_id);
      await tx.query("INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id) VALUES($1,$1,'view','booking_callbacks',$2,$3)",[actor.userId,b.requestId,r.patient_id]);
      return callbackHistory(tx,b.requestId,b.before);
    });
  }
  if(action==='mine'){
    const b=parse(z.object({booked:z.boolean(),cursor:z.object({day:calendarDay,id}).strict().optional()}).strict(),raw);
    return withActor(actor,async tx=>{
      const {rows}=await tx.query(`SELECT r.id,r.patient_id AS "patientId",r.note_id AS "noteId",p.first_name||' '||p.last_name AS "patientName",
        r.from_day::text AS "fromDay",r.through_day::text AS "throughDay",${bookingState} AS state,a.scheduled_at AS "scheduledAt",a.status AS "appointmentStatus",issue.summary AS "issueReview",cb.summary AS "lastCallback",coalesce(link.revision,0) AS revision
        FROM private.visit_booking_requests r JOIN public.patients p ON p.id=r.patient_id AND p.physician_id=r.physician_id AND p.archived_at IS NULL
        ${bookingJoin} ${latestCallbackJoin} ${latestIssueReviewJoin} WHERE r.physician_id=$1 AND r.withdrawn_at IS NULL AND (((${bookingState})='booked')=$2)
        AND ($3::date IS NULL OR (r.through_day,r.id)>($3::date,$4::uuid)) ORDER BY r.through_day,r.id LIMIT 26`,
        [actor.userId,b.booked,b.cursor?.day??null,b.cursor?.id??null]);
      return {items:rows.slice(0,25),next:rows.length>25?{day:rows[24].throughDay,id:rows[24].id}:null};
    });
  }
  if(!['list','send','withdraw'].includes(action))throw new WorkflowError(400,'Unknown scheduling request.');
  const create=action==='send'?parse(send,raw):null;
  const withdraw=action==='withdraw'?parse(scope.extend({id,confirmed:z.literal(true)}).strict(),raw):null;
  const b=create??withdraw??parse(scope,raw);
  return withActor(actor,async tx=>{
    const note=await signedChartNote(tx,actor,b.patientId,b.noteId);
    if(create){
      const v=create;
      if(v.throughDay<v.fromDay)throw new WorkflowError(400,'Check the requested booking window.');
      if(!(await tx.query(`SELECT private.my_booking_desk($1) AND $2::date>=public.clinic_today()
        AND NOT EXISTS(SELECT 1 FROM public.consent_directives WHERE patient_id=$3 AND physician_id=$4
        AND effective_on<=public.clinic_today() AND (withdrawn_on IS NULL OR withdrawn_on>public.clinic_today())) AS ok`,
        [v.practiceId,v.throughDay,b.patientId,actor.userId])).rows[0].ok)throw new WorkflowError(409,'Check the booking window, clinic permission and consent before sharing.');
      const inserted=await tx.query(`INSERT INTO private.visit_booking_requests(id,physician_id,patient_id,practice_id,note_id,from_day,through_day)
        VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,[v.id,actor.userId,v.patientId,v.practiceId,v.noteId,v.fromDay,v.throughDay]);
      const same=(await tx.query(`SELECT 1 FROM private.visit_booking_requests WHERE id=$1 AND physician_id=$2 AND patient_id=$3
        AND practice_id=$4 AND note_id=$5 AND from_day=$6 AND through_day=$7 AND withdrawn_at IS NULL`,[v.id,actor.userId,v.patientId,v.practiceId,v.noteId,v.fromDay,v.throughDay])).rowCount;
      if(!same)throw new WorkflowError(409,'Another request already exists. Refresh its booking status.');
      if(inserted.rowCount)await audit(tx,actor,b.patientId,'visit_booking_sent',v.id);
    }
    if(withdraw){
      const changed=await tx.query(`UPDATE private.visit_booking_requests SET withdrawn_at=now()
        WHERE id=$1 AND patient_id=$2 AND physician_id=$3 AND note_id=$4 AND withdrawn_at IS NULL`,[withdraw.id,b.patientId,actor.userId,b.noteId]);
      if(changed.rowCount)await audit(tx,actor,b.patientId,'visit_booking_withdrawn',withdraw.id);
    }
    const {rows}=await tx.query(`SELECT r.id,r.from_day::text AS "fromDay",r.through_day::text AS "throughDay",${bookingState} AS state,
      a.scheduled_at AS "scheduledAt",a.status AS "appointmentStatus",issue.summary AS "issueReview",cb.summary AS "lastCallback",coalesce(link.revision,0) AS revision FROM private.visit_booking_requests r ${bookingJoin} ${latestCallbackJoin} ${latestIssueReviewJoin}
      WHERE r.physician_id=$1 AND r.patient_id=$2 AND r.note_id=$3 ORDER BY r.created_at DESC LIMIT 20`,[actor.userId,b.patientId,b.noteId]);
    return {items:rows,visitDay:note.visit_day};
  });
}
