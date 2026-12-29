import {after,before,describe,it,mock} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {reserveMockPubMed} from './mock-pubmed-fixture.js';
describe('patient-free research watches and grounded follow-ups in a restricted database',{skip:!process.env.DATABASE_URL},()=>{
  let db:typeof import('../../db.js'),watch:typeof import('./research-watches.js'),notebook:typeof import('./research-notebook.js'),research:typeof import('./research.js'),followup:typeof import('./research-followup.js'),config:typeof import('../../config.js').config;
  const owner={userId:randomUUID(),email:`${randomUUID()}@test.invalid`},peer={userId:randomUUID(),email:`${randomUUID()}@test.invalid`};
  const query='(Adults) AND (Walking)',question={population:'Adults',intervention:'Walking',comparison:'',outcome:'',design:'any',since:''};
  const request=async()=>{
    const id=randomUUID();await notebook.researchNotebookAction(owner,'save-question',{id,name:'Synthetic question',question,confirmed:true,noPatientData:true});
    return {id,query,noPatientData:true,confirmed:true};
  };
  const due=(generation:string)=>db.withoutActor(tx=>tx.query(`UPDATE private.research_watches SET start_day=(now() AT TIME ZONE 'UTC')::date-1,scan_day=(now() AT TIME ZONE 'UTC')::date-1,due_at=now(),stream='new',page_offset=0 WHERE generation=$1`,[generation]));
  const medline='PMID- 123\nTI  - Synthetic trial\nAB  - Participants over 75 were not enrolled.\n';
  before(async()=>{
    db=await import('../../db.js');watch=await import('./research-watches.js');notebook=await import('./research-notebook.js');research=await import('./research.js');followup=await import('./research-followup.js');config=(await import('../../config.js')).config;
    await db.withoutActor(async tx=>{for(const user of [owner,peer])await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())',[user.userId,user.email]);});
  });
  after(async()=>{mock.restoreAll();await db?.withoutActor(async tx=>{await tx.query("SET LOCAL app.allow_destructive_purge='on'");await tx.query('DELETE FROM public.users WHERE id=ANY($1)',[[owner.userId,peer.userId]]);});await db?.pool.end();if(db?.pool!==db?.adminPool)await db?.adminPool.end();});
  it('discovers a new paper and a separate linked correction, deduplicates overlap, protects ownership, and stops on archive',async t=>{
    await reserveMockPubMed(t,db.pool);
    const b=await request(),act=watch.researchWatchAction;
    await assert.rejects(act(peer,'follow',b),{status:404});await assert.rejects(act(owner,'follow',{...b,query:'(Unapproved text)'}),{status:409});
    await assert.rejects(act(owner,'follow',{...b,confirmed:false}),{status:400});
    const w=await act(owner,'follow',b);assert.deepEqual(await act(owner,'follow',b),w);await due(w.generation);
    const calls:string[]=[];
    const fetch=mock.method(globalThis,'fetch',async(url:URL)=>{
      assert.equal(url.hostname,'eutils.ncbi.nlm.nih.gov');calls.push(url.pathname);const term=url.searchParams.get('term');
      if(term){assert.ok(term.includes(query));return Response.json({esearchresult:{count:'1',idlist:[term.includes('[lr]')?'456':'123']}});}
      return new Response(url.searchParams.get('id')==='456'?'PMID- 456\nTI  - Synthetic correction\nEIN - Synthetic erratum\n':medline);
    });
    try{
      for(let i=0;i<2;i++)assert.equal((await watch.runResearchWatches(undefined,w.generation)).failed,0);
      assert.equal(calls.length,4);await due(w.generation);
      for(let i=0;i<2;i++)await watch.runResearchWatches(undefined,w.generation);
      const {items}=await act(owner,'list',{});assert.deepEqual(items.map((i:{kind:string;pmid:string})=>[i.kind,i.pmid]),[['notice','456'],['new','123']]);
      assert.equal((await act(peer,'list',{})).items.length,0);
      assert.equal((await db.withActor(peer,tx=>tx.query('SELECT * FROM private.research_watch_events'))).rowCount,0);
      await assert.rejects(act(peer,'mark-read',{id:items[0].id}),{status:404});
      await act(owner,'mark-read',{id:items[0].id});assert.ok((await act(owner,'list',{})).items[0].read_at);
      await notebook.researchNotebookAction(owner,'archive',{id:b.id,version:1,mutationId:randomUUID(),archived:true,confirmed:true});
      assert.equal((await act(owner,'list',{})).items.length,0);await assert.rejects(act(owner,'follow',b),{status:404});
      await notebook.researchNotebookAction(owner,'archive',{id:b.id,version:2,mutationId:randomUUID(),archived:false,confirmed:true});
      assert.equal((await db.withActor(owner,tx=>tx.query('SELECT * FROM private.research_watches WHERE question_id=$1',[b.id]))).rowCount,0);
    }finally{fetch.mock.restore();}
  });
  it('does not advance on failure, pauses a broad query, and cannot repopulate a replaced watch after revocation',async()=>{
    const b=await request(),act=watch.researchWatchAction,w=await act(owner,'follow',b);await due(w.generation);
    const current=async()=>(await db.withoutActor(tx=>tx.query('SELECT state,page_offset,scan_day,checked_through FROM private.research_watches WHERE generation=$1',[w.generation]))).rows[0];
    const day=(await current()).scan_day;await watch.runResearchWatches(async()=>{throw new Error('patient-free synthetic outage');},w.generation);
    assert.deepEqual(await current(),{state:'retrying',page_offset:0,scan_day:day,checked_through:null});
    await due(w.generation);await watch.runResearchWatches(async()=>({broad:true,more:false,sources:[]}),w.generation);assert.equal((await current()).state,'too_broad');
    await act(owner,'unfollow',{id:b.id,generation:w.generation});const next=await act(owner,'follow',b);await due(next.generation);
    const s=research.parseMedline(medline,['123']);await watch.runResearchWatches(async()=>{
      await act(owner,'unfollow',{id:b.id,generation:next.generation});await act(owner,'follow',b);return {broad:false,more:false,sources:s};
    },next.generation);
    await act(owner,'unfollow',{id:b.id,generation:next.generation});assert.equal((await act(owner,'list',{})).items.length,0);
    assert.equal((await db.withActor(owner,tx=>tx.query('SELECT * FROM private.research_watches WHERE question_id=$1',[b.id]))).rowCount,1);
  });
  it('separates chart review from personal inbox state and other charts', async () => {
    const { continuity } = await import('./continuity.js');
    const b = await request();
    const { generation } = await watch.researchWatchAction(owner, 'follow', b);
    const ids = [randomUUID(), randomUUID()] as const;
    for (const patientId of ids) {
      await db.withoutActor((tx) =>
        tx.query(
          "INSERT INTO public.patients(id,physician_id,first_name,last_name) VALUES($1,$2,'Synthetic','Fixture')",
          [patientId, owner.userId],
        ),
      );
      await continuity(owner, 'link', { patientId, generation, follow: true });
    }
    const event = await db.withoutActor(
      async (tx) =>
        (
          await tx.query(
            "INSERT INTO private.research_watch_events(generation,pmid,kind,fingerprint,title,notices) VALUES($1,'3456','notice','version1','Correction',ARRAY['Notice']) RETURNING seq::text",
            [generation],
          )
        ).rows[0].seq,
    );
    const chart = (patientId: string) =>
      continuity(owner, 'chart-review', { patientId, years: 1 }) as Promise<{ updates: { id: string }[] }>;
    const target = { generation, event, patientId: ids[0], years: 1, confirmed: true };
    assert.equal((await chart(ids[0])).updates[0]!.id, event);
    await assert.rejects(continuity(peer, 'review-citation', target));
    await assert.rejects(continuity(owner, 'review-citation', { ...target, confirmed: false }));
    const choice = randomUUID();
    await db.withActor(owner, async (tx) => {
      await tx.query("SET LOCAL app.connected_workflow_write='on'");
      await tx.query(
        "INSERT INTO public.care_cases(id,patient_id,physician_id,kind,title,state,payload,due_on) VALUES($1,$2,$3,'decision','Synthetic','open','{}',public.clinic_today())",
        [choice, ids[0], owner.userId],
      );
    });
    const assessment = {
      decisionId: choice,
      version: 1,
      applicability: 'Synthetic relevance',
      limitations: 'Uncertain',
      disposition: 'revisit',
    };
    await assert.rejects(
      continuity(owner, 'review-citation', { ...target, assessment: { ...assessment, version: 2 } }),
      { status: 409 },
    );
    await assert.rejects(continuity(owner, 'review-citation', { ...target, patientId: ids[1], assessment }), {
      status: 409,
    });
    const saved = (await continuity(owner, 'review-citation', { ...target, assessment })) as {
      assessments: { changed: boolean; applicability: string }[];
    };
    assert.equal(saved.assessments[0]!.changed, false);
    const pending = async () =>
      ((await continuity(owner, 'safety-inbox', { kind: 'evidence' })) as { items: { id: string }[] }).items;
    assert.equal((await pending())[0]?.id, choice);
    await db.withActor(owner, async (tx) => {
      await tx.query("SET LOCAL app.connected_workflow_write='on'");
      await tx.query('UPDATE public.care_cases SET version=version+1 WHERE id=$1', [choice]);
    });
    assert.deepEqual(await pending(), []);
    assert.equal(saved.assessments[0]!.applicability, assessment.applicability);
    await assert.rejects(continuity(owner, 'review-citation', target));
    assert.equal((await chart(ids[0])).updates.length, 0);
    assert.equal((await chart(ids[1])).updates.length, 1);
    await db.withoutActor((tx) =>
      tx.query(
        "INSERT INTO private.research_watch_events(generation,pmid,kind,fingerprint,title,notices) VALUES($1,'3456','notice','version2','Correction',ARRAY['Notice'])",
        [generation],
      ),
    );
    const prior = async (patientId: string) =>
      ((await chart(patientId)).updates[0] as { id: string; priorDecisions: string[] }).priorDecisions;
    assert.deepEqual(await prior(ids[0]), ['Synthetic']);
    assert.deepEqual(await prior(ids[1]), []);
    await continuity(owner, 'link', { patientId: ids[1], generation, follow: false });
    await assert.rejects(continuity(owner, 'review-citation', { ...target, patientId: ids[1] }));
    await watch.researchWatchAction(owner, 'unfollow', { id: b.id, generation });
  });
  it('checks source hashes and notices before model disclosure and sends only the selected source material',async t=>{
    await reserveMockPubMed(t,db.pool);
    const active=config.AI_RESEARCH_FOLLOWUPS_ENABLED,oldKey=process.env.AI_GATEWAY_API_KEY;
    config.AI_RESEARCH_FOLLOWUPS_ENABLED=true;process.env.AI_GATEWAY_API_KEY='synthetic-stub-only';
    // Trial accounts with no consumed notes can use the model under the existing access rule.
    const s=research.parseMedline(medline,['123'])[0]!,body={question:'Who was enrolled?',sources:[{pmid:'123',hash:s.hash}],previousQuestions:['What was the study population?'],confirmed:true,noPatientData:true};
    let current=medline,modelCalls=0;
    const f=mock.method(globalThis,'fetch',async(url:URL|string,init?:RequestInit)=>{
      if(String(url).includes('eutils.ncbi.nlm.nih.gov'))return new Response(current);
      modelCalls++;const sent=JSON.parse(JSON.parse(String(init?.body)).messages[1].content);
      assert.deepEqual(sent,{previousQuestions:body.previousQuestions,question:body.question,sources:[{pmid:s.pmid,title:s.title,abstract:s.abstract}]});
      return Response.json({choices:[{message:{content:JSON.stringify({claims:[{pmid:'123',quote:s.abstract,answer:'The source excludes those over 75.'}]})}}]});
    });
    try{
      const result=await followup.researchFollowup(owner,body);assert.equal(result.claims[0]?.quote,s.abstract);
      current=medline.replace('not enrolled','included');await assert.rejects(followup.researchFollowup(owner,body),{status:409});
      current=medline+'RIN - Synthetic retraction\n';const revised=research.parseMedline(current,['123'])[0]!;
      await assert.rejects(followup.researchFollowup(owner,{...body,sources:[{pmid:'123',hash:revised.hash}]}),{status:409});assert.equal(modelCalls,1);
    }finally{f.mock.restore();config.AI_RESEARCH_FOLLOWUPS_ENABLED=active;if(oldKey===undefined)delete process.env.AI_GATEWAY_API_KEY;else process.env.AI_GATEWAY_API_KEY=oldKey;}
  });
});
