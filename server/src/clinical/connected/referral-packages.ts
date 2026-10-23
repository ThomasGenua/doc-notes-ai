import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Actor } from '../../db.js';
import { readOriginal, sourceIdentity } from '../../documents/object.js';
import { composeLetterPdf, type LetterPresentation } from '../letter-pdf.js';
import { readPresentation } from '../../letters/letterhead.js';
import { claimsAttachment } from '../../letters/attachments.js';
import { practiceTransaction } from './practice-work.js';
import { chart, confirmedPatientIdentity, digest, id, parse, patientIdentity, patientIdentityHash, WorkflowError, type Tx } from './shared.js';
import { readSources, sourceHash, type Selection } from './sources.js';
import { inspectIntakePdf } from './intake-pdf.js';
import { storedZip } from './stored-zip.js';
const sha=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
let preparing=0;
async function bounded<T>(fn:()=>Promise<T>){if(preparing>=2)throw new WorkflowError(503,'Package preparation is busy. Retry shortly.');preparing++;try{return await fn();}finally{preparing--;}}
const selected=z.array(z.object({id,kind:z.enum(['note','document'])}).strict()).max(10).refine(v=>new Set(v.map(s=>`${s.kind}:${s.id}`)).size===v.length);
const short=z.string().trim().min(1).max(300);
const request=z.object({id,patientId:id,workId:id,workVersion:z.number().int().positive(),patientIdentityHash:z.string().length(64),
  title:short,recipient:short,destination:short,text:z.string().trim().min(1).max(30000),sources:selected,
  requirements:z.array(z.object({requirement:short,resolution:z.string().trim().min(1).max(600)}).strict()).min(1).max(20),confirmed:z.literal(true)}).strict();
type Content=z.infer<typeof request>&{workHash:string;manifest:Array<{file:string;label:string;kind:string;sha256:string}>};
interface Package {id:string;patient_id:string;work_id:string;content:Content;source_hash:string;request_hash:string;letter_pdf:Buffer;bundle:Buffer;bundle_hash:string;state:string;version:number}
async function preparedWork(tx:Tx,actor:Actor,patientId:string,workId:string){
  const row=(await tx.query('SELECT id,title,content,response,disposition,state,version FROM public.practice_work_items WHERE id=$1 AND patient_id=$2 AND physician_id=$3 AND kind=\'referral\' FOR SHARE',[workId,patientId,actor.userId])).rows[0];
  if(!row||!row.response||!['reviewed','closed'].includes(row.state))throw new WorkflowError(409,'A reviewed referral preparation for this patient is required.');
  return {...row,hash:digest({content:row.content,response:row.response,review:row.disposition?.outcome})};
}
async function sourcesNow(tx:Tx,actor:Actor,patientId:string,sources:Selection){
  // Lock underlying clinical rows against correction, review and signing changes.
  for(const source of [...sources].sort((a,b)=>a.id.localeCompare(b.id))){
    const table=source.kind==='note'?'patient_notes':'patient_documents';
    await tx.query(`SELECT id FROM public.${table} WHERE id=$1 AND patient_id=$2 AND physician_id=$3 FOR SHARE`,[source.id,patientId,actor.userId]);
    if(source.kind==='document')await tx.query('SELECT id FROM public.document_text_reviews WHERE document_id=$1 AND patient_id=$2 AND physician_id=$3 FOR SHARE',[source.id,patientId,actor.userId]);
  }
  return sources.length?readSources(tx,actor,patientId,sources):[];
}
async function current(tx:Tx,actor:Actor,row:Package){
  await confirmedPatientIdentity(tx,actor,row.patient_id,row.content.patientIdentityHash);
  const work=await preparedWork(tx,actor,row.patient_id,row.work_id);
  if(work.hash!==row.content.workHash||sourceHash(await sourcesNow(tx,actor,row.patient_id,row.content.sources))!==row.source_hash)throw new WorkflowError(409,'A reviewed source changed or became unavailable. Prepare and review a new package.');
}
async function event(tx:Tx,actor:Actor,row:Package,mutationId:string,operation:string,payload:unknown,hash:string){
  await tx.query('INSERT INTO public.referral_package_events(id,physician_id,patient_id,package_id,operation,payload,request_hash) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7)',[mutationId,actor.userId,row.patient_id,row.id,operation,JSON.stringify(payload),hash]);
}
export async function referralPackageAction(actor:Actor,action:string,raw:unknown):Promise<unknown>{
  if(action==='context'){
    const body=parse(z.object({patientId:id,workId:id}).strict(),raw);
    return practiceTransaction(actor,async tx=>{const patient=await patientIdentity(tx,actor,body.patientId);const work=await preparedWork(tx,actor,body.patientId,body.workId);
      return {patient,patientIdentityHash:patientIdentityHash(patient),work,packages:(await tx.query('SELECT id,state,version,created_at,content->>\'title\' AS title FROM public.referral_packages WHERE patient_id=$1 AND work_id=$2 AND physician_id=$3 ORDER BY created_at DESC,id LIMIT 21',[body.patientId,body.workId,actor.userId])).rows};});
  }
  if(action==='prepare'){
    const body=parse(request,raw);
    if(!body.sources.length&&claimsAttachment(body.text))throw new WorkflowError(400,'The letter claims attachments but none were selected.');
    return bounded(()=>practiceTransaction(actor,async tx=>{
      const patient=await confirmedPatientIdentity(tx,actor,body.patientId,body.patientIdentityHash);
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`referral-package:${body.id}`]);
      const old=(await tx.query<Package>('SELECT * FROM public.referral_packages WHERE id=$1 AND physician_id=$2',[body.id,actor.userId])).rows[0];
      if(old){if(old.request_hash!==digest(body))throw new WorkflowError(409,'This package retry names different contents.');return {id:old.id,version:old.version};}
      const work=await preparedWork(tx,actor,body.patientId,body.workId);if(work.version!==body.workVersion)throw new WorkflowError(409,'Referral preparation changed. Reload it.');
      const sources=await sourcesNow(tx,actor,body.patientId,body.sources),presentation=await readPresentation(tx,actor.userId),createdAt=new Date();
      const files:Array<{name:string;bytes:Buffer}>=[],manifest:Content['manifest']=[];
      const render=(text:string,title:string,attachments:Array<{fileName:string}>,head:LetterPresentation=presentation)=>composeLetterPdf({kind:'referral_letter',title,text,patientName:`${patient.first_name} ${patient.last_name}`,patientDateOfBirth:patient.date_of_birth,recipient:body.recipient,documentLanguage:'en',createdAt,draft:false,presentation:head,attachments,signatureApplied:false});
      for(const [index,source] of sources.entries()){
        let bytes:Buffer;
        if(source.kind==='document'){
          const document=(await tx.query('SELECT d.file_path,d.file_type,r.source_etag FROM public.patient_documents d JOIN public.document_text_reviews r ON r.document_id=d.id AND r.patient_id=d.patient_id AND r.physician_id=d.physician_id WHERE d.id=$1 AND d.patient_id=$2 AND d.physician_id=$3 AND d.withdrawn_at IS NULL AND r.state=\'approved\'',[source.id,body.patientId,actor.userId])).rows[0];
          if(!document||document.file_type!=='application/pdf')throw new WorkflowError(422,'Only signed note copies and approved static PDF originals can be packaged.');
          if(await sourceIdentity(document.file_path,actor.userId)!==document.source_etag)throw new WorkflowError(409,'Original changed after review.');
          bytes=await readOriginal(document.file_path,actor.userId,document.source_etag);await inspectIntakePdf(bytes);
        }else bytes=await render(`SIGNED NOTE COPY\nSource: ${source.label}\nRecord date: ${source.sourceDate}\n\n${source.content}`,source.label,[]);
        if(files.reduce((size,file)=>size+file.bytes.length,0)+bytes.length>35*1024*1024)throw new WorkflowError(413,'Selected attachments exceed 35 MB. Choose fewer records.');
        const file=`attachment-${index+1}.pdf`;files.push({name:file,bytes});manifest.push({file,label:source.label,kind:source.kind==='document'?'unchanged complete PDF original':'signed note text copy',sha256:sha(bytes)});
      }
      const letter=await render(`${body.text}\n\nVerified destination: ${body.destination}`,body.title,manifest.map(m=>({fileName:m.file})));
      const content:Content={...body,workHash:work.hash,manifest};
      const manifestText=JSON.stringify({packageId:body.id,patient:`${patient.first_name} ${patient.last_name}`,recipient:body.recipient,destination:body.destination,requirements:body.requirements,
        warning:'Export is not transmission. Document attachments include ALL original pages, not just reviewed text selections. No signature image was applied.',files:[{file:'referral-letter.pdf',sha256:sha(letter)},...manifest]},null,2);
      let bundle:Buffer;try{bundle=storedZip([{name:'referral-letter.pdf',bytes:letter},{name:'manifest.json',bytes:Buffer.from(manifestText)},...files]);}catch{throw new WorkflowError(413,'The package exceeds the 40 MB limit. Choose fewer attachments.');}
      await tx.query('INSERT INTO public.referral_packages(id,physician_id,patient_id,work_id,content,source_hash,request_hash,letter_pdf,bundle,bundle_hash) VALUES($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10)',[body.id,actor.userId,body.patientId,body.workId,JSON.stringify(content),sourceHash(sources),digest(body),letter,bundle,sha(bundle)]);
      return {id:body.id,version:1};
    }));
  }
  if(!['read','approve','download','withdraw','manual-transmission'].includes(action))throw new WorkflowError(400,'Unknown referral package action.');
  const body=parse(z.object({id,patientId:id,version:z.number().int().positive().optional(),mutationId:id.optional(),confirmed:z.literal(true).optional(),
    evidence:z.object({destination:short,occurredAt:z.string().datetime({offset:true}),reference:short}).strict().optional()}).strict(),raw);
  return practiceTransaction(actor,async tx=>{
    await chart(tx,actor,body.patientId);
    const row=(await tx.query<Package>('SELECT * FROM public.referral_packages WHERE id=$1 AND patient_id=$2 AND physician_id=$3 FOR UPDATE',[body.id,body.patientId,actor.userId])).rows[0];
    if(!row)throw new WorkflowError(404,'Package not found.');
    if(action==='read'){
      await current(tx,actor,row);if(row.state==='withdrawn')throw new WorkflowError(409,'This package was withdrawn.');
      return {id:row.id,state:row.state,version:row.version,content:row.content,pdfBase64:row.letter_pdf.toString('base64'),events:(await tx.query('SELECT operation,payload,created_at FROM public.referral_package_events WHERE package_id=$1 AND physician_id=$2 ORDER BY created_at,id',[row.id,actor.userId])).rows};
    }
    if(!body.confirmed||!body.mutationId)throw new WorkflowError(400,'Explicit confirmation and retry identity are required.');
    const hash=digest({action,body}),prior=(await tx.query('SELECT request_hash FROM public.referral_package_events WHERE id=$1 AND package_id=$2 AND physician_id=$3',[body.mutationId,row.id,actor.userId])).rows[0];
    if(prior&&prior.request_hash!==hash)throw new WorkflowError(409,'This retry names different package evidence.');
    if(prior&&action!=='download')return {id:row.id,already:true};
    if(row.version!==body.version)throw new WorkflowError(409,'The package changed. Reload before continuing.');
    if(action==='withdraw'){
      if(row.state==='withdrawn')throw new WorkflowError(409,'Already withdrawn.');
      await tx.query("UPDATE public.referral_packages SET state='withdrawn',version=version+1 WHERE id=$1",[row.id]);
    }else{
      await current(tx,actor,row);
      if(action==='approve'){
        if(row.state!=='draft')throw new WorkflowError(409,'Only a draft can be approved.');
        await tx.query("UPDATE public.referral_packages SET state='approved',version=version+1 WHERE id=$1",[row.id]);
      }else if(row.state!=='approved')throw new WorkflowError(409,'Approve the exact letter, complete attachments, patient, destination and checklist first.');
      if(action==='manual-transmission'&&(!body.evidence||body.evidence.destination!==row.content.destination||Date.parse(body.evidence.occurredAt)>Date.now()))throw new WorkflowError(400,'Record past manual evidence for this exact destination. This is not a verified delivery receipt.');
    }
    if(!prior)await event(tx,actor,row,body.mutationId,action,action==='manual-transmission'?{...body.evidence,status:'manually-recorded-unverified'}:{bundleHash:row.bundle_hash},hash);
    return action==='download'?{zipBase64:row.bundle.toString('base64'),fileName:'reviewed-referral-package.zip',sha256:row.bundle_hash,transmitted:false}:{id:row.id};
  });
}
