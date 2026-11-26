import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {PutObjectCommand,S3Client} from '@aws-sdk/client-s3';
import {withActor,type Actor} from '../../db.js';
import {clinicalEndpoint,clinicalObject} from '../../storage/config.js';
import {readOriginal,sourceIdentity} from '../../documents/object.js';
import {extractDocument,OCR_LANGUAGES,DocumentTextError,type ExtractedPage} from '../../documents/extract.js';
import {audit,chart,confirmedPatientIdentity,digest,id,parse,patientIdentityHash,WorkflowError,writing,type Tx} from './shared.js';
import {inspectIntakePdf,selectedPages,splitIntakePdf,suggestedCategory} from './intake-pdf.js';
const endpoint=clinicalEndpoint(),s3=new S3Client({region:process.env.AWS_REGION??'ca-central-1',...(endpoint?{endpoint,forcePathStyle:true}:{})});
interface Intake {id:string;physician_id:string;file_name:string;source_path:string;source_etag:string;source_hash:string;page_count:number|null;pages:ExtractedPage[];state:string;version:number;source:string;source_ref:string|null;received_at:Date|null;duplicate_of_intake_id:string|null;source_meta:Record<string,unknown>}
/** Only uploaded and inbound-fax rows have PDF pages the sorting workspace can split. */
function requiresPdf(row:Intake){if(row.source!=='upload'&&row.source!=='efax')throw new WorkflowError(409,'This held item has no PDF pages. Review the raw laboratory message; do not file it from the sorting workspace.');}
const base=z.object({id,version:z.number().int().positive()});
const pageList=z.array(z.number().int().min(1).max(20)).min(1).max(20);
let processing=0;
async function bounded<T>(work:()=>Promise<T>){if(processing>=2)throw new WorkflowError(503,'Document sorting is busy. Try again shortly.');processing++;try{return await work();}finally{processing--;}}
async function intake(tx:Tx,actor:Actor,intakeId:string,lock=false){const row=(await tx.query<Intake>(`SELECT * FROM public.document_intakes WHERE id=$1 AND physician_id=$2 ${lock?'FOR UPDATE':''}`,[intakeId,actor.userId])).rows[0];if(!row)throw new WorkflowError(404,'Incoming document not found.');return row;}
function current(row:Intake,version:number){if(row.version!==version||row.state!=='held')throw new WorkflowError(409,'This incoming document changed. Reload before continuing.');}
async function original(row:Intake,actor:Actor){if(await sourceIdentity(row.source_path,actor.userId)!==row.source_etag)throw new WorkflowError(409,'The original changed. Keep it on hold and upload the current file separately.');const bytes=await readOriginal(row.source_path,actor.userId,row.source_etag);if(byteHash(bytes)!==row.source_hash)throw new WorkflowError(409,'Original checksum changed. No pages were filed.');return bytes;}
async function unfiledPages(tx:Tx,actor:Actor,sourceHash:string,pages:number[]){
  if((await tx.query('SELECT f.id FROM public.document_intake_filings f JOIN public.patient_documents d ON d.id=f.document_id WHERE f.source_hash=$1 AND f.physician_id=$2 AND d.withdrawn_at IS NULL AND f.page_numbers && $3::integer[]',[sourceHash,actor.userId,pages])).rowCount)throw new WorkflowError(409,'A selected page is already filed, possibly from an identical upload. Review filing history before continuing.');
}
// Buffer is hashed as bytes, not as a JSON array.
import {createHash} from 'node:crypto';
const byteHash=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
export async function documentIntakeAction(actor:Actor,action:string,raw:unknown):Promise<unknown>{
  try{return await perform(actor,action,raw);}catch(error){if(error instanceof DocumentTextError)throw new WorkflowError(error.status,error.message);throw error;}
}
async function perform(actor:Actor,action:string,raw:unknown):Promise<unknown>{
  if(action==='position'){
    const body=parse(z.object({save:z.boolean().default(false),intakeId:id.nullable().optional(),state:z.enum(['held','filed','dismissed']).optional(),cursor:id.nullable().optional()}).strict(),raw);
    return withActor(actor,async tx=>{
      if(body.save){if(body.intakeId)await intake(tx,actor,body.intakeId);
        await tx.query(`INSERT INTO public.document_sorting_positions(physician_id,intake_id,queue_state,cursor_id) VALUES($1,$2,$3,$4)
          ON CONFLICT(physician_id) DO UPDATE SET intake_id=$2,queue_state=$3,cursor_id=$4,updated_at=now()`,[actor.userId,body.intakeId??null,body.state??'held',body.cursor??null]);}
      return {position:(await tx.query('SELECT intake_id,queue_state,cursor_id FROM public.document_sorting_positions WHERE physician_id=$1',[actor.userId])).rows[0]??null};
    });
  }
  if(action==='register'){
    const body=parse(z.object({id,key:z.string().max(500),fileName:z.string().trim().min(1).max(250)}).strict(),raw);
    const existing=await withActor(actor,async tx=>(await tx.query<Intake>('SELECT * FROM public.document_intakes WHERE (id=$1 OR source_path=$2) AND physician_id=$3',[body.id,body.key,actor.userId])).rows[0]);
    if(existing){if(existing.source_path!==body.key||existing.file_name!==body.fileName)throw new WorkflowError(409,'This intake ID belongs to another upload.');return {item:existing};}
    return bounded(async()=>{
      const etag=await sourceIdentity(body.key,actor.userId),bytes=await readOriginal(body.key,actor.userId,etag),info=await inspectIntakePdf(bytes);
      return withActor(actor,async tx=>{await writing(tx);
        if((await tx.query('SELECT id FROM public.patient_documents WHERE file_path=$1 AND physician_id=$2',[body.key,actor.userId])).rowCount)throw new WorkflowError(409,'That original is already filed. Upload an incoming original separately.');
        const row=(await tx.query('INSERT INTO public.document_intakes(id,physician_id,file_name,source_path,source_etag,source_hash,page_count) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',[body.id,actor.userId,body.fileName,body.key,etag,byteHash(bytes),info.pageCount])).rows[0];
        await audit(tx,actor,null,'document_intake_registered',body.id,{page_count:info.pageCount});return {item:row};});
    });
  }
  if(action==='list'){
    const body=parse(z.object({cursor:id.optional(),state:z.enum(['held','filed','dismissed']).default('held')}).strict(),raw);
    return withActor(actor,async tx=>{const rows=(await tx.query('SELECT id,file_name,page_count,state,version,created_at,source,source_ref,received_at,duplicate_of_intake_id,source_meta FROM public.document_intakes WHERE physician_id=$1 AND state=$2 AND ($3::uuid IS NULL OR id>$3) ORDER BY id LIMIT 21',[actor.userId,body.state,body.cursor??null])).rows;return {items:rows.slice(0,20),nextCursor:rows.length>20?rows[19].id:null};});
  }
  if(action==='read'){
    const body=parse(z.object({id}).strict(),raw);
    return withActor(actor,async tx=>{const row=await intake(tx,actor,body.id);await tx.query("SET LOCAL app.document_correction_read='on'");
      // Exact-byte duplicate uploads share page numbering. Show all their
      // filings, including the intake of origin, before the clinician selects.
      const filings=(await tx.query('SELECT f.id,f.intake_id,f.document_id,f.patient_id,f.page_numbers,d.file_name,d.withdrawn_at,p.first_name,p.last_name FROM public.document_intake_filings f JOIN public.patient_documents d ON d.id=f.document_id JOIN public.patients p ON p.id=f.patient_id WHERE f.source_hash=$1 AND f.physician_id=$2 AND d.physician_id=$2 AND p.physician_id=$2 ORDER BY f.created_at,f.id',[row.source_hash,actor.userId])).rows;
      const duplicates=(await tx.query('SELECT id,file_name,state FROM public.document_intakes WHERE source_hash=$1 AND physician_id=$2 AND id<>$3 ORDER BY created_at LIMIT 11',[row.source_hash,actor.userId,row.id])).rows;
      return {item:row,filings,duplicates:duplicates.slice(0,10),duplicatesLimited:duplicates.length>10};});
  }
  if(action==='preview'||action==='extract'){
    const body=parse(base.extend({language:z.enum(Object.keys(OCR_LANGUAGES) as ['en','fr','es','pt','zh','ja','it']).default('en')}).strict(),raw);
    const row=await withActor(actor,tx=>intake(tx,actor,body.id));current(row,body.version);requiresPdf(row);
    return bounded(async()=>{const bytes=await original(row,actor);
      if(action==='preview')return {pdfBase64:bytes.toString('base64')};
      const pages=await extractDocument(bytes,body.language);
      return withActor(actor,async tx=>{const latest=await intake(tx,actor,body.id,true);current(latest,body.version);await writing(tx);
        if(await sourceIdentity(latest.source_path,actor.userId)!==latest.source_etag)throw new WorkflowError(409,'The original changed during extraction.');
        await tx.query('UPDATE public.document_intakes SET pages=$2::jsonb,version=version+1,updated_at=now() WHERE id=$1',[body.id,JSON.stringify(pages)]);
        return {saved:true};});});
  }
  if(action==='candidates'){
    const body=parse(base.extend({pages:pageList,query:z.string().trim().max(100).default('')}).strict(),raw);
    return withActor(actor,async tx=>{const row=await intake(tx,actor,body.id);current(row,body.version);requiresPdf(row);const pages=selectedPages(body.pages,row.page_count!);
      const text=row.pages.filter(p=>pages.includes(p.page)).map(p=>p.text).join('\n').toLocaleLowerCase();
      const pattern=`%${body.query.replace(/[\\%_]/g,'\\$&')}%`;
      const rows=(await tx.query(`SELECT id,first_name,last_name,date_of_birth,
        (date_of_birth IS NOT NULL AND position(date_of_birth::text in $3)>0) AS date_found
        FROM public.patients WHERE physician_id=$1 AND archived_at IS NULL AND
        (($2<>'' AND length($2)>=2 AND (first_name||' '||last_name ILIKE $4 OR date_of_birth::text=$2)) OR
        ($2='' AND length(first_name)>1 AND length(last_name)>1 AND position(lower(first_name) in $3)>0 AND position(lower(last_name) in $3)>0))
        ORDER BY last_name,first_name,id LIMIT 11`,[actor.userId,body.query,text,pattern])).rows;
      return {items:rows.slice(0,10).map(row=>({...row,identityHash:patientIdentityHash(row)})),limited:rows.length>10,suggestedCategory:suggestedCategory(text)};});
  }
  if(action==='dismiss'){
    const body=parse(base.extend({confirmed:z.literal(true)}).strict(),raw);
    return withActor(actor,async tx=>{const row=await intake(tx,actor,body.id,true);current(row,body.version);await writing(tx);await tx.query("UPDATE public.document_intakes SET state='dismissed',version=version+1,updated_at=now() WHERE id=$1",[body.id]);await audit(tx,actor,null,'document_intake_dismissed',body.id);return {saved:true};});
  }
  if(action==='save'){
    const body=parse(base.extend({mutationId:id,draft:z.object({pages:z.array(z.number().int().min(1).max(20)).max(20),patientId:id.nullable(),title:z.string().max(200),category:z.enum(['general','lab','imaging','referral','discharge'])}).strict()}).strict(),raw);
    return withActor(actor,async tx=>{const row=await intake(tx,actor,body.id,true);requiresPdf(row);const prior=(await tx.query('SELECT draft_mutation_id,draft_request_hash FROM public.document_intakes WHERE id=$1 AND physician_id=$2',[body.id,actor.userId])).rows[0],hash=digest(body);
      if(prior.draft_mutation_id===body.mutationId){if(prior.draft_request_hash!==hash)throw new WorkflowError(409,'Retry content changed.');return {version:row.version};}
      current(row,body.version);if(body.draft.pages.length)selectedPages(body.draft.pages,row.page_count!);if(body.draft.patientId)await chart(tx,actor,body.draft.patientId);await writing(tx);
      const updated=(await tx.query('UPDATE public.document_intakes SET draft=$2::jsonb,draft_mutation_id=$3,draft_request_hash=$4,version=version+1,updated_at=now() WHERE id=$1 RETURNING version',[body.id,JSON.stringify(body.draft),body.mutationId,hash])).rows[0];return {version:updated.version};});
  }
  if(action!=='file')throw new WorkflowError(400,'Unknown document sorting action.');
  const body=parse(base.extend({mutationId:id,patientId:id,patientIdentityHash:z.string().length(64),pages:pageList,title:z.string().trim().min(1).max(200),category:z.enum(['general','lab','imaging','referral','discharge']),identityConfirmed:z.literal(true),pagesConfirmed:z.literal(true),staticCopyConfirmed:z.literal(true)}).strict(),raw);
  const hash=digest(body);
  const previous=async(tx:Tx)=>(await tx.query('SELECT document_id,request_hash FROM public.document_intake_filings WHERE id=$1 AND physician_id=$2',[body.mutationId,actor.userId])).rows[0];
  const replay=await withActor(actor,previous);if(replay){if(replay.request_hash!==hash)throw new WorkflowError(409,'This retry ID names different filing instructions.');return {documentId:replay.document_id};}
  const row=await withActor(actor,async tx=>{
    await confirmedPatientIdentity(tx,actor,body.patientId,body.patientIdentityHash);
    const incoming=await intake(tx,actor,body.id);current(incoming,body.version);requiresPdf(incoming);
    await unfiledPages(tx,actor,incoming.source_hash,selectedPages(body.pages,incoming.page_count!));return incoming;
  });
  return bounded(async()=>{
    const bytes=await original(row,actor),pages=selectedPages(body.pages,row.page_count!),output=await splitIntakePdf(bytes,pages),outputHash=byteHash(output);
    const key=`${actor.userId}/intake-copies/${body.mutationId}.pdf`;
    // A lost response may leave this deterministic object. Reuse only exact bytes.
    try{await s3.send(new PutObjectCommand({...clinicalObject(key),Body:output,ContentType:'application/pdf',ContentLength:output.length,ServerSideEncryption:'AES256',IfNoneMatch:'*'}),{abortSignal:AbortSignal.timeout(15000)});}
    catch(error){if((error as {$metadata?:{httpStatusCode?:number}}).$metadata?.httpStatusCode!==412)throw new WorkflowError(503,'The chart copy could not be stored. Nothing was filed; retry the same request.');const etag=await sourceIdentity(key,actor.userId);if(byteHash(await readOriginal(key,actor.userId,etag))!==outputHash)throw new WorkflowError(409,'The saved copy differs from this request. Do not overwrite it.');}
    return withActor(actor,async tx=>{const latest=await intake(tx,actor,body.id,true);const repeated=await previous(tx);if(repeated){if(repeated.request_hash!==hash)throw new WorkflowError(409,'Retry content changed.');return {documentId:repeated.document_id};}current(latest,body.version);const patient=await confirmedPatientIdentity(tx,actor,body.patientId,body.patientIdentityHash);await writing(tx);
      if(await sourceIdentity(latest.source_path,actor.userId)!==latest.source_etag)throw new WorkflowError(409,'The original changed. Nothing was filed.');
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`intake-file:${actor.userId}:${row.source_hash}`]);
      await unfiledPages(tx,actor,row.source_hash,pages);
      const documentId=randomUUID();
      await tx.query("INSERT INTO public.patient_documents(id,physician_id,patient_id,patient_name,file_name,file_path,file_type,file_size,category,description) VALUES($1,$2,$3,$4,$5,$6,'application/pdf',$7,$8,$9)",[documentId,actor.userId,body.patientId,`${patient.first_name} ${patient.last_name}`,`${body.title}.pdf`,key,output.length,body.category==='lab'?'lab-report':body.category,`Clinician-filed static page copy. Original pages: ${pages.join(', ')}. Text extraction requires separate review.`]);
      await tx.query('INSERT INTO public.document_intake_filings(id,physician_id,patient_id,intake_id,document_id,page_numbers,source_hash,output_hash,request_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[body.mutationId,actor.userId,body.patientId,body.id,documentId,pages,row.source_hash,outputHash,hash]);
      const count=Number((await tx.query('SELECT coalesce(sum(cardinality(f.page_numbers)),0) AS n FROM public.document_intake_filings f JOIN public.patient_documents d ON d.id=f.document_id WHERE f.intake_id=$1 AND f.physician_id=$2 AND d.withdrawn_at IS NULL',[body.id,actor.userId])).rows[0].n);
      await tx.query("UPDATE public.document_intakes SET state=$2,draft='{}',draft_mutation_id=NULL,draft_request_hash=NULL,version=version+1,updated_at=now() WHERE id=$1",[body.id,count===row.page_count?'filed':'held']);
      await audit(tx,actor,body.patientId,'document_intake_filed',body.mutationId,{page_count:pages.length,document_id:documentId});return {documentId};
    });
  });
}
