import {z} from 'zod';
import {withActor,type Actor} from '../../db.js';
import {audit,digest,id,parse,patientIdentity,patientIdentityHash,WorkflowError,writing,type Tx} from './shared.js';
import {calendarDay,recordDaily,replayDaily} from './daily-shared.js';
import {carePayload,careSource,validateCareDecisions} from './care-cases.js';

const scope=z.object({patientId:id,kind:z.enum(['portal','document','prescription']),sourceId:id}).strict();
type Scope=z.infer<typeof scope>;
const decisions=z.enum(['pending','clarification','appointment','declined','prepared']);
const form=z.object({medication:z.string().trim().max(200),dose:z.string().trim().max(200),pharmacy:z.string().trim().max(500),
  decision:decisions,reason:z.string().trim().min(5).max(2000),dueOn:calendarDay.nullable()}).strict();
const save=scope.extend({form,stamp:z.string().length(64),version:z.number().int().nonnegative(),confirmed:z.literal(true),mutationId:id}).strict();
// One request opens the same review on repeat visits, including simultaneous opens.
export function refillReviewId(actor:string,s:Scope){
  const h=digest(['refill-review-v1',actor,s.patientId,s.kind,s.sourceId]);
  return [h.slice(0,8),h.slice(8,12),'8'+h.slice(13,16),'a'+h.slice(17,20),h.slice(20,32)].join('-');
}
async function snapshot(tx:Tx,actor:Actor,s:Scope){
  const patient=await patientIdentity(tx,actor,s.patientId), params=[s.patientId,actor.userId];
  let request:{label:string;content:string;date:string|null},ref:{id:string;kind:'document'|'prescription';hash:string}|null=null;
  if(s.kind==='portal'){
    // Patient-originated requests, not clinician releases or replies to a withdrawn document.
    const r=(await tx.query(`SELECT m.subject AS label,m.content,m.created_at::text AS date FROM public.portal_messages m
      JOIN public.portal_messages root ON root.id=m.thread_root_id AND root.patient_id=m.patient_id AND root.physician_id=m.physician_id
      WHERE m.id=$3 AND m.patient_id=$1 AND m.physician_id=$2 AND m.sender_type='patient' AND root.id=m.id AND root.subject ILIKE 'Refill Request:%'
      AND NOT public.portal_message_withdrawn(root.id) FOR SHARE OF m,root`,[...params,s.sourceId])).rows[0];
    if(!r)throw new WorkflowError(404,'Patient refill message is unavailable.');
    request={label:r.label,content:r.content,date:r.date};
  }else{
    const source=await careSource(tx,actor,s.patientId,{id:s.sourceId,kind:s.kind});
    request={label:source.label,content:s.kind==='prescription'?'':source.content,date:source.date};
    ref={id:source.id,kind:s.kind,hash:source.hash};
  }
  const meds=(await tx.query(`SELECT r.id,r.medication_name,r.dosage,r.frequency,r.status,r.expiration_date::text,
    h.id AS event, CASE WHEN h.id IS NOT NULL THEN h.new_remaining WHEN r.last_refill_date IS NULL
      THEN coalesce(r.refills,0) ELSE coalesce(r.refills_remaining,0) END AS refills_remaining,
    (r.expiration_date IS NULL OR r.expiration_date::date>=public.clinic_today()) AS current
    FROM public.prescriptions r LEFT JOIN LATERAL (SELECT id,new_remaining FROM private.prescription_refill_history
      WHERE prescription_id=r.id AND patient_id=r.patient_id AND physician_id=r.physician_id ORDER BY seq DESC LIMIT 1) h ON true
    WHERE r.patient_id=$1 AND r.physician_id=$2 ORDER BY (r.id=$3) DESC,r.created_at DESC,r.id LIMIT 26`,[...params,s.sourceId])).rows;
  const notes=(await tx.query(`SELECT id,chief_complaint,created_at::text AS date FROM public.patient_notes WHERE patient_id=$1 AND physician_id=$2
    AND (signed_at IS NOT NULL OR status='approved') ORDER BY created_at DESC,id LIMIT 4`,params)).rows;
  const labs=(await tx.query(`SELECT id,test_name,value,unit,test_date::text AS date FROM public.lab_results WHERE patient_id=$1 AND physician_id=$2
    AND test_date IS NOT NULL ORDER BY test_date DESC,id LIMIT 11`,params)).rows;
  const chart=(await tx.query('SELECT current_medications,allergies FROM public.patients WHERE id=$1 AND physician_id=$2',params)).rows[0];
  const original=s.kind==='document'?(await tx.query(`SELECT id AS "reviewId",version,jsonb_array_length(pages) AS count
    FROM public.document_text_reviews WHERE document_id=$3 AND patient_id=$1 AND physician_id=$2 AND state='approved'`,[...params,s.sourceId])).rows[0]??null:null;
  const reviewId=refillReviewId(actor.userId,s);
  const saved=(await tx.query("SELECT payload,state,version,due_on::text FROM public.care_cases WHERE id=$1 AND patient_id=$2 AND physician_id=$3 AND kind='renewal' FOR SHARE",[reviewId,...params])).rows[0];
  const data={patient,request,original,chart,medications:meds.slice(0,25),visits:notes.slice(0,3),labs:labs.slice(0,10),
    limited:meds.length>25||notes.length>3||labs.length>10};
  const stamp=digest([patientIdentityHash(patient),s,data,ref]);
  const events=saved?(await tx.query(`SELECT details->>'reviewStamp' AS stamp,details->>'refillId' AS refill
    FROM public.daily_workflow_events WHERE physician_id=$1 AND patient_id=$2 AND record_id=$3 AND kind='care_case'
    AND (details ? 'refillId' OR details->>'version'=$4)`,[actor.userId,s.patientId,reviewId,String(saved.version)])).rows:[];
  const recorded=events.some(e=>e.refill);
  const reviewed=!recorded && events.some(e=>e.stamp===stamp);
  return {data,stamp,saved,reviewId,ref,recorded,reviewed};
}
export async function refillReviewAction(actor:Actor,action:string,raw:unknown){
  if(action==='prepare'){
    const s=parse(scope,raw);
    return withActor(actor,async tx=>{
      const {data,stamp,saved,reviewId,recorded,reviewed}=await snapshot(tx,actor,s);
      await audit(tx,actor,s.patientId,'care_case_refill_viewed',reviewId);
      const d=saved?parse(carePayload,saved.payload).details:null;
      return {...data,stamp,recorded,reviewed,version:saved?.version??0,closed:saved?.state==='closed',form:d?{medication:d.medication,dose:d.dose,pharmacy:d.pharmacy,reason:d.decisionReason,decision:d.decision,dueOn:saved?.due_on}:null};
    });
  }
  if(action==='record'){
    const b=parse(scope.extend({kind:z.enum(['portal','document']),prescriptionId:id,version:z.int().positive(),
      stamp:z.string().length(64),confirmed:z.literal(true),outcome:z.string().trim().min(5).max(1200),mutationId:id}),raw);
    const s={kind:b.kind,patientId:b.patientId,sourceId:b.sourceId};
    const request={...b,action};
    return withActor(actor,async tx=>{
      const replay=await replayDaily(tx,actor,b.mutationId,request);if(replay)return replay;
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',['care-case:'+refillReviewId(actor.userId,s)]);
      const {saved,reviewId,stamp,data,reviewed}=await snapshot(tx,actor,s);
      if(!reviewed||stamp!==b.stamp||saved?.state!=='open'||saved.version!==b.version)
        throw new WorkflowError(409,'Reload and save the current review before recording this refill.');
      const payload=parse(carePayload,saved.payload);
      const rx=data.medications.find(m=>m.id===b.prescriptionId);
      if(payload.details.decision!=='prepared'||!rx||rx.status!=='active'||!rx.current||rx.refills_remaining<1||
        rx.medication_name.trim().toLowerCase()!==payload.details.medication.trim().toLowerCase())
        throw new WorkflowError(409,'Verify the requested name against an active issued prescription with refills remaining.');
      const links=[];
      for(const ref of payload.sources){
        const link=await careSource(tx,actor,b.patientId,ref);
        if(link.hash!==ref.hash)throw new WorkflowError(409,'Reconcile changed sources first.');
        links.push(link);
      }
      const next=parse(carePayload,{...payload,notes:[payload.notes,b.outcome].filter(Boolean).join('\n')});
      validateCareDecisions('renewal',next,links,true);
      if((await tx.query(`SELECT 1 FROM public.care_case_tasks l JOIN public.tasks t ON t.id=l.id WHERE l.case_id=$1
       AND t.status NOT IN ('cancelled','completed')`,[reviewId])).rowCount)throw new WorkflowError(409,'Complete the outstanding review tasks first.');
      await writing(tx);
      await tx.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:actor.userId,role:'authenticated'})]);
      if(!(await tx.query('SELECT private.record_refill($1,$2,$3,$4) AS ok',[rx.id,b.patientId,rx.event,rx.refills_remaining])).rows[0]?.ok)
        throw new WorkflowError(409,'The prescription changed. Review the current refill record.');
      const refillId=(await tx.query(`SELECT id FROM private.prescription_refill_history
        WHERE prescription_id=$1 AND physician_id=$2 AND patient_id=$3 ORDER BY seq DESC LIMIT 1`,[rx.id,actor.userId,b.patientId])).rows[0]?.id;
      const closed=await tx.query(`UPDATE public.care_cases SET state='closed',due_on=NULL,version=version+1,payload=$4::jsonb,updated_at=now()
        WHERE id=$1 AND physician_id=$2 AND patient_id=$3 AND state='open' AND version=$5`,[reviewId,actor.userId,b.patientId,JSON.stringify(next),b.version]);
      if(!refillId||!closed.rowCount)throw new WorkflowError(409,'The refill could not be linked. Reopen the review.');
      await tx.query(`INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id,new_values)
        VALUES($1,$1,'prescription_refill_recorded','prescriptions',$2,$3,$4::jsonb)`,
        [actor.userId,rx.id,b.patientId,JSON.stringify({reviewId,refillId,remainingBefore:rx.refills_remaining,remainingAfter:rx.refills_remaining-1})]);
      return recordDaily(tx,actor,b.patientId,'care_case',reviewId,b.mutationId,request,
        {version:b.version+1,kind:'renewal',state:'closed',outcome:b.outcome,prescriptionId:rx.id,refillId,sourceId:s.sourceId,sourceKind:s.kind},
        {recorded:true,version:b.version+1});
    });
  }
  if(action!=='save')throw new WorkflowError(400,'Unknown refill review action.');
  const b=parse(save,raw),s={patientId:b.patientId,kind:b.kind,sourceId:b.sourceId};
  if(s.kind==='prescription'&&b.form.decision==='prepared')throw new WorkflowError(400,'Open an actual refill request before preparing a renewal.');
  if(!b.form.medication&&b.form.decision==='prepared')throw new WorkflowError(400,'Identify the actual requested medication before preparing a renewal.');
  return withActor(actor,async tx=>{
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',['care-case:'+refillReviewId(actor.userId,s)]);
    const {stamp,saved,reviewId,ref}=await snapshot(tx,actor,s);
    const replay=await replayDaily(tx,actor,b.mutationId,b);if(replay)return replay;
    if(stamp!==b.stamp||(saved?.version??0)!==b.version||saved?.state==='closed')throw new WorkflowError(409,'The request, chart or decision changed. Reopen the review before recording a decision.');
    const prior=saved?parse(carePayload,saved.payload):null;
    // A general workspace editor may have added other source links. Never discard them or save against obsolete sources.
    for(const link of prior?.sources??[]){if(link.id!==ref?.id && (await careSource(tx,actor,s.patientId,link)).hash!==link.hash)throw new WorkflowError(409,'A linked source changed. Reconcile the renewal workspace first.');}
    const details={date:null,destination:'',requirementSource:'',verifiedOn:null,...prior?.details,medication:b.form.medication,dose:b.form.dose,pharmacy:b.form.pharmacy,decision:b.form.decision,decisionReason:b.form.reason};
    const payload=parse(carePayload,{notes:'',items:[],...prior,details,sources:[...(prior?.sources??[]).filter(r=>r.id!==ref?.id),...(ref?[ref]:[])]});
    const title=s.kind==='prescription'?'Prescription status review':'Refill request review';
    await writing(tx);
    await tx.query(`INSERT INTO public.care_cases(id,physician_id,patient_id,kind,title,state,due_on,payload)
      VALUES($1,$2,$3,'renewal',$4,'open',$5,$6::jsonb)
      ON CONFLICT(id) DO UPDATE SET due_on=EXCLUDED.due_on,payload=EXCLUDED.payload,version=care_cases.version+1,updated_at=now()`,
      [reviewId,actor.userId,s.patientId,title,b.form.dueOn,JSON.stringify(payload)]);
    return recordDaily(tx,actor,s.patientId,'care_case',reviewId,b.mutationId,b,{kind:'renewal',state:'open',title,version:b.version+1,payload,reviewStamp:stamp,sourceKind:s.kind,sourceId:s.sourceId},{id:reviewId,version:b.version+1});
  });
}
