import type pg from 'pg';
import {resolveSources} from '../forms/sources.js';
import {digest} from './connected/shared.js';
import {currentIntake} from './connected/intake.js';
import type {ChartChange,CoverageNote,SourceType} from './chart-changes.js';
import type {SourceFingerprintEntry} from './brief-freshness.js';

const LIMIT=5,EXCERPT=1200;
/** Bounded, attributed source snapshots, never diagnoses or inferred completion. */
export async function briefSupplements(tx:Pick<pg.PoolClient,'query'>,patientId:string,physicianId:string,from:string|null,appointmentAt:Date){
  const changes:ChartChange[]=[],fingerprint:SourceFingerprintEntry[]=[],coverage:CoverageNote[]=[];
  const add=(id:string,type:SourceType,label:string,text:string,recordedAt:Date|string,version:number|null,hash:unknown)=>{
    const excerpt=text.slice(0,EXCERPT)+(text.length>EXCERPT?'\n[Excerpt truncated; open the original record.]':'');
    changes.push({kind:'record-update',summary:label,sources:[{id,type,clinicalDate:null,recordedAt:new Date(recordedAt).toISOString(),version,excerpt}],conflict:false});
    fingerprint.push({id,type,version,recordedAt:new Date(recordedAt).toISOString(),contentHash:digest(hash)});
  };
  const docs=(await tx.query(`SELECT d.id,d.file_name,d.uploaded_at,r.version,r.updated_at FROM public.patient_documents d
    JOIN public.document_text_reviews r ON r.document_id=d.id AND r.patient_id=d.patient_id AND r.physician_id=d.physician_id
    WHERE d.patient_id=$1 AND d.physician_id=$2 AND d.withdrawn_at IS NULL AND r.state='approved'
      AND ($3::timestamptz IS NULL OR r.updated_at>$3 OR d.uploaded_at>$3)
    ORDER BY r.updated_at DESC,d.id LIMIT 6`,[patientId,physicianId,from])).rows;
  let unavailable=0;
  for(const row of docs.slice(0,LIMIT)){
    // Re-check the approved text against its actual stored original, not just
    // the review flag. Never turn an unavailable original into an empty finding.
    const resolved=await resolveSources(tx,patientId,[{id:row.id,kind:'document'}],physicianId);
    const source=resolved.sources[0];
    if(resolved.error||!source||source.unreadableReason){unavailable++;fingerprint.push({id:row.id,type:'imported-document',version:row.version,recordedAt:row.updated_at.toISOString(),contentHash:'unavailable'});continue;}
    add(row.id,'imported-document',`Reviewed document: ${row.file_name} (record date only; not a clinical event date)`,source.content,row.updated_at,row.version,source);
  }
  coverage.push({category:'Imported documents and reports',available:unavailable===0,truncated:docs.length>LIMIT,reason:unavailable?'One or more approved originals could not be verified. Open those documents separately.':'Only recently uploaded or reviewed, approved text is included. Excerpts are limited to 1,200 characters.'});
  const intakes=(await tx.query(`SELECT i.* FROM public.visit_intakes i JOIN public.appointments a ON a.id=i.appointment_id AND a.patient_id=i.patient_id AND a.physician_id=i.physician_id
    WHERE i.patient_id=$1 AND i.physician_id=$2 AND a.scheduled_at=$3 ORDER BY i.created_at DESC,i.id LIMIT 6`,[patientId,physicianId,appointmentAt])).rows;
  let unreviewed=0;
  for(const row of intakes.slice(0,LIMIT)){
    const current=await currentIntake(tx,row);
    const reviewed=(await tx.query('SELECT id FROM public.visit_intake_reviews WHERE intake_id=$1 AND patient_id=$2 AND physician_id=$3 AND content_hash=$4',[row.id,patientId,physicianId,current.content_hash])).rowCount;
    fingerprint.push({id:row.id,type:'intake-review-state',version:current.revision,recordedAt:current.created_at.toISOString(),contentHash:digest({hash:current.content_hash,reviewed:!!reviewed})});
    if(!reviewed){unreviewed++;continue;}
    add(row.id,'visit-intake','Reviewed pre-visit intake: patient-reported, not confirmed clinical findings',JSON.stringify(current.answers),current.created_at,current.revision,current.content_hash);
  }
  coverage.push({category:'Reviewed pre-visit intake',available:true,truncated:intakes.length>LIMIT,reason:unreviewed?'Unreviewed or corrected answers were excluded. Review the current intake before regenerating.':'Current reviewed answers only; still patient-reported. Excerpts may be truncated.'});
  const referrals=(await tx.query(`SELECT id,specialist_name,specialty,reason,status,updated_at FROM public.referrals WHERE patient_id=$1 AND physician_id=$2
    AND ($3::timestamptz IS NULL OR updated_at>$3) ORDER BY updated_at DESC,id LIMIT 6`,[patientId,physicianId,from])).rows;
  for(const row of referrals.slice(0,LIMIT))add(row.id,'referral',`Referral recorded status: ${row.status}; not evidence a consultation occurred`,JSON.stringify({specialist:row.specialist_name,specialty:row.specialty,reason:row.reason,status:row.status}),row.updated_at,null,row);
  coverage.push({category:'Referral updates',available:true,truncated:referrals.length>LIMIT});
  const messages=(await tx.query(`SELECT id,subject,content,created_at FROM public.portal_messages WHERE patient_id=$1 AND physician_id=$2 AND sender_type='patient'
    AND NOT public.portal_message_withdrawn(thread_root_id) AND ($3::timestamptz IS NULL OR created_at>$3) ORDER BY created_at DESC,id LIMIT 6`,[patientId,physicianId,from])).rows;
  for(const row of messages.slice(0,LIMIT))add(row.id,'patient-message','Patient portal reply: patient-reported, not a verified clinical finding',`${row.subject}\n${row.content}`,row.created_at,null,row);
  coverage.push({category:'Patient replies',available:true,truncated:messages.length>LIMIT});
  return {changes,fingerprint,coverage};
}
