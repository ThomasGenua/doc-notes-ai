import {after,before,describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';

describe('morning chart and paperwork boundaries in restricted Postgres',{skip:!process.env.DATABASE_ADMIN_URL},()=>{
  const owner={userId:uuid(),email:uuid()+'@test.invalid'},peer={userId:uuid(),email:uuid()+'@test.invalid'};
  const patientId=uuid(),priorNote=uuid(),noteId=uuid(),unsigned=uuid(),visit=uuid(),unlinked=uuid(),prior=uuid(),expected=uuid(),doc=uuid(),practice=uuid(),booking=uuid(),followUp=uuid();
  const scope={patientId,noteId}, user=owner.userId;
  let db:typeof import('../../db.js'),paper:typeof import('./paperwork-bundles.js').paperworkAction,
    documents:typeof import('./visit-documents.js').visitDocumentAction,morning:typeof import('./morning-changes.js').morningChangesAction;
  before(async()=>{
    db=await import('../../db.js');paper=(await import('./paperwork-bundles.js')).paperworkAction;
    documents=(await import('./visit-documents.js')).visitDocumentAction;morning=(await import('./morning-changes.js')).morningChangesAction;
    await db.withoutActor(async tx=>{
      for(const a of [owner,peer])await tx.query('INSERT INTO public.users(id,email) VALUES($1,$2)',[a.userId,a.email]);
      await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name) VALUES($1,$2,'Synthetic','Patient')",[patientId,user]);
      await tx.query(`INSERT INTO public.appointments(id,patient_id,physician_id,patient_name,scheduled_at,status) VALUES
        ($1,$2,$3,'Synthetic',now()-interval '2 days','scheduled'),
        ($4,$2,$3,'Synthetic',(public.clinic_today()+time '09:00') AT TIME ZONE 'America/Toronto','scheduled'),
        ($5,NULL,$3,'Unlinked',(public.clinic_today()+time '10:00') AT TIME ZONE 'America/Toronto','scheduled')`,[prior,patientId,user,visit,unlinked]);
      for(const status of ['checked-in','completed'])await tx.query('UPDATE public.appointments SET status=$2 WHERE id=$1',[prior,status]);
      await tx.query(`INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,notes,status,signed_at,signed_by,appointment_id)
        VALUES($1,$2,$3,'Synthetic',$4,'approved',now(),$2,$5)`,[noteId,user,patientId,'Assessment: Sensitive finding\nPlan: Reviewed instructions',visit]);
      await tx.query(
        `INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,notes,status,signed_at,signed_by,appointment_id,treatment_plan)
        VALUES($1,$2,$3,'Synthetic',$4,'approved',now()-interval '2 days',$2,$5,'Superseded AI text')`,
        [priorNote, user, patientId, 'Assessment: Synthetic\nPlan: Final reviewed plan', prior],
      );
      await tx.query("INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name) VALUES($1,$2,$3,'Synthetic')",[unsigned,user,patientId]);
      await tx.query("INSERT INTO public.practices(id,name) VALUES($1,'Synthetic clinic')",[practice]);
      await tx.query("INSERT INTO private.visit_booking_requests(id,physician_id,patient_id,practice_id,note_id,from_day,through_day) VALUES($1,$2,$3,$4,$5,public.clinic_today(),public.clinic_today()+2)",[booking,user,patientId,practice,noteId]);
    });
    await db.withActor(owner,async tx=>{
      await tx.query("SET LOCAL app.connected_workflow_write='on'");
      await tx.query("INSERT INTO public.expected_results(id,patient_id,physician_id,title,requested_on,expected_on,plan) VALUES($1,$2,$3,'Synthetic test',public.clinic_today()-3,public.clinic_today()-1,'Call with report')",[expected,patientId,user]);
      await tx.query("INSERT INTO public.patient_documents(id,patient_id,physician_id,patient_name,file_name,file_path,file_type,file_size) VALUES($1,$2,$3,'Synthetic','Specialist letter.pdf',$4,'application/pdf',20)",[doc,patientId,user,user+'/'+doc]);
      await tx.query("SET LOCAL app.document_text_write='on'");
      await tx.query("INSERT INTO public.document_text_reviews(document_id,patient_id,physician_id,source_path,source_etag,language,state,reviewed_at) VALUES($1,$2,$3,$4,'synthetic-etag','en','approved',now())",[doc,patientId,user,user+'/'+doc]);
    });
  });
  after(async()=>{try{if(db)await db.withoutActor(async tx=>{
    await tx.query("SET LOCAL app.allow_destructive_purge='on'");
    await tx.query('DELETE FROM public.patient_notes WHERE id=ANY($1::uuid[])',[[noteId,unsigned,priorNote]]);
    await tx.query('DELETE FROM public.appointments WHERE id=ANY($1::uuid[])',[[prior,visit,unlinked,followUp]]);
    await tx.query('DELETE FROM public.patients WHERE id=$1',[patientId]);await tx.query('DELETE FROM public.practices WHERE id=$1',[practice]);
    await tx.query('DELETE FROM public.users WHERE id=ANY($1::uuid[])',[[user,peer.userId]]);
  });}finally{await db?.pool.end();if(db?.adminPool!==db?.pool)await db?.adminPool.end();}});
  const preview=async()=>await paper(owner,'preview',scope) as {sourceHash:string;defaultsVersion:number;selected:string[];items:{kind:string;content:string;stale:boolean}[]};
  it('stages a set once across two tabs, preserves manual edits, and scopes defaults to the physician',async()=>{
    const p=await preview(),work=p.items.find(i=>i.kind==='work_note')!,takeHome=p.items.find(i=>i.kind==='patient_take_home')!;
    assert.ok(!work.content.includes('Sensitive')&&!work.content.includes('Reviewed instructions'));assert.match(work.content,/\*\*\*/);
    assert.ok(takeHome.content.includes('Reviewed instructions')&&!takeHome.content.includes('Sensitive'));
    await assert.rejects(paper(peer,'preview',scope),{status:404});await assert.rejects(paper(owner,'preview',{...scope,noteId:unsigned}),{status:404});
    const manual=uuid();await documents(owner,'save',{...scope,id:manual,kind:'gp_letter',title:'Manually edited',requestPrompt:'Synthetic',content:'Keep this edit',expectedVersion:0,mutationId:uuid()});
    const b={...scope,sourceHash:p.sourceHash,defaultsVersion:0,kinds:['gp_letter','patient_take_home'],remember:true,confirmed:true};
    const staged=await Promise.all([paper(owner,'prepare',b),paper(owner,'prepare',b)]) as {created:string[];kept:string[]}[];
    assert.equal(staged.flatMap(x=>x.created).length,1);assert.ok(staged.every(x=>x.kept.includes('gp_letter')));
    assert.deepEqual((await preview()).selected,['gp_letter','patient_take_home']);
    const docs=await documents(owner,'list',{noteId}) as {items:{id:string;content:string;fromBundle:boolean}[]};
    assert.equal(docs.items.find(d=>d.id===manual)?.content,'Keep this edit');assert.equal(docs.items.filter(d=>d.fromBundle).length,1);
    const prefs=await db.withActor(peer,tx=>tx.query('SELECT visit_type FROM private.visit_bundle_defaults WHERE physician_id=$1',[user]));assert.equal(prefs.rowCount,0);
    const target=docs.items.find(d=>d.fromBundle)!;const verify={...scope,documentId:target.id,version:1};
    assert.deepEqual(await paper(owner,'verify',verify),{verified:true});
    await db.withActor(owner,tx=>tx.query("INSERT INTO public.note_addenda(note_id,physician_id,body,reason) VALUES($1,$2,'Corrected plan','Correction')",[noteId,user]));
    await assert.rejects(paper(owner,'prepare',b),{status:409});await assert.rejects(paper(owner,'verify',verify),{status:409});
    const updated=await preview();assert.notEqual(updated.sourceHash,p.sourceHash);
    assert.ok(updated.items.find(i=>i.kind==='patient_take_home')?.stale);
    assert.ok(updated.items.every(i=>!i.content.includes('Reviewed instructions')));
    const edit={...scope,id:target.id,kind:'patient_take_home',title:'Instructions',requestPrompt:'Reviewed',content:'Corrected plan',expectedVersion:1,mutationId:uuid()};
    await assert.rejects(documents(owner,'save',edit),{status:409});
    await documents(owner,'save',{...edit,reviewedSourceHash:updated.sourceHash});assert.deepEqual(await paper(owner,'verify',{...verify,version:2}),{verified:true});
  });
  type Fact={kind:string;id:string;state:string;hash:string;date:string;bookedFor:string|null};
  const roster=async()=>await morning(owner,'list',{}) as {items:{appointmentId:string;patientId:string|null;name:string;status:string;facts:Fact[]}[]};
  it('orders same-day appointments, binds original sources, and distinguishes booking, expected tests, and no chart',async()=>{
    const {items}=await roster();assert.deepEqual(items.map(i=>i.appointmentId),[visit,unlinked]);assert.equal(items[1]!.status,'unlinked');
    const facts=items[0]!.facts;assert.deepEqual(facts.map(f=>[f.kind,f.state]),[['document','reviewed'],['booking','requested'],['expected','overdue']]);
    const f=facts.find(f=>f.kind==='expected')!,b={appointmentId:visit,patientId,kind:f.kind,id:f.id,hash:f.hash};
    const brief = { appointmentId: visit, patientId };
    const summary = (await morning(owner, 'brief', brief)) as {
      changes: { items: { pending: boolean; detail: string }[] };
    };
    assert.match(JSON.stringify(summary), /"plan":"Final reviewed plan"/);
    assert.doesNotMatch(JSON.stringify(summary), /Superseded AI text/);
    assert.ok(summary.changes.items.some((i) => i.pending && i.detail.includes('Call with report')));
    await assert.rejects(morning(peer, 'brief', brief), { status: 409 });
    await assert.rejects(morning(owner, 'brief', { ...brief, appointmentId: unlinked }), { status: 409 });
    const r=await morning(owner,'source',b) as {text:string};assert.match(r.text,/Call with report/);
    await assert.rejects(morning(peer,'source',b),{status:409});await assert.rejects(morning(owner,'source',{...b,appointmentId:unlinked}),{status:409});
    await db.withActor(owner,async tx=>{await tx.query("SET LOCAL app.connected_workflow_write='on'");
      await tx.query("UPDATE public.expected_results SET state='cancelled',version=version+1 WHERE id=$1",[expected]);});
    await assert.rejects(morning(owner,'source',b),{status:409});
    const peerList=await morning(peer,'list',{}) as {items:unknown[]};assert.deepEqual(peerList.items,[]);
  });
  it('distinguishes an actual appointment from its requested window and invalidates a cancelled booking',async()=>{
    const starts=(await db.withoutActor(async tx=>{
      const row=await tx.query("INSERT INTO public.appointments(id,patient_id,physician_id,patient_name,scheduled_at,status) VALUES($1,$2,$3,'Synthetic',(public.clinic_today()+1+time '11:15') AT TIME ZONE 'America/Toronto','scheduled') RETURNING scheduled_at",[followUp,patientId,user]);
      await tx.query("INSERT INTO private.visit_booking_links(request_id,revision,appointment_id,mutation_id,fingerprint) VALUES($1,1,$2,$3,'synthetic')",[booking,followUp,uuid()]);
      return row.rows[0]!.scheduled_at as Date;
    })).getTime();
    const booked=(await roster()).items[0]!.facts.find(f=>f.kind==='booking')!;
    assert.equal(booked.state,'booked');assert.equal(new Date(booked.bookedFor!).getTime(),starts);
    const lookup={appointmentId:visit,patientId,kind:'booking',id:booked.id,hash:booked.hash};
    assert.match((await morning(owner,'source',lookup) as {text:string}).text,/Booked: .*11:15/);
    await db.withoutActor(tx=>tx.query("UPDATE public.appointments SET status='cancelled' WHERE id=$1",[followUp]));
    const cancelled=(await roster()).items[0]!.facts.find(f=>f.kind==='booking')!;
    assert.equal(cancelled.state,'rebook');assert.equal(cancelled.bookedFor,null);
    await assert.rejects(morning(owner,'source',lookup),{status:409});
  });
  async function safety(actor: typeof owner, filter: object = {}) {
    const { continuity } = await import('./continuity.js');
    return (await continuity(actor, 'safety-inbox', filter)) as {
      items: { kind: string; patientId: string }[];
      counts: Record<string, number>;
    };
  }
  it('links changed prescriptions and overdue sources and rechecks each snapshot', async () => {
    const rx = uuid();
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.prescriptions(physician_id,patient_id,patient_name,medication_name,dosage,frequency,created_at,id)
      VALUES($1,$2,'Synthetic','Sample','5 mg','daily',now()-interval '4 days',gen_random_uuid()),
      ($1,$2,'Synthetic','Sample','10 mg','daily',now()-interval '1 day',$3)`,
        [user, patientId, rx],
      );
      await tx.query(
        "INSERT INTO public.tasks(physician_id,patient_id,title,due_date) VALUES($1,$2,'Test callback',public.clinic_today())",
        [user, patientId],
      );
      await tx.query(
        "INSERT INTO public.lab_results(physician_id,patient_id,patient_name,test_name,test_date,value,is_abnormal) VALUES($1,$2,'Synthetic','Marker',public.clinic_today()-2,42,true)",
        [user, patientId],
      );
      await tx.query(
        "INSERT INTO public.referrals(physician_id,patient_id,patient_name,specialist_name,specialty,reason,scheduled_date) VALUES($1,$2,'Synthetic','Synthetic','Other','Synthetic',public.clinic_today()-1)",
        [user, patientId],
      );
    });
    const facts = (await roster()).items[0]!.facts;
    assert.deepEqual(
      facts.slice(-3).map((f) => f.state),
      ['dose', 'abnormal', 'referral'],
    );
    const source = {
      appointmentId: visit,
      patientId,
      kind: 'prescription',
      id: rx,
      hash: facts.find((f) => f.id === rx)!.hash,
    };
    assert.match((await morning(owner, 'source', source)).text ?? '', /5 mg[\s\S]*10 mg/);
    await db.withoutActor((tx) =>
      tx.query("UPDATE public.prescriptions SET dosage='15 mg' WHERE id=$1", [rx]),
    );
    await assert.rejects(morning(owner, 'source', source), { status: 409 });
    const all = await safety(owner);
    assert.equal(all.counts.abnormal, 1);
    assert.equal(all.counts.task, undefined);
    assert.equal(all.counts.referral, 1);
    assert.equal((await safety(owner, { kind: 'abnormal', overdue: true })).items.length, 0);
    assert.equal((await safety(owner, { kind: 'referral' })).items[0]?.patientId, patientId);
    assert.deepEqual((await safety(peer)).items, []);
  });
  it('redacts a restricted chart from the roster and refuses new/replayed paperwork',async()=>{
    const p=await preview();await db.withoutActor(tx=>tx.query("INSERT INTO public.consent_directives(physician_id,patient_id,directive,scope,effective_on) VALUES($1,$2,'withhold_records','Synthetic',public.clinic_today())",[user,patientId]));
    assert.deepEqual((await safety(owner)).items,[]);
    const {items}=await roster();assert.deepEqual(items[0]?.facts,[]);assert.equal(items[0]?.status,'withheld');assert.equal(items[0]?.patientId,null);assert.equal(items[0]?.name,'');
    await assert.rejects(paper(owner,'preview',scope),{status:409});await assert.rejects(paper(owner,'prepare',{...scope,sourceHash:p.sourceHash,defaultsVersion:p.defaultsVersion,kinds:['work_note'],remember:false,confirmed:true}),{status:409});
  });
});
