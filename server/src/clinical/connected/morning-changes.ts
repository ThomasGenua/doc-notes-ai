import { reviewedAssessmentAndPlan } from '../note-body.js';
import {changeBrief} from './change-brief.js';
import {z} from 'zod';
import {withActor,type Actor} from '../../db.js';
import {calendarDay} from './daily-shared.js';
import {bookingJoin,bookingState} from './visit-booking.js';
import {readSources} from './sources.js';
import {digest,id,parse,WorkflowError} from './shared.js';

const cursor=z.object({at:z.string().datetime({offset:true}),id,day:calendarDay}).strict();
const list=z.object({after:cursor.optional()}).strict();
const kinds = ['document', 'booking', 'expected', 'prescription', 'lab', 'task', 'referral'] as const;
const read = z
  .object({
    appointmentId: id,
    patientId: id,
    kind: z.enum(kinds),
    id,
    hash: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
type Fact={id:string;label:string;state:string;date:string;revision:number;detail?:string;bookedFor?:string|null};
const pageSize=40;
// Bound the appointment set *before* looking up the most relevant row per
// category. No per-patient AI calls, OCR, cached prose or EMR dependency.
const roster = `WITH slots AS MATERIALIZED (
 SELECT v.id,v.patient_id,v.patient_name,v.scheduled_at,p.id AS chart_id,
   NOT EXISTS(SELECT 1 FROM public.consent_directives cd WHERE cd.patient_id=p.id AND cd.physician_id=$1
     AND cd.effective_on<=public.clinic_today() AND (cd.withdrawn_on IS NULL OR cd.withdrawn_on>public.clinic_today())) AS allowed
 FROM public.appointments v LEFT JOIN public.patients p ON p.id=v.patient_id AND p.physician_id=$1 AND p.archived_at IS NULL
 WHERE v.physician_id=$1 AND v.status NOT IN ('cancelled','no-show')
   AND v.scheduled_at >= public.clinic_today()::timestamp AT TIME ZONE current_setting('app.clinic_time_zone')
   AND v.scheduled_at < (public.clinic_today()+1)::timestamp AT TIME ZONE current_setting('app.clinic_time_zone')
   AND ($2::uuid IS NULL OR v.id=$2) AND ($3::timestamptz IS NULL OR (v.scheduled_at,v.id)>($3::timestamptz,$4::uuid))
 ORDER BY v.scheduled_at,v.id LIMIT 41)
 SELECT s.id,s.patient_id,s.patient_name,s.scheduled_at,s.chart_id,s.allowed,prior.scheduled_at AS prior,
   doc.fact AS document,booking.fact AS booking,exp.fact AS expected,
   rx.fact AS prescription,lab.fact AS lab,task.fact AS task,ref.fact AS referral
 FROM slots s
 LEFT JOIN LATERAL (SELECT prev.scheduled_at FROM public.appointments prev WHERE s.allowed AND prev.patient_id=s.chart_id
   AND prev.physician_id=$1 AND prev.status='completed' AND prev.scheduled_at<least(s.scheduled_at,now())
   ORDER BY prev.scheduled_at DESC LIMIT 1) prior ON true
 LEFT JOIN LATERAL (SELECT jsonb_build_object('id',d.id,'label',d.file_name,'state','reviewed','date',d.uploaded_at,'revision',r.version) AS fact
   FROM public.patient_documents d JOIN public.document_text_reviews r ON r.document_id=d.id AND r.patient_id=d.patient_id AND r.physician_id=d.physician_id
   WHERE s.allowed AND d.patient_id=s.chart_id AND d.physician_id=$1 AND d.withdrawn_at IS NULL AND r.state='approved'
     AND r.source_path=d.file_path AND d.uploaded_at>prior.scheduled_at AND d.uploaded_at<=now()
   ORDER BY d.uploaded_at DESC,d.id LIMIT 1) doc ON true
 LEFT JOIN LATERAL (SELECT jsonb_build_object('id',r.id,'label','Follow-up','state',${bookingState},'date',r.through_day,
      'revision',coalesce(link.revision,0),'bookedFor',CASE WHEN (${bookingState})='booked' THEN a.scheduled_at END,
      'detail',concat('Requested window: ',r.from_day,' – ',r.through_day,CASE WHEN (${bookingState})='booked' THEN
        concat(' · Booked: ',to_char(a.scheduled_at AT TIME ZONE current_setting('app.clinic_time_zone'),'YYYY-MM-DD HH24:MI'),' ',current_setting('app.clinic_time_zone')) ELSE '' END)) AS fact
   FROM private.visit_booking_requests r ${bookingJoin}
   WHERE s.allowed AND r.patient_id=s.chart_id AND r.physician_id=$1 AND r.withdrawn_at IS NULL
     AND (a.id IS NULL OR a.status NOT IN ('completed','checkout'))
   ORDER BY ((${bookingState})<>'booked') DESC,r.through_day,r.id LIMIT 1) booking ON true
 LEFT JOIN LATERAL (SELECT jsonb_build_object('id',e.id,'label',e.title,'state',CASE WHEN e.expected_on<public.clinic_today() THEN 'overdue' ELSE 'awaiting' END,
      'date',e.expected_on,'revision',e.version) AS fact
   FROM public.expected_results e WHERE s.allowed AND e.physician_id=$1 AND e.patient_id=s.chart_id AND e.state='awaiting'
   ORDER BY e.expected_on,e.id LIMIT 1) exp ON true
 LEFT JOIN LATERAL (
   SELECT jsonb_build_object('id',rx.id,'label',rx.medication_name,'revision',1,'date',rx.created_at,
     'state',CASE WHEN old.id IS NULL THEN 'prescribed' ELSE 'dose' END,
     'detail',concat_ws(E'\\n',
       CASE WHEN old.id IS NOT NULL THEN concat_ws(' · ',old.created_at,old.dosage,old.frequency) END,
       concat_ws(' · ',rx.created_at,rx.dosage,rx.frequency,rx.status))) AS fact
   FROM public.prescriptions rx LEFT JOIN LATERAL (
    SELECT p.id,p.dosage,p.frequency,p.created_at FROM public.prescriptions p
    WHERE p.physician_id=$1 AND p.patient_id=s.chart_id AND lower(trim(p.medication_name))=lower(trim(rx.medication_name))
     AND p.created_at<rx.created_at ORDER BY p.created_at DESC,p.id LIMIT 1
   ) old ON true
   WHERE s.allowed AND rx.patient_id=s.chart_id AND rx.physician_id=$1 AND rx.created_at>prior.scheduled_at AND rx.created_at<=now()
    AND (old.id IS NULL OR (rx.dosage,rx.frequency) IS DISTINCT FROM (old.dosage,old.frequency))
   ORDER BY rx.created_at DESC,rx.id LIMIT 1) rx ON true
 LEFT JOIN LATERAL (
  SELECT jsonb_build_object('id',l.id,'label',l.test_name,'state','abnormal','date',l.test_date,'revision',1,
    'detail',concat_ws(' · ',l.test_date,l.value,l.unit,l.reference_range,r.state,r.due_date)) AS fact
   FROM public.lab_results l LEFT JOIN public.result_followthrough r ON r.source_kind='lab' AND r.source_id=l.id
    AND r.patient_id=s.chart_id AND r.physician_id=$1
   WHERE s.allowed AND l.patient_id=s.chart_id AND l.physician_id=$1 AND l.is_abnormal AND r.state IS DISTINCT FROM 'completed'
   ORDER BY coalesce(r.due_date,l.test_date),l.id LIMIT 1) lab ON true
 LEFT JOIN LATERAL (
  SELECT jsonb_build_object('id',t.id,'label',t.title,'state','task','date',t.due_date,'revision',1,
    'detail',concat_ws(' · ',t.due_date,t.priority,t.status,t.description)) AS fact
   FROM public.tasks t WHERE s.allowed AND t.patient_id=s.chart_id AND t.physician_id=$1
     AND t.status NOT IN ('completed','cancelled') AND t.due_date<public.clinic_today()
   ORDER BY t.due_date,t.id LIMIT 1) task ON true
 LEFT JOIN LATERAL (
  SELECT jsonb_build_object('id',r.id,'label',r.specialty,'state','referral','date',r.scheduled_date,'revision',1,
    'detail',concat_ws(' · ',r.scheduled_date,r.specialist_name,r.reason,r.status)) AS fact
   FROM public.referrals r WHERE s.allowed AND r.patient_id=s.chart_id AND r.physician_id=$1
    AND r.scheduled_date<public.clinic_today() AND r.status IS DISTINCT FROM 'cancelled'
    AND r.report_received_at IS NULL AND r.acknowledged_at IS NULL
   ORDER BY r.scheduled_date,r.id LIMIT 1) ref ON true
 ORDER BY s.scheduled_at,s.id`;
type Row={id:string;patient_id:string|null;patient_name:string;scheduled_at:Date;chart_id:string|null;allowed:boolean;prior:Date|null;
} & Record<(typeof kinds)[number],Fact|null>;
export async function morningChangesAction(actor:Actor,action:string,raw:unknown){
  const visit =
    action === 'brief' ? parse(z.object({ appointmentId: id, patientId: id }).strict(), raw) : null;
  if (!visit && action !== 'list' && action !== 'source')
    throw new WorkflowError(400, 'Unknown morning list action.');
  const selection=action==='source'?parse(read,raw):null;
  const after=selection||visit?undefined:parse(list,raw).after;
  return withActor(actor,async tx=>{
    const {day,checked}= (await tx.query('SELECT public.clinic_today()::text AS day,now() AS checked')).rows[0]!;
    if(after&&after.day!==day)throw new WorkflowError(409,'The clinic day changed. Open the first page again.');
    const rows = (
      await tx.query<Row>(roster, [
        actor.userId,
        visit?.appointmentId ?? selection?.appointmentId ?? null,
        after?.at ?? null,
        after?.id ?? null,
      ])
    ).rows;
    if (visit) {
      const row = rows[0];
      if (!row?.allowed || !row.chart_id || row.chart_id !== visit.patientId)
        throw new WorkflowError(409, 'This appointment changed. Refresh the morning list.');
      const changes = await changeBrief(tx, actor, row.chart_id, undefined, {
        id: row.id,
        at: row.scheduled_at,
      });
      const { sections, ...chart } = (
        await tx.query(
          `SELECT p.current_medications AS medications,p.allergies,n.signed_at AS "signedAt",
        n.sections,n.follow_up_date::text AS "followUp",n.notes,
        (SELECT json_agg(json_build_object('at',a.created_at,'body',a.body,'reason',a.reason) ORDER BY a.created_at,a.id)
          FROM public.note_addenda a WHERE a.physician_id=p.physician_id AND a.note_id=n.id) AS addenda
        FROM public.patients p LEFT JOIN public.patient_notes n ON n.id=$3 AND n.patient_id=p.id AND n.physician_id=p.physician_id AND n.signed_at IS NOT NULL
        WHERE p.id=$2 AND p.physician_id=$1`,
          [actor.userId, row.chart_id, changes.anchor?.id ?? null],
        )
      ).rows[0];
      await tx.query(
        "INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id) VALUES($1,$1,'view','morning_brief',$2,$3)",
        [actor.userId, row.id, row.chart_id],
      );
      // The plan field can still contain an earlier AI draft. Only extract
      // text from the signed body, using stored sections for headings alone.
      const { plan } = reviewedAssessmentAndPlan(chart.notes, sections);
      return { ...visit, checked, chart: { ...chart, plan }, changes };
    }
    if(selection){
      const row=rows[0],f=row?.[selection.kind];
      if(!row?.allowed||!row.chart_id||row.chart_id!==selection.patientId||!f||f.id!==selection.id||digest(f)!==selection.hash)
        throw new WorkflowError(409,'This source changed or is unavailable. Refresh the morning list.');
      const chartId=row.chart_id;
      let detail:string;
      if(selection.kind==='document')detail=(await readSources(tx,actor,chartId,[{id:f.id,kind:'document'}]))[0]!.content;
      else if(selection.kind==='expected'){
        const record=(await tx.query("SELECT plan FROM public.expected_results WHERE id=$1 AND patient_id=$2 AND physician_id=$3 AND version=$4 AND state='awaiting'",[f.id,chartId,actor.userId,f.revision])).rows[0];
        if(!record)throw new WorkflowError(409,'This expectation changed. Refresh the morning list.');
        detail=[f.label,f.date,record.plan].filter(Boolean).join('\n');
      }else detail=[f.label,f.detail].join('\n');
      await tx.query("INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id) VALUES($1,$1,'view','morning_source',$2,$3)",[actor.userId,f.id,chartId]);
      return {appointmentId:row.id,patientId:chartId,id:f.id,hash:selection.hash,text:detail};
    }
    const items=rows.slice(0,pageSize).map(r=>({appointmentId:r.id,patientId:r.allowed?r.chart_id:null,
      name:r.patient_id&&(!r.allowed||!r.chart_id)?'':r.patient_name,scheduledAt:r.scheduled_at,
      comparison:r.prior,status:!r.patient_id?'unlinked':!r.chart_id||!r.allowed?'withheld':!r.prior?'no-prior':'available',
      facts:kinds.flatMap(kind=>{const f=r[kind];return f?[{kind,id:f.id,label:f.label,state:f.state,date:f.date,bookedFor:f.bookedFor??null,hash:digest(f)}]:[];})}));
    if(items.length)await tx.query(`INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id)
      SELECT $1,$1,'view','morning_list',v.id,v.patient_id FROM public.appointments v WHERE v.physician_id=$1 AND v.id=ANY($2::uuid[])`,
      [actor.userId,items.map(i=>i.appointmentId)]);
    const last=items.at(-1);
    return {day,checkedAt:checked,items,next:rows.length>pageSize&&last?{day,at:last.scheduledAt,id:last.appointmentId}:null};
  },{repeatableRead:true});
}
