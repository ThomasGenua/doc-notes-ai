import {after,before,describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {PDFDocument} from 'pdf-lib';
const makeActor=()=>({userId:randomUUID(),email:`${randomUUID()}@test.local`});
const actors=[makeActor(),makeActor(),makeActor(),makeActor(),makeActor()] as const;
const [owner,recipient,outsider,admin,unverified]=actors;
const practice=randomUUID(),patient=randomUUID();
describe('clinic continuity on restricted PostgreSQL',{skip:!process.env.DATABASE_URL},()=>{
  let db:typeof import('../../db.js'),invite:typeof import('./invitations.js'),inbox:typeof import('./inbox.js'),coverage:typeof import('./coverage.js'),pdf:typeof import('./pdf-service.js');
  before(async()=>{
    db=await import('../../db.js');invite=await import('./invitations.js');inbox=await import('./inbox.js');coverage=await import('./coverage.js');pdf=await import('./pdf-service.js');
    await db.withoutActor(async tx=>{
      for(const actor of actors)await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,$3)',[actor.userId,actor.email,actor===unverified?null:new Date()]);
      await tx.query("INSERT INTO public.practices(id,name,created_by) VALUES($1,'Synthetic continuity clinic',$2)",[practice,owner.userId]);
      await tx.query("INSERT INTO public.practice_members(practice_id,user_id,role) VALUES($1,$2,'owner'),($1,$3,'admin')",[practice,owner.userId,admin.userId]);
      await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name) VALUES($1,$2,'Synthetic','Continuity')",[patient,owner.userId]);
    });
  });
  after(async()=>{
    await db?.withoutActor(async tx=>{await tx.query("SET LOCAL app.allow_destructive_purge='on'");await tx.query('DELETE FROM public.clinic_pdf_copies WHERE physician_id=$1',[owner.userId]);await tx.query('DELETE FROM public.clinic_pdf_templates WHERE physician_id=$1',[owner.userId]);await tx.query('DELETE FROM public.patient_notes WHERE physician_id=$1',[owner.userId]);await tx.query('DELETE FROM public.patients WHERE id=$1',[patient]);await tx.query('DELETE FROM public.practices WHERE id=$1',[practice]);await tx.query('DELETE FROM public.users WHERE id=ANY($1)',[actors.map(a=>a.userId)]);});
    await db?.pool.end();if(db?.adminPool!==db?.pool)await db?.adminPool.end();
  });
  const create=(email:string,role='staff',actor=owner)=>invite.invitationAction(actor,'create',{id:randomUUID(),practiceId:practice,email,role,confirmed:true}) as Promise<{id:string}>;
  const change=(actor:typeof owner,action:string,id:string)=>invite.invitationAction(actor,action,{id,confirmed:true});
  it('runs as an RLS-constrained non-superuser',async()=>{
    const role=(await db.pool.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];assert.equal(role.rolsuper,false);assert.equal(role.rolbypassrls,false);
  });
  it('limits review to signed visits in the active clinician chart and audits the read', async () => {
    const { continuity } = await import('./continuity.js');
    await db.withoutActor(async tx => {
      await tx.query(`INSERT INTO public.patient_notes(physician_id,patient_id,patient_name,notes,status,signed_at,signed_by)
        VALUES($1,$2,'Fixture','Prior visit','approved',now(),$1),
              ($1,$2,'Fixture','Draft only','soap_pending',null,null)`, [owner.userId,patient]);
    });
    const read = () => continuity(owner,'course',{patientId:patient});
    const data = await read() as {visits: {body:string}[]};
    assert.deepEqual(data.visits.map(v=>v.body), ['Prior visit']);
    await assert.rejects(continuity(outsider,'course',{patientId:patient}), /Active chart/);
    await assert.rejects(continuity(owner,'course',{patientId:patient,actor:outsider.userId}), /Invalid workflow/);
    const chartInput = { patientId: patient, years: 3 };
    const review = (await continuity(owner, 'chart-review', chartInput)) as { total: number };
    assert.equal(review.total, 1);
    await assert.rejects(continuity(outsider, 'chart-review', chartInput), /Active chart/);
    await assert.rejects(continuity(owner, 'chart-review', { ...chartInput, years: 80 }), /Invalid workflow/);
    const times = (await continuity(owner, 'workload', { days: 30 })) as { signed: number; unsigned: number };
    assert.equal(times.signed, 1);
    assert.equal(times.unsigned, 1);
    const logs=await db.withoutActor(tx=>tx.query(
      "SELECT new_values FROM public.audit_logs WHERE patient_id=$1 AND new_values->>'event'='course'",[patient]));
    assert.deepEqual(logs.rows.map(r=>r.new_values),[{event:'course'}]);
  });
  it('ties disclosures and correction checks to exact signed chart sources', async () => {
    const { continuity } = await import('./continuity.js');
    const note = randomUUID(),
      artifact = randomUUID(),
      patientId = patient;
    await db.withoutActor(async (tx) => {
      await tx.query(
        "INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,notes,status,signed_at,signed_by) VALUES($1,$2,$3,'Fixture','Specific excerpt. Do not share the rest.','approved',now(),$2)",
        [note, owner.userId, patient],
      );
      await tx.query(
        "INSERT INTO public.patient_instructions(id,patient_id,note_id,physician_id,title,source_text,language,translated_text,status) VALUES($1,$2,$3,$4,'Synthetic instructions','original wording','fr','Synthetic existing translation','translated')",
        [artifact, patient, note, owner.userId],
      );
    });
    const packet = { patientId, purpose: 'disability', notes: [note] };
    const read = () => continuity(owner, 'packet-sources', packet) as Promise<{ stamp: string }>;
    await assert.rejects(continuity(outsider, 'packet-sources', packet));
    const { stamp } = await read();
    const body = {
      ...packet,
      stamp,
      confirmed: true,
      passages: [{ note, quote: 'Specific excerpt.', topic: 'onset' }],
    };
    const exported = await continuity(owner, 'packet-export', body);
    assert.match(JSON.stringify(exported), /Specific excerpt/);
    assert.doesNotMatch(JSON.stringify(exported), /Do not share/);
    await assert.rejects(
      continuity(owner, 'packet-export', {
        ...body,
        passages: [{ note, quote: 'Invented', topic: 'onset' }],
      }),
      { status: 422 },
    );
    await db.withActor(owner, (tx) =>
      tx.query('SELECT public.add_note_addendum($1,$2,$3)', [
        note,
        'Synthetic clarification.',
        'Synthetic correction.',
      ]),
    );
    await assert.rejects(continuity(owner, 'packet-export', body), { status: 409 });
    const impact = (await continuity(owner, 'chart-impact', { patientId })) as {
      corrections: { addendum: string; artifact: string }[];
    };
    assert.deepEqual(
      impact.corrections.map((r) => r.artifact),
      [artifact],
    );
    const pending = async () =>
      ((await continuity(owner, 'safety-inbox', { kind: 'correction' })) as { items: { id: string }[] })
        .items;
    assert.equal((await pending())[0]?.id, artifact);
    const review = {
      patientId,
      addendum: impact.corrections[0]!.addendum,
      artifact,
      category: 'instructions',
      outcome: 'addressed',
      confirmed: true,
    };
    await assert.rejects(continuity(outsider, 'resolve-impact', review));
    await assert.rejects(continuity(owner, 'resolve-impact', { ...review, artifact: randomUUID() }), {
      status: 409,
    });
    const saved = (await continuity(owner, 'resolve-impact', review)) as {
      corrections: { outcome: string }[];
    };
    assert.equal(saved.corrections[0]!.outcome, 'addressed');
    assert.deepEqual(await pending(),[]);
    await assert.rejects(continuity(owner, 'resolve-impact', review), { status: 409 });
    const current = await read();
    await db.withoutActor((tx) =>
      tx.query(
        "INSERT INTO public.consent_directives(physician_id,patient_id,directive,scope,effective_on) VALUES($1,$2,'withhold_records','Synthetic',public.clinic_today())",
        [owner.userId, patientId],
      ),
    );
    try {
      await assert.rejects(read(), { status: 409 });
      await assert.rejects(continuity(owner, 'packet-export', { ...body, stamp: current.stamp }), {
        status: 409,
      });
    } finally {
      await db.withoutActor((tx) =>
        tx.query(
          'UPDATE public.consent_directives SET withdrawn_on=public.clinic_today() WHERE patient_id=$1',
          [patientId],
        ),
      );
    }
  });
  it('compares matching units within the period and keeps pending referrals out of turnaround times', async () => {
    const { continuity } = await import('./continuity.js');
    await db.withActor(owner, async (tx) => {
      await tx.query(
        `INSERT INTO public.lab_results(physician_id,patient_id,patient_name,test_name,test_date,value,unit)
         VALUES ($1,$2,'Synthetic','Fixture',public.clinic_today()-420,1,'mmol/L'),
                ($1,$2,'Synthetic','Fixture',public.clinic_today()-3,2,'mmol/L'),
                ($1,$2,'Synthetic','Fixture',public.clinic_today()-2,88,'mg/dL'),
                ($1,$2,'Synthetic','Fixture',public.clinic_today()-1,3,'mmol/L')`,
        [owner.userId, patient],
      );
      await tx.query(
        `INSERT INTO public.referrals(physician_id,patient_id,patient_name,specialist_name,specialty,reason,sent_at,report_received_at)
         SELECT $1,$2,'Synthetic','Specialist','Fixture','Synthetic reason',now()-interval '10 days',
           now()-interval '10 days'+delay FROM (VALUES(interval '2 days'),(interval '5 days'),(null)) v(delay)`,
        [owner.userId, patient],
      );
    });
    const chart = async (years: number) => (await continuity(owner, 'chart-review', { patientId: patient, years })) as {
      labs: { baseline: string; latest: string; samples: number; unit: string }[];
    };
    const { labs } = await chart(1);
    assert.equal(labs.length, 1);
    assert.equal(labs[0]!.unit, 'mmol/L');
    assert.equal(labs[0]!.samples, 2);
    assert.equal(Number(labs[0]!.baseline), 2);
    assert.equal(Number(labs[0]!.latest), 3);
    assert.equal(Number((await chart(3)).labs[0]!.baseline), 1);
    const times = async (actor: typeof owner) => (await continuity(actor, 'workload', { days: 30 })) as {
      referrals: { sent: number; outstanding: number; unreviewed: number; median: number }[];
    };
    const { referrals } = await times(owner);
    assert.equal(referrals.length, 1);
    assert.equal(referrals[0]!.sent, 3);
    assert.equal(referrals[0]!.outstanding, 1);
    assert.equal(referrals[0]!.unreviewed, 2);
    assert.equal(referrals[0]!.median, 3.5);
    assert.deepEqual((await times(outsider)).referrals, []);
  });
  it('creates no membership until the verified intended recipient accepts',async()=>{
    const body={id:randomUUID(),practiceId:practice,email:recipient.email.toUpperCase(),role:'staff',confirmed:true};
    await invite.invitationAction(owner,'create',body);await invite.invitationAction(owner,'create',body);
    const recipientOptions=await invite.invitationAction(recipient,'options',{}) as {items:Array<{id:string;sender_email:string;is_recipient:boolean}>};
    assert.ok(recipientOptions.items.some(item=>item.id===body.id&&item.sender_email===owner.email&&item.is_recipient));
    const outsiderOptions=await invite.invitationAction(outsider,'options',{}) as {items:unknown[]};
    assert.deepEqual(outsiderOptions.items,[]);
    await assert.rejects(invite.invitationAction(owner,'create',{...body,role:'provider'}));
    assert.equal((await db.withoutActor(tx=>tx.query('SELECT * FROM public.practice_members WHERE user_id=$1',[recipient.userId]))).rowCount,0);
    await assert.rejects(change(outsider,'accept',body.id));
    await assert.rejects(change({...outsider,email:recipient.email},'accept',body.id));
    await change(recipient,'accept',body.id);await change(recipient,'accept',body.id);
    const members=await db.withoutActor(tx=>tx.query('SELECT role FROM public.practice_members WHERE user_id=$1 AND practice_id=$2',[recipient.userId,practice]));
    assert.equal(members.rowCount,1);assert.equal(members.rows[0].role,'staff');
    assert.equal((await db.withActor(recipient,tx=>tx.query('SELECT id FROM public.patients WHERE id=$1',[patient]))).rowCount,0);
  });
  it('says why an invitation cannot be answered, and tells a removed member from a current one',async()=>{
    // All of these answered "Reload the current record", which changes nothing.
    const refused=(actor:typeof owner,id:string,status:number,text:RegExp)=>assert.rejects(
      invite.answerInvitation(actor,'accept',{id,confirmed:true}),
      (error:unknown)=>(error as {status?:number}).status===status&&text.test((error as Error).message));
    const again=await create(recipient.email);
    await refused(recipient,again.id,409,/already a member/);
    const membership=(active:boolean)=>db.withoutActor(tx=>tx.query('UPDATE public.practice_members SET is_active=$3 WHERE practice_id=$1 AND user_id=$2',[practice,recipient.userId,active]));
    await membership(false);
    try { await refused(recipient,again.id,409,/Ask the clinic’s owner to restore you/); }
    finally { await membership(true); }
    await refused(outsider,again.id,404,/not for this account/);
    await change(owner,'revoke',again.id);
    await refused(recipient,again.id,409,/was withdrawn or was already answered/);
  });
  it('does not reopen the arbitrary membership insertion hole',async()=>{
    await assert.rejects(db.withActor(owner,tx=>tx.query("INSERT INTO public.practice_members(practice_id,user_id,role) VALUES($1,$2,'provider')",[practice,outsider.userId])));
    await assert.rejects(db.withActor(recipient,tx=>tx.query('SELECT * FROM public.practice_invitations')));
    await assert.rejects(create(outsider.email,'owner'));
    await assert.rejects(create(outsider.email,'admin',admin));
    await assert.rejects(create(outsider.email,'staff',recipient));
  });
  it('prevents invited admins from elevating themselves or changing owners',async()=>{
    await assert.rejects(db.withActor(admin,tx=>tx.query("UPDATE public.practice_members SET role='owner' WHERE practice_id=$1 AND user_id=$2",[practice,admin.userId])));
    await assert.rejects(db.withActor(admin,tx=>tx.query('DELETE FROM public.practice_members WHERE practice_id=$1 AND user_id=$2',[practice,owner.userId])));
    await assert.rejects(db.withActor(admin,tx=>tx.query("UPDATE public.practice_members SET role='admin' WHERE practice_id=$1 AND user_id=$2",[practice,recipient.userId])));
    // The same trigger binds the fallback API pool when RLS is disabled.
    await assert.rejects(db.withoutActor(async tx=>{
      await tx.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:admin.userId,role:'authenticated'})]);
      await tx.query("UPDATE public.practice_members SET role='owner' WHERE practice_id=$1 AND user_id=$2",[practice,admin.userId]);
    }));
    await db.withActor(owner,tx=>tx.query("UPDATE public.practice_members SET role='provider' WHERE practice_id=$1 AND user_id=$2",[practice,recipient.userId]));
    await db.withActor(admin,tx=>tx.query("UPDATE public.practice_members SET role='staff' WHERE practice_id=$1 AND user_id=$2",[practice,recipient.userId]));
  });
  it('refuses unverified recipients, expired, declined and revoked invitations',async()=>{
    const unverifiedInvite=await create(unverified.email);await assert.rejects(change(unverified,'accept',unverifiedInvite.id));
    const expired=await create(outsider.email);await db.withoutActor(tx=>tx.query("UPDATE public.practice_invitations SET created_at=now()-interval '9 days',expires_at=now()-interval '1 day' WHERE id=$1",[expired.id]));await assert.rejects(change(outsider,'accept',expired.id));
    const revoked=await create(outsider.email);await change(owner,'revoke',revoked.id);await change(owner,'revoke',revoked.id);await assert.rejects(change(outsider,'accept',revoked.id));
    const declined=await create(outsider.email);await change(outsider,'decline',declined.id);await change(outsider,'decline',declined.id);await assert.rejects(change(outsider,'accept',declined.id));
  });
  it('invalidates old grants when the inviter loses their role and never upgrades existing members',async()=>{
    const invitation=await create(outsider.email,'staff',admin);
    await db.withoutActor(tx=>tx.query("UPDATE public.practice_members SET role='staff' WHERE practice_id=$1 AND user_id=$2",[practice,admin.userId]));
    await assert.rejects(change(outsider,'accept',invitation.id));
    await db.withoutActor(tx=>tx.query("UPDATE public.practice_members SET role='admin' WHERE practice_id=$1 AND user_id=$2",[practice,admin.userId]));
    const upgrade=await create(recipient.email,'admin');await assert.rejects(change(recipient,'accept',upgrade.id));
  });
  it('requires a version-bound response from the backup and invalidates it when dates change',async()=>{
    const request={practiceId:practice,backupId:recipient.userId,startsOn:'2099-01-01',endsOn:'2099-01-07',version:0,mutationId:randomUUID(),confirmed:true};
    await inbox.inboxAction(owner,'save-coverage',request);
    const requests=await coverage.coverageAction(recipient,'list',{}) as {items:Array<{owner_name:string}>};
    assert.equal(requests.items[0]?.owner_name,owner.email);
    assert.equal((await db.withActor(outsider,tx=>tx.query('SELECT public.coverage_request_identity($1) AS name',[owner.userId]))).rows[0].name,null);
    const response={ownerId:owner.userId,version:1,decision:'accepted',mutationId:randomUUID(),confirmed:true};
    await assert.rejects(coverage.coverageAction(outsider,'respond',response));
    await assert.rejects(coverage.coverageAction(owner,'respond',response));
    await coverage.coverageAction(recipient,'respond',response);await coverage.coverageAction(recipient,'respond',response);
    assert.equal((await coverage.coverageAction(owner,'checklist',{}) as {coverage:{accepted:boolean}}).coverage.accepted,true);
    const taskId=randomUUID();
    await db.withoutActor(tx=>tx.query("INSERT INTO public.tasks(id,physician_id,patient_id,title) VALUES($1,$2,$3,'Synthetic coverage task')",[taskId,owner.userId,patient]));
    const {taskHandoffAction}=await import('../task-handoffs.js');
    const handoff={taskId,practiceId:practice,assigneeId:recipient.userId,title:'Explicit synthetic instructions',instructions:'Shared intentionally',dueDate:null,version:0,mutationId:randomUUID(),coverageVersion:1};
    await assert.rejects(taskHandoffAction(owner,'assign',handoff));
    await taskHandoffAction(owner,'assign',{...handoff,coverageVersion:2});
    await inbox.inboxAction(owner,'save-coverage',{...request,version:2,endsOn:'2099-01-08',mutationId:randomUUID()});
    await assert.rejects(taskHandoffAction(owner,'assign',{...handoff,coverageVersion:2}));
    await assert.rejects(coverage.coverageAction(recipient,'respond',response));
    assert.equal((await coverage.coverageAction(owner,'checklist',{}) as {coverage:{accepted:boolean}}).coverage.accepted,false);
    await coverage.coverageAction(recipient,'respond',{...response,version:3,decision:'declined',mutationId:randomUUID()});
    await inbox.inboxAction(owner,'clear-coverage',{version:4,mutationId:randomUUID(),confirmed:true});
    assert.equal((await db.withActor(owner,tx=>tx.query('SELECT version FROM public.clinic_coverage_events WHERE physician_id=$1',[owner.userId]))).rowCount,5);
    assert.equal((await db.withActor(outsider,tx=>tx.query('SELECT version FROM public.clinic_coverage_events WHERE physician_id=$1',[owner.userId]))).rowCount,0);
  });
  it('revokes request visibility and response rights when membership is inactive',async()=>{
    await inbox.inboxAction(owner,'save-coverage',{practiceId:practice,backupId:recipient.userId,startsOn:'2099-01-01',endsOn:'2099-01-07',version:5,mutationId:randomUUID(),confirmed:true});
    await db.withoutActor(tx=>tx.query('UPDATE public.practice_members SET is_active=false WHERE practice_id=$1 AND user_id=$2',[practice,recipient.userId]));
    assert.deepEqual((await coverage.coverageAction(recipient,'list',{}) as {items:unknown[]}).items,[]);
    await assert.rejects(coverage.coverageAction(recipient,'respond',{ownerId:owner.userId,version:6,decision:'accepted',mutationId:randomUUID(),confirmed:true}));
    await db.withoutActor(tx=>tx.query('UPDATE public.practice_members SET is_active=true WHERE practice_id=$1 AND user_id=$2',[practice,recipient.userId]));
  });
  it('archives exact approved bytes and returns them unchanged on retry and history download',async()=>{
    const doc=await PDFDocument.create();doc.addPage([612,792]);const templateId=randomUUID();
    await pdf.pdfAction(owner,'save',{id:templateId,name:'Synthetic archive',original:Buffer.from(await doc.save()).toString('base64'),fields:[{name:'answer',label:'Answer',answerKind:'judgment',required:false,placement:{page:1,x:30,y:600,width:300,height:50,multiline:true}}],blankConfirmed:true});
    const input={id:randomUUID(),patientId:patient,templateId,answers:{answer:'Synthetic answer'},reviewed:['answer'],approved:true};
    const first=await pdf.pdfAction(owner,'export',input) as {pdfBase64:string;sha256:string};
    const retry=await pdf.pdfAction(owner,'export',input) as typeof first;
    const saved=await pdf.pdfAction(owner,'reexport',{patientId:patient,id:input.id}) as typeof first&{archived:boolean;rendererVersion:string};
    assert.equal(saved.rendererVersion,'original-pdf-v2');
    assert.equal(saved.archived,true);assert.equal(first.pdfBase64,retry.pdfBase64);assert.equal(first.pdfBase64,saved.pdfBase64);
    assert.equal(first.sha256,createHash('sha256').update(Buffer.from(first.pdfBase64,'base64')).digest('hex'));
    await assert.rejects(pdf.pdfAction(owner,'export',{...input,answers:{answer:'Other'}}));
    await assert.rejects(pdf.pdfAction(outsider,'reexport',{patientId:patient,id:input.id}));
    await assert.rejects(db.withActor(owner,tx=>tx.query("UPDATE public.clinic_pdf_copies SET rendered_pdf='x'::bytea WHERE id=$1",[input.id])));
    const {collectPatientExport}=await import('../patient-export-data.js');
    const bundle=await db.withActor(owner,tx=>collectPatientExport(tx,owner.userId,patient));
    assert.ok(!JSON.stringify(bundle).includes('pdfBase64'));assert.ok(!JSON.stringify(bundle).includes('rendered_pdf'));
  });
  it('reports operational counts without clinical payloads',async()=>{
    const {pilotWorkflowSummary}=await import('../pilot-workflow-summary.js');
    await db.withActor(owner,tx=>tx.query("INSERT INTO public.pilot_metric_events(physician_id,event) VALUES($1,'pdf_save_failed')",[owner.userId]));
    const summary=await db.withoutActor(tx=>pilotWorkflowSummary(tx,'America/Toronto'));
    assert.ok(summary.failures.some(row=>row.event==='pdf_save_failed'&&row.attempts>=1));
    assert.ok(summary.unfinished.some(row=>row.workflow==='pdf'));
    assert.ok(summary.daily.some(row=>row.workflow==='expected_awaiting'));
    assert.ok(summary.daily.some(row=>row.workflow==='correction_unresolved'));
    assert.ok(summary.daily.every(row=>Object.keys(row).sort().join(',')==='count,workflow'));
    assert.ok(summary.dailyActivity.every(row=>Object.keys(row).sort().join(',')==='events,kind,week'));
    assert.ok(!JSON.stringify(summary).includes('Synthetic answer'));
  });
});
