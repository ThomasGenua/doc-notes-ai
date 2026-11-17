import {after,before,describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {createServer,type Server} from 'node:http';
import {PDFDocument,PDFName,StandardFonts} from 'pdf-lib';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {checkDocumentTools} from '../../documents/native-tools.js';
// Same readiness check the server uses: pdfinfo, pdftotext, pdftoppm and tesseract (with English OCR) must all be installed.
const missingTools=(await checkDocumentTools(['en'])).filter(check=>!check.ready).map(check=>check.missingLanguages.length?`${check.tool} (${check.missingLanguages.join(', ')} language data)`:check.tool);
const needsPdfText=missingTools.length?{skip:`document processing tools are not installed: ${missingTools.join(', ')}`}:{};

interface Listed{items:Array<{id:string}>}
interface Impact{patientIdentityHash:string;impactHash:string;impact:{tasks:Array<{id:string}>;messages:Array<{id:string}>;careCases:unknown[];expectedResults:unknown[];briefs:unknown[];results:Array<{id:string}>}}
interface Resolution{work:{version:number;state:string};keys:string[];patientIdentityHash:string;history:unknown[]}
interface Bundle{documents_manifest:Array<{id:string}>;document_intake_filings:Array<{document_id:string}>;document_message_releases:Array<{review_id:string}>;portal_messages:Array<{id:string}>;follow_up_tasks:Array<{id:string}>;care_cases:Array<{id:string}>;care_case_tasks:Array<{id:string}>;result_message_releases:Array<{result_id:string}>;pre_visit_briefs:Array<{appointment_id:string}>;workflow_history:Array<{kind:string}>}

describe('reviewed portal delivery and document sorting',{skip:!process.env.DATABASE_URL},()=>{
  let db:typeof import('../../db.js'),messages:typeof import('./document-messages.js'),actions:typeof import('./document-actions.js'),intakes:typeof import('./document-intake.js'),pdf:typeof import('./intake-pdf.js'),storage:Server;
  const owner={userId:randomUUID(),email:`${randomUUID()}@test.local`},other={userId:randomUUID(),email:`${randomUUID()}@test.local`},portal={userId:randomUUID(),email:`${randomUUID()}@test.local`};
  const patient=randomUUID(),second=randomUUID(),documentId=randomUUID(),account=randomUUID();
  const objects=new Map<string,{bytes:Buffer;etag:string}>();let originalBytes:Buffer,onPut:(()=>Promise<void>)|null=null;const key=`${owner.userId}/${randomUUID()}.pdf`;
  const hash=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
  const store=(path:string,bytes:Buffer)=>objects.set(path,{bytes,etag:`"${hash(bytes)}"`});
  const quote='Please arrange follow-up with the clinic to discuss this report.';
  before(async()=>{
    const source=await PDFDocument.create(),font=await source.embedFont(StandardFonts.Helvetica);
    for(const text of ['Synthetic Alpha 1980-01-02 - referral report','Synthetic Beta 1981-02-03 - different patient']){const page=source.addPage([612,792]);page.drawText(text,{x:42,y:700,size:14,font});}
    originalBytes=Buffer.from(await source.save());store(key,originalBytes);
    const documentKey=`${owner.userId}/${documentId}.pdf`;store(documentKey,originalBytes);
    storage=createServer(async(req,res)=>{const path=decodeURIComponent(new URL(req.url!,'http://localhost').pathname).replace(/^\/[^/]+\//,'');
      if(req.method==='PUT'){const chunks:Buffer[]=[];for await(const part of req)chunks.push(Buffer.from(part));if(objects.has(path)&&req.headers['if-none-match']==='*'){res.writeHead(412);res.end();return;}if(onPut){const hook=onPut;onPut=null;await hook();}store(path,Buffer.concat(chunks));res.writeHead(200,{ETag:objects.get(path)!.etag});res.end();return;}
      const object=objects.get(path);if(!object){res.writeHead(404);res.end();return;}if(req.headers['if-match']&&req.headers['if-match']!==object.etag){res.writeHead(412);res.end();return;}
      res.writeHead(200,{ETag:object.etag,'Content-Length':object.bytes.length,'Content-Type':'application/pdf'});res.end(req.method==='HEAD'?undefined:object.bytes);
    });await new Promise<void>(resolve=>storage.listen(0,'127.0.0.1',resolve));
    process.env.S3_ENDPOINT=`http://127.0.0.1:${(storage.address() as {port:number}).port}`;process.env.AWS_ACCESS_KEY_ID??='synthetic';process.env.AWS_SECRET_ACCESS_KEY??='synthetic';
    db=await import('../../db.js');messages=await import('./document-messages.js');actions=await import('./document-actions.js');intakes=await import('./document-intake.js');pdf=await import('./intake-pdf.js');
    await db.withoutActor(async tx=>{for(const actor of [owner,other,portal])await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())',[actor.userId,actor.email]);
      await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name,date_of_birth) VALUES($1,$3,'Synthetic','Alpha','1980-01-02'),($2,$3,'Synthetic','Beta','1981-02-03')",[patient,second,owner.userId]);
      await tx.query('INSERT INTO public.patient_portal_accounts(id,patient_id,email,is_active) VALUES($1,$2,$3,true)',[account,patient,portal.email]);
      await tx.query("INSERT INTO public.patient_documents(id,physician_id,patient_id,patient_name,file_name,file_path,file_type,file_size) VALUES($1,$2,$3,'Synthetic Alpha','report.pdf',$4,'application/pdf',$5)",[documentId,owner.userId,patient,documentKey,originalBytes.length]);
      await tx.query("SET LOCAL app.document_text_write='on'");await tx.query(`INSERT INTO public.document_text_reviews(document_id,physician_id,patient_id,source_path,source_etag,language,state,pages,reviewed_at) VALUES($1,$2,$3,$4,$5,'en','approved',$6::jsonb,now())`,[documentId,owner.userId,patient,documentKey,objects.get(documentKey)!.etag,JSON.stringify([{page:1,method:'embedded',text:quote,reviewedText:quote,included:true,reviewed:true}])]);
    });
  });
  after(async()=>{if(storage)await new Promise<void>(resolve=>storage.close(()=>resolve()));await db?.withoutActor(async tx=>{await tx.query("SET LOCAL app.allow_destructive_purge='on'");await tx.query('DELETE FROM public.portal_messages WHERE physician_id=$1',[owner.userId]);await tx.query('DELETE FROM public.patient_documents WHERE physician_id=$1',[owner.userId]);await tx.query('DELETE FROM public.patients WHERE id=ANY($1)',[[patient,second]]);await tx.query('DELETE FROM public.users WHERE id=ANY($1)',[[owner.userId,other.userId,portal.userId]]);});await db?.pool.end();if(db?.adminPool!==db?.pool)await db?.adminPool.end();});
  type Prepared={sourceHash:string;patientIdentityHash:string;portalAccountIds:string[];portalAccessHash:string;release:{message_id:string;read_at:string|null;replied_at:string|null}|null;composer:{version:number;content:string}|null};
  let reviewId:string,actionId:string,sendBody:Record<string,unknown>,sentId:string,intakeId:string,duplicateId:string;
  const messageScope=()=>({patientId:patient,reviewId,actionId});
  const prepared=()=>messages.documentMessageAction(owner,'prepare',messageScope()) as Promise<Prepared>;
  const readIntake=(id=intakeId)=>intakes.documentIntakeAction(owner,'read',{id}) as Promise<{item:{version:number;state:string;draft:{title?:string}};filings:Array<{intake_id:string;document_id:string;page_numbers:number[];withdrawn_at:string|null}>;duplicates:unknown[]}>;
  const identityFor=async(patientId:string)=>{const {patientIdentity,patientIdentityHash}=await import('./shared.js');return db.withActor(owner,async tx=>patientIdentityHash(await patientIdentity(tx,owner,patientId)));};
  it('uses a restricted database role and creates an approved unsent message proposal',async()=>{
    const role=(await db.pool.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];assert.equal(role.rolsuper,false);assert.equal(role.rolbypassrls,false);
    const data=await actions.documentActions(owner,'prepare',{patientId:patient,documentId}) as {sourceHash:string};reviewId=randomUUID();actionId=randomUUID();
    await actions.documentActions(owner,'apply',{id:reviewId,patientId:patient,documentId,version:0,mutationId:randomUUID(),sourceHash:data.sourceHash,actions:[{id:actionId,kind:'message',title:'Follow-up',text:'Please contact the clinic to arrange follow-up.',quote,dueDate:null,decision:'approve'}],patientConfirmed:true,confirmed:true});
    assert.equal((await prepared()).release,null);
  });
  it('persists message edits without sending, rejects stale writes and patient mismatches',async()=>{
    const p=await prepared();const body={...messageScope(),version:0,mutationId:randomUUID(),sourceHash:p.sourceHash,patientIdentityHash:p.patientIdentityHash,portalAccountIds:p.portalAccountIds,portalAccessHash:p.portalAccessHash,subject:'Reviewed follow-up',content:'Please contact the clinic about this report.',recipientConfirmed:false,contentConfirmed:false};
    await messages.documentMessageAction(owner,'save',body);await messages.documentMessageAction(owner,'save',body);assert.equal((await prepared()).composer!.version,1);
    await assert.rejects(messages.documentMessageAction(owner,'save',{...body,mutationId:randomUUID()}));await assert.rejects(messages.documentMessageAction(owner,'send',{...body,version:1}));
    await assert.rejects(messages.documentMessageAction(other,'prepare',messageScope()));await assert.rejects(messages.documentMessageAction(owner,'prepare',{...messageScope(),patientId:second}));
    sendBody={...body,version:1,mutationId:randomUUID(),recipientConfirmed:true,contentConfirmed:true};
    assert.equal((await db.withActor(owner,tx=>tx.query('SELECT id FROM public.portal_messages WHERE patient_id=$1',[patient]))).rowCount,0);
  });
  it('keeps unsent drafts when the original changes or portal access is disabled',async()=>{
    const documentKey=`${owner.userId}/${documentId}.pdf`;store(documentKey,Buffer.concat([originalBytes,Buffer.from('\n% changed')]));
    assert.equal((await prepared() as Prepared&{sourceCurrent:boolean}).sourceCurrent,false);await assert.rejects(messages.documentMessageAction(owner,'send',sendBody));store(documentKey,originalBytes);
    await db.withoutActor(tx=>tx.query('UPDATE public.patient_portal_accounts SET is_active=false WHERE id=$1',[account]));
    assert.equal((await prepared()).portalAccountIds.length,0);await assert.rejects(messages.documentMessageAction(owner,'send',sendBody));
    await db.withoutActor(tx=>tx.query('UPDATE public.patient_portal_accounts SET is_active=true WHERE id=$1',[account]));assert.ok((await prepared()).composer);
  });
  it('requires confirming current patient identifiers again after name or birth-date changes',async()=>{
    const originalIdentity=(await prepared()).patientIdentityHash;
    await db.withActor(owner,tx=>tx.query("UPDATE public.patients SET last_name='Changed' WHERE id=$1",[patient]));
    assert.notEqual((await prepared()).patientIdentityHash,originalIdentity);await assert.rejects(messages.documentMessageAction(owner,'send',sendBody),{status:409});
    await db.withActor(owner,tx=>tx.query("UPDATE public.patients SET last_name='Alpha',date_of_birth='1980-01-03' WHERE id=$1",[patient]));
    await assert.rejects(messages.documentMessageAction(owner,'send',sendBody),{status:409});
    await db.withActor(owner,tx=>tx.query("UPDATE public.patients SET date_of_birth='1980-01-02' WHERE id=$1",[patient]));
    assert.equal((await prepared()).patientIdentityHash,originalIdentity);
  });
  it('blocks sending after recipient account changes, then sends exactly once with durable history',async()=>{
    await db.withoutActor(tx=>tx.query('UPDATE public.patient_portal_accounts SET email=$2 WHERE id=$1',[account,'changed@test.local']));await assert.rejects(messages.documentMessageAction(owner,'send',sendBody));
    await db.withoutActor(tx=>tx.query('UPDATE public.patient_portal_accounts SET email=$2 WHERE id=$1',[account,portal.email]));
    await messages.documentMessageAction(owner,'send',sendBody);await messages.documentMessageAction(owner,'send',sendBody);const p=await prepared();sentId=p.release!.message_id;
    assert.equal(p.release!.read_at,null);assert.equal(p.release!.replied_at,null);
    await assert.rejects(messages.documentMessageAction(owner,'send',{...sendBody,content:'Different words'}));await assert.rejects(messages.documentMessageAction(owner,'send',{...sendBody,mutationId:randomUUID()}));
    assert.equal((await db.withActor(owner,tx=>tx.query('SELECT id FROM public.portal_messages WHERE patient_id=$1',[patient]))).rowCount,1);
    assert.equal((await db.withActor(owner,tx=>tx.query('SELECT id FROM public.tasks WHERE patient_id=$1',[patient]))).rowCount,0);
  });
  it('requires real recipient reading and an explicitly linked reply; correspondence cannot be rewritten',async()=>{
    await assert.rejects(db.withActor(owner,tx=>tx.query('UPDATE public.portal_messages SET is_read=true,read_at=now() WHERE id=$1',[sentId])));
    await db.withActor(portal,tx=>tx.query('UPDATE public.portal_messages SET is_read=true,read_at=now() WHERE id=$1',[sentId]));assert.ok((await prepared()).release!.read_at);
    await db.withActor(portal,tx=>tx.query("INSERT INTO public.portal_messages(patient_id,physician_id,sender_type,subject,content) VALUES($1,$2,'patient','Unrelated','Different question')",[patient,owner.userId]));assert.equal((await prepared()).release!.replied_at,null);
    await db.withActor(portal,tx=>tx.query("INSERT INTO public.portal_messages(patient_id,physician_id,sender_type,subject,content,reply_to_message_id,created_at) VALUES($1,$2,'patient','Re: Follow-up','Thank you',$3,'1900-01-01')",[patient,owner.userId,sentId]));
    assert.ok(new Date((await prepared()).release!.replied_at!).getFullYear()>2020);
    await assert.rejects(db.withActor(portal,tx=>tx.query("UPDATE public.portal_messages SET content='Changed' WHERE id=$1",[sentId])));
  });
  it('reports actual action-package receipt states and refuses another owner or patient',async()=>{
    const scope={patientId:patient,documentId};
    const pack=await actions.documentActions(owner,'package',scope) as {tasks:unknown[];messages:Array<{action_id:string;source_current:boolean;composer_saved:boolean;sent_at:string|null;read_at:string|null;replied_at:string|null}>;medication:unknown;draft:unknown;truncated:boolean};
    assert.equal(pack.tasks.length,0);assert.equal(pack.messages.length,1);
    assert.equal(pack.messages[0]!.action_id,actionId);assert.equal(pack.messages[0]!.source_current,true);assert.equal(pack.messages[0]!.composer_saved,true);
    assert.ok(pack.messages[0]!.sent_at);assert.ok(pack.messages[0]!.read_at);assert.ok(pack.messages[0]!.replied_at);
    assert.equal(pack.medication,null);assert.equal(pack.draft,null);assert.equal(pack.truncated,false);
    await assert.rejects(actions.documentActions(other,'package',scope));await assert.rejects(actions.documentActions(owner,'package',{...scope,patientId:second}));
  });
  it('registers an owner-only holding document idempotently without filing any pages',async()=>{
    intakeId=randomUUID();const body={id:intakeId,key,fileName:'Mixed synthetic records.pdf'};await intakes.documentIntakeAction(owner,'register',body);await intakes.documentIntakeAction(owner,'register',body);const data=await readIntake();assert.equal(data.item.state,'held');assert.equal(data.filings.length,0);
    await assert.rejects(intakes.documentIntakeAction(other,'read',{id:intakeId}));await assert.rejects(intakes.documentIntakeAction(other,'register',{...body,id:randomUUID()}));
    assert.equal((await db.withActor(other,tx=>tx.query('SELECT id FROM public.document_intakes WHERE id=$1',[intakeId]))).rowCount,0);
    await assert.rejects(db.withActor(owner,tx=>tx.query("UPDATE public.document_intakes SET state='dismissed',version=version+1 WHERE id=$1",[intakeId])));
    const duplicateKey=`${owner.userId}/${randomUUID()}.pdf`;duplicateId=randomUUID();store(duplicateKey,originalBytes);await intakes.documentIntakeAction(owner,'register',{id:duplicateId,key:duplicateKey,fileName:'Duplicate.pdf'});assert.equal((await readIntake()).duplicates.length,1);
  });
  it('saves incomplete sorting plans and never files during save or local text extraction',needsPdfText,async()=>{
    const body={id:intakeId,version:1,mutationId:randomUUID(),draft:{pages:[1],patientId:null,title:'Draft only',category:'referral'}};
    await intakes.documentIntakeAction(owner,'save',body);await intakes.documentIntakeAction(owner,'save',body);assert.equal((await readIntake()).item.version,2);
    await assert.rejects(intakes.documentIntakeAction(owner,'save',{...body,mutationId:randomUUID()}));
    await intakes.documentIntakeAction(owner,'extract',{id:intakeId,version:2,language:'en'});
    const data=await readIntake();assert.equal(data.item.version,3);assert.equal(data.filings.length,0);
    const candidates=await intakes.documentIntakeAction(owner,'candidates',{id:intakeId,version:3,pages:[1],query:''}) as {items:Array<{id:string;date_found:boolean;identityHash:string}>;suggestedCategory:string};
    assert.equal(candidates.items.length,1);assert.equal(candidates.items[0]!.id,patient);assert.equal(candidates.items[0]!.date_found,true);assert.equal(candidates.suggestedCategory,'referral');assert.equal(candidates.items[0]!.identityHash,await identityFor(patient));
  });
  it('rejects stale patient identifiers before rendering or uploading a chart copy',needsPdfText,async()=>{
    const identity=await identityFor(patient),count=objects.size;
    await db.withActor(owner,tx=>tx.query("UPDATE public.patients SET date_of_birth='1980-01-03' WHERE id=$1",[patient]));
    await assert.rejects(intakes.documentIntakeAction(owner,'file',{id:intakeId,version:3,mutationId:randomUUID(),patientId:patient,patientIdentityHash:identity,pages:[1],title:'Stale identity',category:'general',identityConfirmed:true,pagesConfirmed:true,staticCopyConfirmed:true}),{status:409});
    assert.equal(objects.size,count);assert.equal((await readIntake()).filings.length,0);
    await db.withActor(owner,tx=>tx.query("UPDATE public.patients SET date_of_birth='1980-01-02' WHERE id=$1",[patient]));
  });
  it('files only explicitly reviewed pages, retains the original and refuses duplicate pages and altered retries',needsPdfText,async()=>{
    const body={id:intakeId,version:3,mutationId:randomUUID(),patientId:patient,patientIdentityHash:await identityFor(patient),pages:[1],title:'Reviewed page one',category:'referral',identityConfirmed:true,pagesConfirmed:true,staticCopyConfirmed:true};
    await assert.rejects(intakes.documentIntakeAction(owner,'file',{...body,identityConfirmed:false}));await assert.rejects(intakes.documentIntakeAction(owner,'file',{...body,pages:[1,1]}));
    onPut=async()=>{await db.withActor(owner,tx=>tx.query("UPDATE public.patients SET last_name='Changed during upload' WHERE id=$1",[patient]));};
    await assert.rejects(intakes.documentIntakeAction(owner,'file',body),{status:409});assert.equal((await readIntake()).filings.length,0);
    await db.withActor(owner,tx=>tx.query("UPDATE public.patients SET last_name='Alpha' WHERE id=$1",[patient]));
    const result=await intakes.documentIntakeAction(owner,'file',body) as {documentId:string};assert.deepEqual(await intakes.documentIntakeAction(owner,'file',body),result);
    await assert.rejects(intakes.documentIntakeAction(owner,'file',{...body,title:'Changed'}));assert.equal((await readIntake()).item.state,'held');
    const stored=(await db.withActor(owner,tx=>tx.query('SELECT file_path FROM public.patient_documents WHERE id=$1',[result.documentId]))).rows[0];
    const copy=objects.get(stored.file_path)!.bytes;assert.equal((await PDFDocument.load(copy)).getPageCount(),1);assert.deepEqual(objects.get(key)!.bytes,originalBytes);
    // Keep only synthetic visual-QA inputs outside the source tree.
    const folder=await mkdtemp(join(tmpdir(),'gptdoc-intake-qa-'));await writeFile(join(folder,'source.pdf'),originalBytes);await writeFile(join(folder,'selected-page.pdf'),copy);console.log(`Synthetic PDF QA: ${folder}`);
    const objectCount=objects.size;await assert.rejects(intakes.documentIntakeAction(owner,'file',{...body,version:4,mutationId:randomUUID()}));
    await assert.rejects(intakes.documentIntakeAction(owner,'file',{...body,id:duplicateId,version:1,mutationId:randomUUID()}),{status:409});assert.equal(objects.size,objectCount);
    const duplicate=await readIntake(duplicateId);assert.equal(duplicate.filings.length,1);assert.equal(duplicate.filings[0]!.intake_id,intakeId);assert.deepEqual(duplicate.filings[0]!.page_numbers,[1]);
  });
  it('files the second patient separately and protects completed intake against further changes',needsPdfText,async()=>{
    const body={id:intakeId,version:4,mutationId:randomUUID(),patientId:second,patientIdentityHash:await identityFor(second),pages:[2],title:'Reviewed page two',category:'general',identityConfirmed:true,pagesConfirmed:true,staticCopyConfirmed:true};
    await intakes.documentIntakeAction(owner,'file',body);const data=await readIntake();assert.equal(data.item.state,'filed');assert.equal(data.filings.length,2);assert.deepEqual(data.filings.map(row=>row.page_numbers),[[1],[2]]);
    await assert.rejects(intakes.documentIntakeAction(owner,'dismiss',{id:intakeId,version:5,confirmed:true}));
  });
  it('retains the original chart and storage identity of filed copies while allowing harmless metadata edits',needsPdfText,async()=>{
    const first=(await readIntake()).filings[0]!.document_id;
    for(const [field,value]of [['patient_id',second],['file_path',key],['file_size',1],['file_type','text/plain']] as const){
      await assert.rejects(db.withActor(owner,tx=>tx.query(`UPDATE public.patient_documents SET ${field}=$2 WHERE id=$1`,[first,value])),{code:'42501'});
    }
    await db.withActor(owner,tx=>tx.query("UPDATE public.patient_documents SET description='Reviewed metadata' WHERE id=$1",[first]));
    const unchanged=(await db.withActor(owner,tx=>tx.query('SELECT patient_id,description FROM public.patient_documents WHERE id=$1',[first]))).rows[0];assert.equal(unchanged.patient_id,patient);assert.equal(unchanged.description,'Reviewed metadata');
    const ordinary=randomUUID();await db.withActor(owner,async tx=>{
      await tx.query("INSERT INTO public.patient_documents(id,physician_id,patient_id,patient_name,file_name,file_path,file_type,file_size) VALUES($1,$2,$3,'Synthetic Alpha','Ordinary.pdf',$4,'application/pdf',100)",[ordinary,owner.userId,patient,key]);
      await tx.query('UPDATE public.patient_documents SET patient_id=$2 WHERE id=$1',[ordinary,second]);
    });
  });
  it('never shows another clinician’s exact-duplicate filing history',async()=>{
    const otherKey=`${other.userId}/${randomUUID()}.pdf`,otherIntake=randomUUID();store(otherKey,originalBytes);
    await intakes.documentIntakeAction(other,'register',{id:otherIntake,key:otherKey,fileName:'Other owner.pdf'});
    const detail=await intakes.documentIntakeAction(other,'read',{id:otherIntake}) as {filings:unknown[];duplicates:unknown[]};assert.deepEqual(detail.filings,[]);assert.deepEqual(detail.duplicates,[]);
  });
  it('refuses changed originals and holds uncertain documents without chart changes',async()=>{
    const mutableKey=`${owner.userId}/${randomUUID()}.pdf`,incoming=randomUUID();store(mutableKey,originalBytes);await intakes.documentIntakeAction(owner,'register',{id:incoming,key:mutableKey,fileName:'Uncertain.pdf'});
    store(mutableKey,Buffer.concat([originalBytes,Buffer.from('\n% changed')]));await assert.rejects(intakes.documentIntakeAction(owner,'preview',{id:incoming,version:1}));
    await intakes.documentIntakeAction(owner,'dismiss',{id:incoming,version:1,confirmed:true});assert.ok(objects.has(mutableKey));
  });
  it('rejects malformed, active and interactive PDFs instead of damaging their field or signature semantics',async()=>{
    await assert.rejects(pdf.inspectIntakePdf(Buffer.from('not a PDF')));const form=await PDFDocument.create();const page=form.addPage();form.getForm().createTextField('patient').addToPage(page);await assert.rejects(pdf.inspectIntakePdf(Buffer.from(await form.save())));
    const active=await PDFDocument.create();active.addPage();active.catalog.set(PDFName.of('OpenAction'),active.context.obj({S:'JavaScript',JS:'synthetic'}));await assert.rejects(pdf.inspectIntakePdf(Buffer.from(await active.save())));
    const attachment=await PDFDocument.create();attachment.addPage();attachment.context.register(attachment.context.stream('synthetic',{Type:'EmbeddedFile'}));await assert.rejects(pdf.inspectIntakePdf(Buffer.from(await attachment.save())));
    const long=await PDFDocument.create();for(let i=0;i<21;i++)long.addPage();await assert.rejects(pdf.inspectIntakePdf(Buffer.from(await long.save())),{status:413});
    assert.throws(()=>pdf.selectedPages([0],2));assert.throws(()=>pdf.selectedPages([3],2));assert.deepEqual(pdf.selectedPages([2,1],2),[1,2]);
  });
  it('exports only this patient’s filed records and messages, never mixed-patient intake originals or text',needsPdfText,async()=>{
    const {collectPatientExport}=await import('../patient-export-data.js');
    const bundle=await db.withActor(owner,tx=>collectPatientExport(tx,owner.userId,patient)) as unknown as Record<string,unknown>;
    assert.equal(bundle.document_intakes,undefined);assert.equal((bundle.document_intake_filings as Array<unknown>).length,1);
    assert.equal((bundle.document_message_releases as Array<unknown>).length,1);assert.ok((bundle.portal_messages as Array<unknown>).length>=3);
    const filing=(bundle.document_intake_filings as Array<Record<string,unknown>>)[0]!;assert.equal(filing.request_hash,undefined);assert.equal(filing.patient_id,patient);
  });
  it('withdraws an incorrect copy with restricted history, blocks source use and permits fresh verified refiling',needsPdfText,async()=>{
    const {filingCorrectionAction}=await import('./filing-corrections.js'),{resolveSources}=await import('../../forms/sources.js');
    const first=(await readIntake()).filings[0]!.document_id;
    const copyPath=(await db.withActor(owner,tx=>tx.query('SELECT file_path FROM public.patient_documents WHERE id=$1',[first]))).rows[0].file_path;
    await db.withActor(owner,async tx=>{await tx.query("SET LOCAL app.document_text_write='on'");await tx.query("INSERT INTO public.document_text_reviews(document_id,physician_id,patient_id,source_path,source_etag,language,state,pages,reviewed_at) VALUES($1,$2,$3,$4,$5,'en','approved',$6::jsonb,now())",[first,owner.userId,patient,copyPath,objects.get(copyPath)!.etag,JSON.stringify([{page:1,method:'ocr',text:quote,reviewedText:quote,included:true,reviewed:true}])]);});
    const proposed=await actions.documentActions(owner,'prepare',{patientId:patient,documentId:first}) as {sourceHash:string},dependentReview=randomUUID(),messageAction=randomUUID();
    await actions.documentActions(owner,'apply',{id:dependentReview,patientId:patient,documentId:first,version:0,mutationId:randomUUID(),sourceHash:proposed.sourceHash,actions:[{id:randomUUID(),kind:'task',title:'Synthetic derived task',text:quote,quote,dueDate:null,decision:'approve'},{id:messageAction,kind:'message',title:'Synthetic derived message',text:quote,quote,dueDate:null,decision:'approve'}],patientConfirmed:true,confirmed:true});
    const messageScope={patientId:patient,reviewId:dependentReview,actionId:messageAction},recipient=await messages.documentMessageAction(owner,'prepare',messageScope) as Prepared;
    const released=await messages.documentMessageAction(owner,'send',{...messageScope,version:0,mutationId:randomUUID(),sourceHash:recipient.sourceHash,patientIdentityHash:recipient.patientIdentityHash,portalAccountIds:recipient.portalAccountIds,portalAccessHash:recipient.portalAccessHash,subject:'Synthetic correction message',content:quote,recipientConfirmed:true,contentConfirmed:true}) as {messageId?:string};
    const {expectedResultAction}=await import('./expected-results.js'),expectedId=randomUUID();
    const expectation={id:expectedId,patientId:patient,patientIdentityHash:await identityFor(patient),version:0,mutationId:randomUUID(),title:'Synthetic requested report',requestedOn:'2026-01-01',expectedOn:'2026-01-02',plan:'Obtain the requested report.',confirmed:true};
    await expectedResultAction(owner,'create',expectation);
    const expectedSource=await expectedResultAction(owner,'source',{patientId:patient,kind:'document',sourceId:first}) as {hash:string};
    await expectedResultAction(owner,'match',{...expectation,version:1,mutationId:randomUUID(),kind:'document',sourceId:first,sourceHash:expectedSource.hash});
    const {careCaseAction}=await import('./care-cases.js'),caseId=randomUUID(),caseItem=randomUUID();
    const careSource=(await careCaseAction(owner,'source',{patientId:patient,id:first,kind:'document'}) as {source:{hash:string}}).source;
    const careBody={id:caseId,patientId:patient,kind:'discharge',title:'Synthetic withdrawn-source workspace',state:'open',dueOn:null,version:0,confirmed:true,mutationId:randomUUID(),patientIdentityHash:await identityFor(patient),
      payload:{sources:[{id:first,kind:'document',hash:careSource.hash}],notes:'Synthetic copied review',details:{date:null,medication:'',dose:'',pharmacy:'',destination:'',requirementSource:'',verifiedOn:null,decision:'pending',decisionReason:''},
        items:[{id:caseItem,category:'question',text:'Synthetic derived workspace action',sourceId:first,quote,decision:'accept',responsible:'Ordering clinician',dueOn:null,outcome:''}]}};
    await careCaseAction(owner,'save',careBody);
    const careTask=(await careCaseAction(owner,'link-task',{id:caseId,patientId:patient,version:1,itemId:caseItem,patientIdentityHash:careBody.patientIdentityHash,confirmed:true,mutationId:randomUUID()}) as {taskId:string}).taskId;
    const {resultAction}=await import('./results.js'),{resultCommunication}=await import('./result-communication.js'),resultId=randomUUID();
    const report=await resultAction(owner,'source',{patientId:patient,kind:'document',sourceId:first}) as {hash:string};
    await resultAction(owner,'start',{id:resultId,patientId:patient,kind:'document',sourceId:first,sourceHash:report.hash,version:0,mutationId:randomUUID(),confirmed:true});
    await resultAction(owner,'advance',{id:resultId,patientId:patient,sourceHash:report.hash,state:'reviewed',version:1,mutationId:randomUUID(),confirmed:true});
    await resultAction(owner,'save-response',{id:resultId,patientId:patient,sourceHash:report.hash,version:0,mutationId:randomUUID(),body:'Synthetic result reply from withdrawn source'});
    const contact=await resultCommunication(owner,'prepare',{id:resultId,patientId:patient}) as {patientIdentityHash:string;accountsHash:string};
    const resultMessage=await resultCommunication(owner,'send',{id:resultId,patientId:patient,version:0,sourceHash:report.hash,patientIdentityHash:contact.patientIdentityHash,accountsHash:contact.accountsHash,draftVersion:1,followUpOn:null,confirmed:true,mutationId:randomUUID()}) as {messageId:string};
    const prepared=await filingCorrectionAction(owner,'prepare',{documentId:first}) as Impact;
    assert.equal(prepared.impact.tasks.length,2);assert.equal(prepared.impact.messages.length,2);assert.equal(prepared.impact.careCases.length,1);assert.equal(prepared.impact.expectedResults.length,1);assert.ok(released);
    const replyId=randomUUID(),resultReply=randomUUID(),briefIds:string[]=[randomUUID(),randomUUID(),randomUUID(),randomUUID(),randomUUID()];
    await db.withActor(portal,tx=>tx.query("INSERT INTO public.portal_messages(id,patient_id,physician_id,sender_type,subject,content,reply_to_message_id) VALUES($1,$2,$3,'patient','Synthetic reply','Synthetic reply to the incorrect report.',$4)",[replyId,patient,owner.userId,prepared.impact.messages[0]!.id]));
    await db.withActor(portal,tx=>tx.query("INSERT INTO public.portal_messages(id,patient_id,physician_id,sender_type,subject,content,reply_to_message_id) VALUES($1,$2,$3,'patient','Synthetic result reply','Synthetic reply to result.',$4)",[resultReply,patient,owner.userId,resultMessage.messageId]));
    const fingerprints=[[{id:first,type:'imported-document'}],[{id:prepared.impact.tasks[0]!.id,type:'task'}],[{id:replyId,type:'patient-message'}],[{id:careTask,type:'task'}],[{id:resultReply,type:'patient-message'}]];
    await db.withActor(owner,async tx=>{for(let i=0;i<briefIds.length;i++){
      await tx.query("INSERT INTO public.appointments(id,patient_id,physician_id,patient_name,scheduled_at,status) VALUES($1,$2,$3,'Synthetic Alpha',now()+$4::integer*interval '1 day','scheduled')",[briefIds[i],patient,owner.userId,i]);
      await tx.query("INSERT INTO public.appointment_briefs(appointment_id,patient_id,physician_id,brief,source_fingerprint) VALUES($1,$2,$3,'Synthetic withdrawn-source brief',$4::jsonb)",[briefIds[i],patient,owner.userId,JSON.stringify(fingerprints[i])]);
    }});
    const updatedImpact=await filingCorrectionAction(owner,'prepare',{documentId:first}) as typeof prepared;assert.equal(updatedImpact.impact.briefs.length,5);
    await assert.rejects(filingCorrectionAction(other,'prepare',{documentId:first}),{status:404});
    const body={documentId:first,patientId:patient,patientIdentityHash:prepared.patientIdentityHash,impactHash:updatedImpact.impactHash,reason:'Synthetic wrong-chart correction test.',mutationId:randomUUID(),confirmed:true,impactReviewed:true};
    await assert.rejects(filingCorrectionAction(owner,'withdraw',{...body,patientId:second}),{status:409});
    await assert.rejects(filingCorrectionAction(owner,'withdraw',{...body,impactHash:'0'.repeat(64)}),{status:409});
    const result=await filingCorrectionAction(owner,'withdraw',body);assert.deepEqual(await filingCorrectionAction(owner,'withdraw',body),result);
    assert.equal(prepared.impact.results[0]?.id,resultId);
    assert.equal((await resultAction(owner,'list',{patientId:patient}) as Listed).items.some(r=>r.id===resultId),false);
    const {inboxAction}=await import('./inbox.js');
    assert.equal((await inboxAction(owner,'list',{kind:'result',daily:true}) as Listed).items.some(r=>r.id===resultId),false);
    const withheld=await careCaseAction(owner,'read',{id:caseId,patientId:patient}) as {unavailable:boolean;item:{payload:unknown};tasks:Array<{title:string}>};
    assert.equal(withheld.unavailable,true);assert.equal(withheld.item.payload,null);assert.equal(withheld.tasks[0]?.title,'Task with unavailable source');
    await assert.rejects(careCaseAction(owner,'save',{...careBody,version:1,mutationId:randomUUID()}));
    const close={id:caseId,patientId:patient,version:1,outcome:'Incorrect-source workspace reconciled without repeating withdrawn content.',patientIdentityHash:careBody.patientIdentityHash,confirmed:true,mutationId:randomUUID()};
    await assert.rejects(careCaseAction(owner,'close-unavailable',close),{status:409});
    await db.withActor(owner,async tx=>{
      const task=(await tx.query('SELECT updated_at::text FROM public.tasks WHERE id=$1',[careTask])).rows[0];
      await tx.query("SELECT public.act_on_follow_up_task($1,'cancel',$2::text,'created-in-error',NULL,'Synthetic withdrawn-source cancellation',$3::text)",[careTask,task.updated_at,randomUUID()]);
    });
    await careCaseAction(owner,'close-unavailable',close);
    for(const fingerprint of fingerprints){
      assert.equal((await db.withActor(owner,tx=>tx.query('SELECT public.clinic_brief_uses_withdrawn_source($1::jsonb) AS withdrawn',[JSON.stringify(fingerprint)]))).rows[0].withdrawn,true);
      assert.equal((await db.withActor(other,tx=>tx.query('SELECT public.clinic_brief_uses_withdrawn_source($1::jsonb) AS withdrawn',[JSON.stringify(fingerprint)]))).rows[0].withdrawn,false);
    }
    const expectedAfter=await expectedResultAction(owner,'read',{id:expectedId,patientId:patient}) as {item:{state:string;source_id:string|null;version:number};history:Array<{details:{action:string}}>};
    assert.equal(expectedAfter.item.state,'awaiting');assert.equal(expectedAfter.item.source_id,null);assert.equal(expectedAfter.item.version,3);assert.equal(expectedAfter.history.filter(event=>event.details.action==='report_withdrawn').length,1);
    assert.equal((await db.withActor(owner,tx=>tx.query('SELECT id FROM public.patient_documents WHERE id=$1',[first]))).rowCount,0);
    assert.equal((await db.withActor(owner,tx=>resolveSources(tx,patient,[{id:first,kind:'document'}],owner.userId))).error?.status,404);
    assert.equal((await db.withoutActor(tx=>tx.query('SELECT public.clinic_document_source_stamp($1) AS stamp',[first]))).rows[0].stamp,null);
    assert.equal((await db.withoutActor(tx=>tx.query('SELECT public.clinic_link_current($1) AS current',[prepared.impact.tasks[0]!.id]))).rows[0].current,false);
    for(const actor of [owner,portal])assert.equal((await db.withActor(actor,tx=>tx.query('SELECT id FROM public.portal_messages WHERE id=$1',[prepared.impact.messages[0]!.id]))).rowCount,0);
    const detail=await readIntake();assert.equal(detail.item.state,'held');assert.ok(detail.filings.find(f=>f.document_id===first)?.withdrawn_at);assert.deepEqual(objects.get(key)!.bytes,originalBytes);
    const replacement=await intakes.documentIntakeAction(owner,'file',{id:intakeId,version:detail.item.version,mutationId:randomUUID(),patientId:second,patientIdentityHash:await identityFor(second),pages:[1],title:'Synthetic corrected filing',category:'general',identityConfirmed:true,pagesConfirmed:true,staticCopyConfirmed:true}) as {documentId:string};assert.notEqual(replacement.documentId,first);
    const {collectPatientExport}=await import('../patient-export-data.js');const bundle=await db.withActor(owner,tx=>collectPatientExport(tx,owner.userId,patient)) as unknown as Bundle;
    assert.equal(bundle.documents_manifest.some(d=>d.id===first),false);assert.equal(bundle.document_intake_filings.some(f=>f.document_id===first),false);
    assert.equal(bundle.document_message_releases.some(m=>m.review_id===dependentReview),false);assert.equal(bundle.portal_messages.some(m=>m.id===prepared.impact.messages[0]!.id),false);
    assert.equal(bundle.follow_up_tasks.some(t=>t.id===prepared.impact.tasks[0]!.id),false);
    assert.equal(bundle.care_cases.some(c=>c.id===caseId),false);assert.equal(bundle.care_case_tasks.some(t=>t.id===careTask),false);
    assert.equal(bundle.result_message_releases.some(r=>r.result_id===resultId),false);
    assert.equal(bundle.portal_messages.some(m=>m.id===resultMessage.messageId),false);
    assert.equal(bundle.pre_visit_briefs.some(brief=>briefIds.includes(brief.appointment_id)),false);
    await assert.rejects(messages.documentMessageAction(owner,'prepare',messageScope),{status:404});
    assert.equal((await db.withActor(other,tx=>tx.query('SELECT id FROM public.document_filing_corrections WHERE document_id=$1',[first]))).rowCount,0);
    const {filingResolutionAction}=await import('./filing-resolution.js');
    const resolution=await filingResolutionAction(owner,'read',{id:body.mutationId,patientId:patient}) as Resolution;
    assert.equal(resolution.work.version,0);assert.ok(resolution.keys.includes('external_copies'));assert.ok(resolution.keys.some(k=>k.startsWith('tasks:')));
    await assert.rejects(filingResolutionAction(other,'read',{id:body.mutationId,patientId:patient}),{status:404});
    await assert.rejects(filingResolutionAction(owner,'read',{id:body.mutationId,patientId:second}),{status:404});
    const resolve={id:body.mutationId,patientId:patient,patientIdentityHash:resolution.patientIdentityHash,version:0,mutationId:randomUUID(),state:'resolved',dueOn:null,notes:'Synthetic reconciliation completed.',checks:{},confirmed:true};
    await assert.rejects(filingResolutionAction(owner,'save',resolve),{status:400});
    const checks=Object.fromEntries(resolution.keys.map(k=>[k,{state:'done',outcome:'Synthetic operator reviewed this affected item.'}]));
    await filingResolutionAction(owner,'save',{...resolve,checks});await filingResolutionAction(owner,'save',{...resolve,checks});
    const done=await filingResolutionAction(owner,'read',{id:body.mutationId,patientId:patient}) as Resolution;assert.equal(done.work.version,1);assert.equal(done.work.state,'resolved');assert.equal(done.history.length,1);
    await assert.rejects(filingResolutionAction(owner,'save',{...resolve,checks,mutationId:randomUUID()}),{status:409});
    const exportAfter=await db.withActor(owner,tx=>collectPatientExport(tx,owner.userId,patient)) as unknown as Bundle;
    assert.equal(exportAfter.workflow_history.some(event=>event.kind==='filing_resolution'),false);
    await filingResolutionAction(owner,'save',{...resolve,checks,version:1,state:'open',mutationId:randomUUID()});
    assert.equal((await filingResolutionAction(owner,'list',{state:'open'}) as Listed).items.some(item=>item.id===body.mutationId),true);
  });
  it('saves owner-only queue position without approving pages or transferring another owner’s intake',async()=>{
    await intakes.documentIntakeAction(owner,'position',{save:true,intakeId,state:'held',cursor:null});
    assert.equal((await intakes.documentIntakeAction(owner,'position',{}) as {position:{intake_id:string}|null}).position?.intake_id,intakeId);
    assert.equal((await intakes.documentIntakeAction(other,'position',{}) as {position:unknown}).position,null);
    await assert.rejects(intakes.documentIntakeAction(other,'position',{save:true,intakeId,state:'held'}),{status:404});
  });
});
