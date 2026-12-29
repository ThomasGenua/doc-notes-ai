import {digest} from '../clinical/connected/shared.js';
import {adminPool} from '../db.js';
import {configured,sendClinicText} from './clinic-texts.js';
import {advance,candidatesForTexts,startRun,smsTarget} from './opening-runs.js';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {Executor} from '../db.js';
import {config} from '../config.js';
import {calendarDay} from '../clinical/connected/daily-shared.js';
import {confirmFrontDesk,frontDeskTransaction,FrontDeskRefusal} from './access.js';

const id=z.string().uuid().transform(value=>value.toLowerCase()), scope=z.object({practiceId:id,clinicianId:id});
const patient=scope.extend({patientId:id}).strict(),slot=scope.extend({slotId:id}).strict();
const enrol=patient.extend({mutationId:id,confirmed:z.literal(true),texts:z.string().length(64).optional(),first:calendarDay,last:calendarDay,
  type:z.enum(['new-patient','follow-up','urgent','telehealth','phone','annual-physical']),minutes:z.number().int().min(5).max(240),part:z.enum(['any','morning','afternoon'])}).strict();
const conflict=(message:string):never=>{throw new FrontDeskRefusal(409,'offer_changed',message);};
type Scope=z.infer<typeof scope>;
async function audit(tx:Executor,staff:string,b:Scope,action:string,record:string){
  await tx.query("INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,new_values) VALUES($1,$2,$3,'appointment_waitlist',$4,$5::jsonb)",
    [b.clinicianId,staff,['preference','board'].includes(action)?'view':'update',record,JSON.stringify({front_desk_action:action,practice_id:b.practiceId})]);
}
const ledger='private.short_notice_entries', offers='private.short_notice_offers';
const join=`FROM ${ledger} e JOIN public.appointment_waitlist w ON w.id=e.waitlist_id AND w.physician_id=e.clinician_id AND w.patient_id=e.patient_id
  JOIN public.patients p ON p.id=e.patient_id AND p.physician_id=e.clinician_id AND p.archived_at IS NULL`;
const eligible=`e.practice_id=$1 AND e.clinician_id=$2 AND e.ended_at IS NULL AND w.status='waiting' AND nullif(trim(p.phone),'') IS NOT NULL
  AND e.patient_id IS DISTINCT FROM $3::uuid AND e.visit_type=$4 AND e.minutes=$5
  AND ($6::timestamptz AT TIME ZONE $7)::date BETWEEN e.first_day AND e.last_day
  AND (e.day_part='any' OR e.day_part=CASE WHEN extract(hour FROM $6::timestamptz AT TIME ZONE $7)<12 THEN 'morning' ELSE 'afternoon' END)
  AND NOT EXISTS(SELECT 1 FROM public.appointments a WHERE a.patient_id=e.patient_id AND a.physician_id=e.clinician_id AND a.status NOT IN ('cancelled','no-show')
    AND a.scheduled_at<$6::timestamptz+make_interval(mins=>$5) AND a.scheduled_at+make_interval(mins=>a.duration_minutes)>$6::timestamptz)`;

export async function cancellationAction(staff:string,action:string,raw:unknown,tick?:Date){
  const b=scope.parse(raw);
  return frontDeskTransaction(staff,async tx=>{
    await confirmFrontDesk(tx,staff,b.practiceId,b.clinicianId);
    // Same lock used by every appointment write; re-read state after any wait.
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1::uuid::text,0))',[b.clinicianId]);
    await tx.query(`UPDATE ${offers} SET outcome='expired',recorded_at=clock_timestamp() WHERE clinician_id=$1 AND outcome='calling' AND expires_at<=clock_timestamp()`,[b.clinicianId]);
    if(['preference','enrol','withdraw'].includes(action)){
      const who=patient.parse({practiceId:b.practiceId,clinicianId:b.clinicianId,patientId:(raw as {patientId?:unknown}).patientId});
      const chart=(await tx.query('SELECT id,first_name,last_name,phone,date_of_birth,preferred_contact_method FROM public.patients WHERE id=$1 AND physician_id=$2 AND archived_at IS NULL FOR SHARE',[who.patientId,b.clinicianId])).rows[0];
      if(!chart)throw new FrontDeskRefusal(404,'not_found','Patient not on this schedule.');
      await audit(tx,staff,b,action,who.patientId);
      const current=(await tx.query(`SELECT e.id,e.waitlist_id,e.last_day::text,e.first_day::text,e.minutes,e.visit_type,e.day_part
        FROM ${ledger} e WHERE e.practice_id=$1 AND e.clinician_id=$2 AND e.patient_id=$3 AND e.waitlist_id IS NOT NULL AND e.ended_at IS NULL FOR UPDATE`,[b.practiceId,b.clinicianId,who.patientId])).rows[0];
      const target = smsTarget(b.practiceId, chart.phone);
      const sms =
        target &&
        chart.date_of_birth &&
        ['phone', 'sms', 'telephone', 'text'].includes(chart.preferred_contact_method?.toLowerCase()) &&
        (
          await tx.query(
            `SELECT FROM public.practices WHERE id=$1 AND country='CA' AND NOT EXISTS(
         SELECT FROM public.consent_directives d WHERE d.physician_id=$2 AND d.patient_id=$3 AND d.effective_on<=public.clinic_today() AND (d.withdrawn_on IS NULL OR d.withdrawn_on>public.clinic_today()))`,
            [b.practiceId, b.clinicianId, who.patientId],
          )
        ).rowCount
          ? {
              snapshot: digest([target, chart.id, chart.first_name, chart.last_name, chart.date_of_birth]),
              ending: chart.phone.replace(/\D/g, '').slice(-4),
            }
          : undefined;
      if (action === 'preference') {
        patient.parse(raw);
        return {
          ...(sms ? { sms } : {}),
          entry: current
            ? { id: current.id, until: current.last_day, minutes: current.minutes, type: current.visit_type }
            : null,
        };
      }
      if(action==='withdraw'){
        const v=patient.extend({entryId:id,confirmed:z.literal(true)}).strict().parse(raw);
        if(current?.id!==v.entryId)return conflict('The opt-in has changed. Reload before withdrawing.');
        await tx.query(`UPDATE ${ledger} SET ended_at=now() WHERE id=$1`,[v.entryId]);
        await tx.query("UPDATE public.appointment_waitlist SET status='cancelled' WHERE id=$1",[current.waitlist_id]);
        await tx.query(`UPDATE ${offers} SET outcome='released',recorded_at=now() WHERE entry_id=$1 AND outcome='calling'`,[v.entryId]);
        return {saved:true};
      }
      const v=enrol.parse(raw);
      if(v.texts&&v.texts!==sms?.snapshot)return conflict('Check the current phone and verify text consent again.');
      if(current?.id===v.mutationId&&current.minutes===v.minutes&&current.first_day===v.first&&current.last_day===v.last&&current.visit_type===v.type&&current.day_part===v.part)return {saved:true};
      if(current)return conflict('An opt-in already exists. Withdraw it before replacing preferences.');
      if(!chart.phone?.trim())return conflict('A callback number is required.');
      const valid=(await tx.query('SELECT $1::date>=public.clinic_today() AND $2::date BETWEEN $1::date AND public.clinic_today()+730 AS valid',[v.first,v.last])).rows[0]?.valid;
      if(!valid)return conflict('Choose a current or future availability window no more than two years ahead.');
      if((await tx.query(`SELECT 1 FROM ${ledger} WHERE id=$1`,[v.mutationId])).rowCount)return conflict('This opt-in was previously recorded. Refresh before continuing.');
      const w=(await tx.query(`INSERT INTO public.appointment_waitlist(physician_id,patient_id,patient_name,preferred_date_start,preferred_date_end,appointment_type,preferred_time,status)
        VALUES($1,$2,$3,$4,$5,$6,$7,'waiting') RETURNING id`,[b.clinicianId,chart.id,chart.first_name+' '+chart.last_name,v.first,v.last,v.type,v.part])).rows[0]!;
      await tx.query(`INSERT INTO ${ledger}(id,waitlist_id,practice_id,clinician_id,patient_id,enrolled_by,visit_type,minutes,first_day,last_day,day_part)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,[v.mutationId,w.id,b.practiceId,b.clinicianId,chart.id,staff,v.type,v.minutes,v.first,v.last,v.part]);
      if (v.texts) {
        if (!target) return conflict('Clinic texts are unavailable for this number.');
        await tx.query('UPDATE private.short_notice_entries SET sms_recipient=$2 WHERE id=$1', [
          v.mutationId,
          target,
        ]);
      }
      return {saved:true};
    }
    const v=action==='sequence'?{kind:'board' as const,...slot.extend({entries:z.array(id).min(1).max(25),confirmed:z.literal(true)}).strict().parse(raw)}:
      action==='pause'||tick?{kind:'board' as const,...slot.parse(raw)}:action==='board'?{kind:'board' as const,...slot.parse(raw)}:action==='next'?{kind:'claim' as const,...slot.parse(raw),entryId:null}:action==='claim'?{kind:'claim' as const,...slot.extend({entryId:id}).strict().parse(raw)}:
      action==='outcome'?{kind:'outcome' as const,...slot.extend({offerId:id,outcome:z.enum(['released','no-answer','declined','booked'])}).strict().parse(raw)}:null;
    if(!v)throw new FrontDeskRefusal(400,'invalid_request','Unknown cancellation action.');
    const a=(await tx.query(`SELECT id,patient_id,appointment_type,scheduled_at,duration_minutes,status,scheduled_at>clock_timestamp() AS future
      FROM public.appointments WHERE id=$1 AND physician_id=$2 FOR UPDATE`,[v.slotId,b.clinicianId])).rows[0];
    if(!a||a.status!=='cancelled')throw new FrontDeskRefusal(404,'not_found','Cancelled visit not found.');
    await audit(tx,staff,b,action,v.slotId);
    const args=[b.practiceId,b.clinicianId,a.patient_id,a.appointment_type,a.duration_minutes,a.scheduled_at,config.CLINIC_TIME_ZONE];
    const taken=!!(await tx.query(`SELECT 1 FROM public.appointments WHERE physician_id=$1 AND status NOT IN ('cancelled','no-show')
      AND scheduled_at<$2::timestamptz+make_interval(mins=>$3) AND scheduled_at+make_interval(mins=>duration_minutes)>$2::timestamptz LIMIT 1`,[b.clinicianId,a.scheduled_at,a.duration_minutes])).rowCount;
    const booked=!!(await tx.query(`SELECT 1 FROM ${offers} WHERE slot_id=$1 AND outcome='booked'`,[v.slotId])).rowCount;
    const active=(await tx.query(`SELECT o.id,o.entry_id,o.staff_id,o.slot_id,o.expires_at,e.practice_id,e.visit_type,
      (o.starts_at=$2::timestamptz AND o.ends_at=$2::timestamptz+make_interval(mins=>$3)) AS same_time FROM ${offers} o JOIN ${ledger} e ON e.id=o.entry_id
      WHERE o.clinician_id=$1 AND o.outcome='calling' AND o.starts_at<$2::timestamptz+make_interval(mins=>$3) AND o.ends_at>$2::timestamptz LIMIT 1`,[b.clinicianId,a.scheduled_at,a.duration_minutes])).rows[0];
    const mine=active?.slot_id===v.slotId&&active.staff_id===staff&&active.practice_id===b.practiceId&&active.same_time&&active.visit_type===a.appointment_type;
    const available=a.future&&!taken&&!booked&&!active;
    if (tick)
      return advance(
        tx,
        staff,
        b,
        a,
        taken || booked,
        active?.id,
        `SELECT e.id,p.phone,e.sms_recipient ${join} WHERE ${eligible} AND e.id=ANY($9::uuid[])
 AND NOT EXISTS(SELECT FROM ${offers} x WHERE x.entry_id=e.id AND (x.outcome IN ('calling','booked') OR x.slot_id=$8))
 ORDER BY e.enrolled_at,e.id FOR UPDATE OF e,w FOR SHARE OF p`,
        args,
        tick,
      );
    if (action === 'pause') {
      await tx.query(
        "UPDATE private.opening_runs SET state='paused' WHERE slot_id=$1 AND staff_id=$2 AND state='active'",
        [v.slotId, staff],
      );
      return { saved: true };
    }
    if(v.kind==='board'){
      let offer=null;
      if(mine){const p=(await tx.query(`SELECT p.first_name,p.last_name,p.phone ${join} WHERE ${eligible} AND e.id=$8`,[...args,active.entry_id])).rows[0];
        if(p)offer={id:active.id,entryId:active.entry_id,name:p.first_name+' '+p.last_name,phone:p.phone,expiresAt:active.expires_at};
      }
      const candidates=available?(await tx.query(`SELECT e.id AS "entryId",p.phone,e.sms_recipient,p.first_name||' '||p.last_name AS name ${join} WHERE ${eligible}
        AND NOT EXISTS(SELECT 1 FROM ${offers} o WHERE o.entry_id=e.id AND (o.outcome IN ('calling','booked') OR (slot_id=$8 AND outcome IN ('no-answer','declined'))))
        ORDER BY e.enrolled_at,e.id LIMIT 25`,[...args,v.slotId])).rows:[];
      const entries = candidatesForTexts(b.practiceId, candidates);
      if ('entries' in v) {
        if (!available || JSON.stringify(entries) !== JSON.stringify(v.entries))
          return conflict('Review current matches again.');
        await startRun(tx, staff, b, a, entries);
        return { saved: true };
      }
      const run = (
        await tx.query(
          `SELECT r.state,t.state AS reply FROM private.opening_runs r LEFT JOIN private.clinic_texts t ON t.source_id=r.offer_id AND t.kind='opening'
        WHERE r.slot_id=$1 AND r.staff_id=$2 AND r.practice_id=$3`,
          [v.slotId, staff, b.practiceId],
        )
      ).rows[0];
      return {
        available: !!available,
        candidates: candidates.map(({ entryId, name }) => ({ entryId, name })),
        mine: offer,
        booked,
        ...(entries.length ? { entries } : {}),
        ...(run ? { sequence: run.state, reply: run.reply } : {}),
      };
    }
    if(v.kind==='claim'){
      if(mine&&(!v.entryId||active.entry_id===v.entryId))return {claimed:true};
      if(!available)return conflict('This opening is no longer available to offer.');
      const entry=(await tx.query(`SELECT e.id ${join} WHERE ${eligible} AND ($8::uuid IS NULL OR e.id=$8)
        AND NOT EXISTS(SELECT 1 FROM ${offers} o WHERE o.entry_id=e.id AND (o.outcome IN ('calling','booked') OR (slot_id=$9 AND outcome IN ('no-answer','declined'))))
        ORDER BY e.enrolled_at,e.id LIMIT 1 FOR UPDATE OF e,w FOR SHARE OF p`,[...args,v.entryId,v.slotId])).rows[0];
      if(!entry)return conflict('This patient is no longer eligible for this opening.');
      await tx.query(`INSERT INTO ${offers}(slot_id,entry_id,clinician_id,staff_id,starts_at,ends_at,expires_at)
        VALUES($1,$2,$3,$4,$5,$5::timestamptz+make_interval(mins=>$6),least($5::timestamptz,clock_timestamp()+interval '10 minutes'))`,[v.slotId,entry.id,b.clinicianId,staff,a.scheduled_at,a.duration_minutes]);
      return {claimed:true};
    }
    const old=(await tx.query(`SELECT o.id,o.outcome,o.booking_id,o.entry_id FROM ${offers} o JOIN ${ledger} e ON e.id=o.entry_id
      WHERE o.id=$1 AND o.staff_id=$2 AND o.slot_id=$3 AND e.practice_id=$4 AND o.clinician_id=$5 FOR UPDATE OF o`,[v.offerId,staff,v.slotId,b.practiceId,b.clinicianId])).rows[0];
    if(!old)return conflict('Offer belongs to a different call.');
    if(old.outcome===v.outcome)return {saved:true,bookingId:old.booking_id};
    if(!mine||active.id!==old.id||old.outcome!=='calling')return conflict('The call hold has expired or been released.');
    if(v.outcome!=='booked'){
      await tx.query(`UPDATE ${offers} SET outcome=$2,recorded_at=clock_timestamp() WHERE id=$1`,[old.id,v.outcome]);return {saved:true,bookingId:null};
    }
    const person=(await tx.query(`SELECT e.patient_id,e.waitlist_id,p.first_name,p.last_name ${join} WHERE ${eligible} AND e.id=$8 FOR UPDATE OF e,w FOR SHARE OF p`,[...args,old.entry_id])).rows[0];
    if(!person||!a.future||taken||booked)return conflict('The opening or patient preferences changed; do not promise the visit.');
    const bookingId=randomUUID();
    const completed=await tx.query(`UPDATE ${offers} SET outcome='booked',booking_id=$2,recorded_at=clock_timestamp() WHERE id=$1 AND expires_at>clock_timestamp()`,[old.id,bookingId]);
    if(!completed.rowCount)return conflict('The call hold has expired.');
    await tx.query(`INSERT INTO public.appointments(id,physician_id,patient_id,patient_name,appointment_type,scheduled_at,duration_minutes,status)
      VALUES($1,$2,$3,$4,$5,$6,$7,'scheduled')`,[bookingId,b.clinicianId,person.patient_id,person.first_name+' '+person.last_name,a.appointment_type,a.scheduled_at,a.duration_minutes]);
    await tx.query("UPDATE public.appointment_waitlist SET status='scheduled' WHERE id=$1",[person.waitlist_id]);
    await tx.query(`UPDATE ${ledger} SET ended_at=now() WHERE id=$1`,[old.entry_id]);return {saved:true,bookingId};
  });
}

export async function runOpenings(now = new Date(), send = sendClinicText) {
  const s = configured();
  let sent = 0,
    failed = 0;
  if (!s) return { sent, failed };
  const jobs = (
    await adminPool.query(
      `SELECT staff_id,slot_id AS "slotId",clinician_id AS "clinicianId",practice_id AS "practiceId" FROM private.opening_runs WHERE practice_id=$1 AND state='active' ORDER BY checked_at LIMIT 20`,
      [s.practice],
    )
  ).rows;
  for (const { staff_id, ...scope } of jobs) {
    try {
      const result = await cancellationAction(staff_id, 'advance', scope, now);
      if ('sms' in result && result.sms) {
        const status = await send(staff_id, result.sms, s, undefined, now, true);
        if (status.state === 'accepted') sent++;
        else failed++;
      }
    } catch {
      failed++;
      await adminPool.query(
        "UPDATE private.opening_runs SET state='paused' WHERE slot_id=$1 AND staff_id=$2 AND state='active'",
        [scope.slotId, staff_id],
      );
    }
  }
  return { sent, failed };
}
