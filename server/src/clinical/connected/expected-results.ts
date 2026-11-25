import {z} from 'zod';
import {withActor,type Actor} from '../../db.js';
import {chart,confirmedPatientIdentity,id,parse,patientIdentity,patientIdentityHash,WorkflowError,writing} from './shared.js';
import {calendarDay,recordDaily,replayDaily} from './daily-shared.js';
import {expectedSource as resultSource,verifyMatchedResult} from './expected-source.js';
import {readResult} from './results.js';
import {reportCatalog} from './report-catalog.js';
import {signedChartNote} from './visit-booking.js';
export async function expectedResultAction(actor:Actor,action:string,raw:unknown):Promise<unknown>{
  if(action==='sources')return reportCatalog(actor,raw);
  if(action==='context'){
    const b=parse(z.object({patientId:id,noteId:id.optional()}).strict(),raw);
    return withActor(actor,async tx=>{
      const patient=await patientIdentity(tx,actor,b.patientId);
      if(b.noteId)await signedChartNote(tx,actor,b.patientId,b.noteId);
      const items=b.noteId?(await tx.query(`SELECT r.id,r.title,r.expected_on::text AS "expectedOn",r.state FROM private.expected_note_links l
        JOIN public.expected_results r ON r.id=l.expected_id AND r.patient_id=l.patient_id AND r.physician_id=l.physician_id
        WHERE l.physician_id=$1 AND l.patient_id=$2 AND l.note_id=$3 ORDER BY r.expected_on,r.id`,[actor.userId,b.patientId,b.noteId])).rows:[];
      return {patient:{...patient,identityHash:patientIdentityHash(patient)},items};
    });
  }
  if(action==='prepare'){
    const body=parse(z.object({id,patientId:id,version:z.number().int().positive()}).strict(),raw);
    return withActor(actor,async tx=>{
      const row=await verifyMatchedResult(tx,actor,body.patientId,body.id,body.version);
      const source=await readResult(tx,actor,body.patientId,row.source_kind,row.source_id);
      const existing=(await tx.query('SELECT id FROM public.result_followthrough WHERE patient_id=$1 AND physician_id=$2 AND source_kind=$3 AND source_id=$4',[body.patientId,actor.userId,row.source_kind,row.source_id])).rows[0];
      return {source,kind:row.source_kind,sourceId:row.source_id,existingId:existing?.id??null};
    });
  }
  if(action==='patients'){
    const body=parse(z.object({query:z.string().trim().min(2).max(100)}).strict(),raw);
    return withActor(actor,async tx=>{const rows=(await tx.query("SELECT id,first_name,last_name,date_of_birth FROM public.patients WHERE physician_id=$1 AND archived_at IS NULL AND (first_name||' '||last_name ILIKE $2 OR date_of_birth::text=$3) ORDER BY last_name,first_name,id LIMIT 11",[actor.userId,`%${body.query.replace(/[\\%_]/g,'\\$&')}%`,body.query])).rows;return {items:rows.slice(0,10).map(p=>({...p,identityHash:patientIdentityHash(p)})),limited:rows.length>10};});
  }
  if(action==='list'){
    const body=parse(z.object({patientId:id.optional(),state:z.enum(['awaiting','matched','cancelled']).default('awaiting'),overdueOnly:z.boolean().default(false),cursor:z.object({day:calendarDay,id}).strict().optional()}).strict(),raw);
    return withActor(actor,async tx=>{if(body.patientId)await chart(tx,actor,body.patientId);const rows=(await tx.query(`SELECT r.*,p.first_name,p.last_name,(r.expected_on<(now() AT TIME ZONE current_setting('app.clinic_time_zone'))::date AND r.state='awaiting') AS overdue
      FROM public.expected_results r JOIN public.patients p ON p.id=r.patient_id AND p.physician_id=r.physician_id AND p.archived_at IS NULL
      WHERE r.physician_id=$1 AND ($2::uuid IS NULL OR r.patient_id=$2) AND r.state=$3
      AND (NOT $4 OR r.expected_on<(now() AT TIME ZONE current_setting('app.clinic_time_zone'))::date)
      AND ($5::date IS NULL OR (r.expected_on,r.id)>($5::date,$6::uuid)) ORDER BY r.expected_on,r.id LIMIT 21`,[actor.userId,body.patientId??null,body.state,body.overdueOnly,body.cursor?.day??null,body.cursor?.id??null])).rows;
      return {items:rows.slice(0,20),nextCursor:rows.length>20?{day:rows[19].expected_on,id:rows[19].id}:null};});
  }
  if(action==='read'){
    const body=parse(z.object({id,patientId:id}).strict(),raw);
    return withActor(actor,async tx=>{const patient=await patientIdentity(tx,actor,body.patientId),row=(await tx.query('SELECT * FROM public.expected_results WHERE id=$1 AND patient_id=$2 AND physician_id=$3',[body.id,body.patientId,actor.userId])).rows[0];if(!row)throw new WorkflowError(404,'Expected result not found.');
      const history=(await tx.query("SELECT id,details,created_at FROM public.daily_workflow_events WHERE kind='expected_result' AND record_id=$1 AND patient_id=$2 AND physician_id=$3 ORDER BY created_at DESC,id DESC LIMIT 101",[body.id,body.patientId,actor.userId])).rows;
      const sources=(await tx.query(`SELECT id,'lab' AS kind,test_name AS label FROM public.lab_results WHERE patient_id=$1 AND physician_id=$2 ORDER BY test_date DESC,id LIMIT 51`,[body.patientId,actor.userId])).rows;
      const docs=(await tx.query(`SELECT d.id,'document' AS kind,d.file_name AS label FROM public.patient_documents d JOIN public.document_text_reviews r ON r.document_id=d.id AND r.patient_id=d.patient_id AND r.physician_id=d.physician_id WHERE d.patient_id=$1 AND d.physician_id=$2 AND d.withdrawn_at IS NULL AND r.state='approved' ORDER BY d.uploaded_at DESC,d.id LIMIT 51`,[body.patientId,actor.userId])).rows;
      return {item:row,patient,patientIdentityHash:patientIdentityHash(patient),history:history.slice(0,100),historyLimited:history.length>100,sources:[...sources.slice(0,50),...docs.slice(0,50)],sourcesLimited:sources.length>50||docs.length>50};});
  }
  if(action==='source'){const body=parse(z.object({patientId:id,kind:z.enum(['lab','document']),sourceId:id}).strict(),raw);return withActor(actor,tx=>resultSource(tx,actor,body.patientId,body.kind,body.sourceId));}
  const body=parse(z.object({id,patientId:id,patientIdentityHash:z.string().length(64),version:z.number().int().nonnegative(),mutationId:id,title:z.string().trim().min(1).max(200),requestedOn:calendarDay,expectedOn:calendarDay,plan:z.string().trim().max(3000),contact:z.string().trim().max(2000).default(''),kind:z.enum(['lab','document']).optional(),sourceId:id.optional(),sourceHash:z.string().length(64).optional(),confirmed:z.literal(true),noteOrder:z.object({noteId:id,alreadyOrdered:z.literal(true)}).strict().optional()}).strict(),raw);
  if(body.noteOrder&&action!=='create')throw new WorkflowError(400,'An order source is set only on creation.');
  if(!['create','update','contact','match','cancel','reopen'].includes(action))throw new WorkflowError(400,'Unknown expected-result action.');
  if(body.expectedOn<body.requestedOn)throw new WorkflowError(400,'The expected return date must not precede the request date.');
  return withActor(actor,async tx=>{
    const request={action,...body},replay=await replayDaily(tx,actor,body.mutationId,request);if(replay)return replay;
    await confirmedPatientIdentity(tx,actor,body.patientId,body.patientIdentityHash);await writing(tx);
    // Match and correction both lock the document before the expected-result row.
    // A withdrawal cannot race a match, and their lock order cannot deadlock.
    if(action==='match'&&(!body.kind||!body.sourceId||!body.sourceHash))throw new WorkflowError(400,'Open and verify the matching report first.');
    const matchingSource=action==='match'?await resultSource(tx,actor,body.patientId,body.kind!,body.sourceId!):null;
    const row=(await tx.query('SELECT * FROM public.expected_results WHERE id=$1 AND patient_id=$2 AND physician_id=$3 FOR UPDATE',[body.id,body.patientId,actor.userId])).rows[0];
    const today=(await tx.query("SELECT (now() AT TIME ZONE current_setting('app.clinic_time_zone'))::date AS day")).rows[0].day;
    if(body.requestedOn>today)throw new WorkflowError(400,'Do not record a future test request as already made.');
    if(action==='create'){
      if(row||body.version!==0)throw new WorkflowError(409,'This expected result already exists.');
      if(body.noteOrder)await signedChartNote(tx,actor,body.patientId,body.noteOrder.noteId);
      await tx.query('INSERT INTO public.expected_results(id,patient_id,physician_id,title,requested_on,expected_on,plan) VALUES($1,$2,$3,$4,$5,$6,$7)',[body.id,body.patientId,actor.userId,body.title,body.requestedOn,body.expectedOn,body.plan]);
      if(body.noteOrder&&!(await tx.query(`INSERT INTO private.expected_note_links(expected_id,physician_id,patient_id,note_id,requested_on,test_key)
        VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,[body.id,actor.userId,body.patientId,body.noteOrder.noteId,body.requestedOn,body.title.normalize('NFKC').toLowerCase().replace(/\s+/g,' ')])).rowCount)
        throw new WorkflowError(409,'This test and request date are already tracked from this note. Reopen the existing result.');
    }else{
      if(!row||row.version!==body.version)throw new WorkflowError(409,'The expected result changed. Reload before continuing.');
      if((action==='reopen'&&row.state==='awaiting')||(action!=='reopen'&&row.state!=='awaiting'))throw new WorkflowError(409,'Reopen this item explicitly before changing it.');
      if(action==='contact'&&body.contact.length<5)throw new WorkflowError(400,'Record the actual contact attempt and outcome.');
      if(['cancel','reopen'].includes(action)&&body.plan.length<5)throw new WorkflowError(400,'A reason is required.');
      let state=action==='cancel'?'cancelled':'awaiting',kind:string|null=null,sourceId:string|null=null,hash:string|null=null;
      if(action==='match'){
        if(!body.kind||!body.sourceId||!body.sourceHash)throw new WorkflowError(400,'Open and verify the matching report first.');
        if(matchingSource!.hash!==body.sourceHash)throw new WorkflowError(409,'The report changed. Review it again.');
        state='matched';kind=body.kind;sourceId=body.sourceId;hash=matchingSource!.hash;
      }
      await tx.query('UPDATE public.expected_results SET title=$4,requested_on=$5,expected_on=$6,plan=$7,state=$8,source_kind=$9,source_id=$10,source_hash=$11,version=version+1,updated_at=now() WHERE id=$1 AND patient_id=$2 AND physician_id=$3',[body.id,body.patientId,actor.userId,body.title,body.requestedOn,body.expectedOn,body.plan,state,kind,sourceId,hash]);
    }
    return recordDaily(tx,actor,body.patientId,'expected_result',body.id,body.mutationId,request,{action,title:body.title,expectedOn:body.expectedOn,plan:body.plan,contact:body.contact,sourceId:body.sourceId??null},{id:body.id,version:body.version+1});
  });
}
