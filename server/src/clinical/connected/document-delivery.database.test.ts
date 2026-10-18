import {after,before,describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {createServer,type Server} from 'node:http';
import {PDFDocument,PDFName,StandardFonts} from 'pdf-lib';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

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
  const readIntake=(id=intakeId)=>intakes.documentIntakeAction(owner,'read',{id}) as Promise<{item:{version:number;state:string;draft:{title?:string}};filings:Array<{intake_id:string;document_id:string;page_numbers:number[]}>;duplicates:unknown[]}>;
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
  it('registers an owner-only holding document idempotently without filing any pages',async()=>{
    intakeId=randomUUID();const body={id:intakeId,key,fileName:'Mixed synthetic records.pdf'};await intakes.documentIntakeAction(owner,'register',body);await intakes.documentIntakeAction(owner,'register',body);const data=await readIntake();assert.equal(data.item.state,'held');assert.equal(data.filings.length,0);
    await assert.rejects(intakes.documentIntakeAction(other,'read',{id:intakeId}));await assert.rejects(intakes.documentIntakeAction(other,'register',{...body,id:randomUUID()}));
    assert.equal((await db.withActor(other,tx=>tx.query('SELECT id FROM public.document_intakes WHERE id=$1',[intakeId]))).rowCount,0);
    await assert.rejects(db.withActor(owner,tx=>tx.query("UPDATE public.document_intakes SET state='dismissed',version=version+1 WHERE id=$1",[intakeId])));
    const duplicateKey=`${owner.userId}/${randomUUID()}.pdf`;duplicateId=randomUUID();store(duplicateKey,originalBytes);await intakes.documentIntakeAction(owner,'register',{id:duplicateId,key:duplicateKey,fileName:'Duplicate.pdf'});assert.equal((await readIntake()).duplicates.length,1);
  });
  it('saves incomplete sorting plans and never files during save or local text extraction',async()=>{
    const body={id:intakeId,version:1,mutationId:randomUUID(),draft:{pages:[1],patientId:null,title:'Draft only',category:'referral'}};
    await intakes.documentIntakeAction(owner,'save',body);await intakes.documentIntakeAction(owner,'save',body);assert.equal((await readIntake()).item.version,2);
    await assert.rejects(intakes.documentIntakeAction(owner,'save',{...body,mutationId:randomUUID()}));
    await intakes.documentIntakeAction(owner,'extract',{id:intakeId,version:2,language:'en'});
    const data=await readIntake();assert.equal(data.item.version,3);assert.equal(data.filings.length,0);
    const candidates=await intakes.documentIntakeAction(owner,'candidates',{id:intakeId,version:3,pages:[1],query:''}) as {items:Array<{id:string;date_found:boolean;identityHash:string}>;suggestedCategory:string};
    assert.equal(candidates.items.length,1);assert.equal(candidates.items[0]!.id,patient);assert.equal(candidates.items[0]!.date_found,true);assert.equal(candidates.suggestedCategory,'referral');assert.equal(candidates.items[0]!.identityHash,await identityFor(patient));
  });
  it('rejects stale patient identifiers before rendering or uploading a chart copy',async()=>{
    const identity=await identityFor(patient),count=objects.size;
    await db.withActor(owner,tx=>tx.query("UPDATE public.patients SET date_of_birth='1980-01-03' WHERE id=$1",[patient]));
    await assert.rejects(intakes.documentIntakeAction(owner,'file',{id:intakeId,version:3,mutationId:randomUUID(),patientId:patient,patientIdentityHash:identity,pages:[1],title:'Stale identity',category:'general',identityConfirmed:true,pagesConfirmed:true,staticCopyConfirmed:true}),{status:409});
    assert.equal(objects.size,count);assert.equal((await readIntake()).filings.length,0);
    await db.withActor(owner,tx=>tx.query("UPDATE public.patients SET date_of_birth='1980-01-02' WHERE id=$1",[patient]));
  });
  it('files only explicitly reviewed pages, retains the original and refuses duplicate pages and altered retries',async()=>{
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
  it('files the second patient separately and protects completed intake against further changes',async()=>{
    const body={id:intakeId,version:4,mutationId:randomUUID(),patientId:second,patientIdentityHash:await identityFor(second),pages:[2],title:'Reviewed page two',category:'general',identityConfirmed:true,pagesConfirmed:true,staticCopyConfirmed:true};
    await intakes.documentIntakeAction(owner,'file',body);const data=await readIntake();assert.equal(data.item.state,'filed');assert.equal(data.filings.length,2);assert.deepEqual(data.filings.map(row=>row.page_numbers),[[1],[2]]);
    await assert.rejects(intakes.documentIntakeAction(owner,'dismiss',{id:intakeId,version:5,confirmed:true}));
  });
  it('retains the original chart and storage identity of filed copies while allowing harmless metadata edits',async()=>{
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
  it('exports only this patient’s filed records and messages, never mixed-patient intake originals or text',async()=>{
    const {collectPatientExport}=await import('../patient-export-data.js');
    const bundle=await db.withActor(owner,tx=>collectPatientExport(tx,owner.userId,patient)) as unknown as Record<string,unknown>;
    assert.equal(bundle.document_intakes,undefined);assert.equal((bundle.document_intake_filings as Array<unknown>).length,1);
    assert.equal((bundle.document_message_releases as Array<unknown>).length,1);assert.ok((bundle.portal_messages as Array<unknown>).length>=3);
    const filing=(bundle.document_intake_filings as Array<Record<string,unknown>>)[0]!;assert.equal(filing.request_hash,undefined);assert.equal(filing.patient_id,patient);
  });
});
