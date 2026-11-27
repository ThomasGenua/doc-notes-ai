import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {withActor,type Actor} from '../../db.js';
import {reviewedAssessmentAndPlan} from '../note-body.js';
import {digest,id,parse,patientIdentity,WorkflowError,type Tx} from './shared.js';

export const kinds=['gp_letter','patient_take_home','work_note'] as const;
type Kind=typeof kinds[number];
const scope=z.object({patientId:id,noteId:id}).strict();
const sha=z.string().regex(/^[a-f0-9]{64}$/);
const stage=scope.extend({sourceHash:sha,kinds:z.array(z.enum(kinds)).min(1).max(3).refine(v=>new Set(v).size===v.length),
  remember:z.boolean(),defaultsVersion:z.number().int().nonnegative(),confirmed:z.literal(true)}).strict();
const titles={gp_letter:'Letter to the referring clinician',patient_take_home:'Patient instructions',work_note:'Work or school note'};
const blank='***';
export function paperworkText(kind:Kind,day:string,assessment:string|null,plan:string|null,hasAddenda:boolean){
  // Do not propagate a superseded statement or cut a sentence in half. Do not
  // expose diagnoses to employers or automatically copy the full SOAP/transcript.
  const section=(v:string|null)=>!hasAddenda&&v?.trim()&&v.length<=8000?v.trim():blank;
  if(kind==='work_note')return ['To: '+blank,'Visit date: '+day,'Work or school arrangements: '+blank,'Duration: '+blank].join('\n\n');
  if(kind==='gp_letter')return ['To: '+blank,'Visit date: '+day,'Assessment from the signed note:\n'+section(assessment),
    'Plan from the signed note:\n'+section(plan),'Requested follow-up: '+blank].join('\n\n');
  return ['Visit date: '+day,'Plan recorded at this visit:\n'+section(plan),'What to do next (review in plain language): '+blank,
    'When and how to seek help: '+blank].join('\n\n');
}
export async function lockVisitDocuments(tx:Tx,actor:Actor,noteId:string){
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',['visit-document-set:'+actor.userId+':'+noteId]);
}
async function source(tx:Tx,actor:Actor,b:{patientId:string;noteId:string}){
  const patient=await patientIdentity(tx,actor,b.patientId);
  const n=(await tx.query(`SELECT n.id,n.notes,n.sections,n.version,n.signed_at,n.appointment_id,
    (coalesce(a.scheduled_at,n.created_at) AT TIME ZONE current_setting('app.clinic_time_zone'))::date::text AS day,
    coalesce(nullif(a.appointment_type,''),'unlinked') AS visit_type
    FROM public.patient_notes n LEFT JOIN public.appointments a ON a.id=n.appointment_id AND a.patient_id=n.patient_id AND a.physician_id=n.physician_id
    WHERE n.id=$1 AND n.patient_id=$2 AND n.physician_id=$3 AND n.signed_at IS NOT NULL FOR SHARE OF n`,[b.noteId,b.patientId,actor.userId])).rows[0];
  if(!n)throw new WorkflowError(404,'A signed note on the active chart is required.');
  if((await tx.query(`SELECT 1 FROM public.consent_directives WHERE patient_id=$1 AND physician_id=$2
    AND effective_on<=public.clinic_today() AND (withdrawn_on IS NULL OR withdrawn_on>public.clinic_today()) LIMIT 1`,[b.patientId,actor.userId])).rowCount)
    throw new WorkflowError(409,'Review the active consent directive before preparing paperwork.');
  const adds=(await tx.query('SELECT id,body,created_at FROM public.note_addenda WHERE note_id=$1 AND physician_id=$2 ORDER BY created_at,id',[b.noteId,actor.userId])).rows;
  const {assessment,plan}=reviewedAssessmentAndPlan(n.notes,n.sections);
  return {hash:digest({patient,n,adds}),patientName:[patient.first_name,patient.last_name].join(' '),visitType:n.visit_type as string,hasAddenda:!!adds.length,
    signedText:String(n.notes??''),addenda:adds.map(a=>({at:a.created_at,body:String(a.body)})),
    items:kinds.map(kind=>({kind,title:titles[kind],content:paperworkText(kind,n.day,assessment,plan,!!adds.length)}))};
}
export async function paperworkAction(actor:Actor,action:string,raw:unknown){
  if(!['preview','prepare','verify'].includes(action))throw new WorkflowError(400,'Unknown paperwork action.');
  const save=action==='prepare'?parse(stage,raw):null;
  const verify=action==='verify'?parse(scope.extend({documentId:id,version:z.number().int().positive()}).strict(),raw):null;
  const b=save??verify??parse(scope,raw);
  return withActor(actor,async tx=>{
    if(save)await lockVisitDocuments(tx,actor,b.noteId);
    const s=await source(tx,actor,b);
    const params=[actor.userId,b.noteId,b.patientId];
    const existing=(await tx.query('SELECT id,kind,bundle_kind,bundle_source_hash,version FROM private.visit_document_drafts WHERE physician_id=$1 AND note_id=$2 AND patient_id=$3',params)).rows;
    if(verify){
      const doc=existing.find(d=>d.id===verify.documentId);
      if(!doc||doc.version!==verify.version||doc.bundle_source_hash!==s.hash)throw new WorkflowError(409,'The source or draft changed. Review the current signed note and addenda first.');
      return {verified:true};
    }
    const defaults=(await tx.query('SELECT kinds,version FROM private.visit_bundle_defaults WHERE physician_id=$1 AND visit_type=$2',[actor.userId,s.visitType])).rows[0];
    const items=s.items.map(item=>{const prior=existing.filter(d=>d.kind===item.kind||d.bundle_kind===item.kind);
      return {...item,existing:prior.length>0,stale:prior.some(p=>p.bundle_source_hash&&p.bundle_source_hash!==s.hash)};});
    if(!save)return {noteId:b.noteId,patientId:b.patientId,patientName:s.patientName,visitType:s.visitType,sourceHash:s.hash,hasAddenda:s.hasAddenda,addenda:s.addenda,signedText:s.signedText,
      defaultsVersion:defaults?.version??0,selected:defaults?.kinds??(s.visitType==='new-patient'?['gp_letter','patient_take_home']:['patient_take_home']),items};
    if(save.sourceHash!==s.hash)throw new WorkflowError(409,'The signed note, addenda, appointment or patient changed. Preview again.');
    const chosen=items.filter(i=>save.kinds.includes(i.kind)),fresh=chosen.filter(i=>!i.existing);
    if(existing.length+fresh.length>30)throw new WorkflowError(409,'Visit document limit reached. Review existing tabs first.');
    if(save.remember && JSON.stringify(defaults?.kinds)!==JSON.stringify(kinds.filter(k=>save.kinds.includes(k)))){
      const pref=await tx.query(`INSERT INTO private.visit_bundle_defaults(physician_id,visit_type,kinds)
        SELECT $1,$2,$3::text[] WHERE $4::integer=0 OR EXISTS(SELECT 1 FROM private.visit_bundle_defaults WHERE physician_id=$1 AND visit_type=$2)
        ON CONFLICT(physician_id,visit_type) DO UPDATE SET kinds=EXCLUDED.kinds,version=visit_bundle_defaults.version+1
        WHERE visit_bundle_defaults.version=$4 RETURNING version`,
        [actor.userId,s.visitType,kinds.filter(k=>save.kinds.includes(k)),save.defaultsVersion]);
      if(!pref.rowCount)throw new WorkflowError(409,'Your defaults changed. Preview again before saving them.');
    }
    for(const item of fresh){
      const docId=randomUUID();
      await tx.query(`INSERT INTO private.visit_document_drafts(id,physician_id,note_id,patient_id,kind,title,content,request_prompt,mutation_id,request_hash,bundle_kind,bundle_source_hash)
        VALUES($4,$1,$2,$3,$5,$6,$7,$8,$9,$10,$5,$11)`,[...params,docId,item.kind,item.title,item.content,'Review the signed visit and complete this unsigned '+item.title+'.',randomUUID(),digest(item),s.hash]);
      await tx.query("INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id,new_values) VALUES($1,$1,'insert','visit_document_drafts',$2,$3,$4::jsonb)",
        [actor.userId,docId,b.patientId,JSON.stringify({operation:'prepare_bundle',kind:item.kind,note_id:b.noteId})]);
    }
    return {noteId:b.noteId,patientId:b.patientId,created:fresh.map(i=>i.kind),kept:chosen.filter(i=>i.existing).map(i=>i.kind)};
  });
}

/** Rebinding a saved draft is always an explicit review of the current source. */
export async function currentPaperworkHash(tx:Tx,actor:Actor,b:{noteId:string;patientId:string}){
  return (await source(tx,actor,b)).hash;
}
