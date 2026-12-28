import {after,before,describe,it,mock} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {reserveMockPubMed} from './mock-pubmed-fixture.js';
describe('private research notebook — restricted database',{skip:!process.env.DATABASE_URL},()=>{
  let db:typeof import('../../db.js'),notebook:typeof import('./research-notebook.js'),library:typeof import('./workbench-library.js'),research:typeof import('./research.js');
  const owner={userId:randomUUID(),email:`${randomUUID()}@test.local`},peer={userId:randomUUID(),email:`${randomUUID()}@test.local`};
  const qid=randomUUID(),lid=randomUUID(),learningId=randomUUID();let today:string,future:string,sourceHash:string,libraryHash:string;
  const question={population:'Adults',intervention:'Exercise',comparison:'',outcome:'',design:'any',since:''};
  const medline='PMID- 12345\nTI  - Synthetic public source\nAB  - No clinical recommendation can be drawn from this synthetic source.\nDP  - 2025\n';
  const questionBody=()=>({id:qid,name:'Synthetic general question',question,confirmed:true,noPatientData:true});
  const learningBody=()=>({id:learningId,name:'Synthetic learning',libraryId:lid,libraryHash,question:'What limitations remain?',reflection:'Full text still needs independent review.',minutes:12,learnedOn:today,confirmed:true,noPatientData:true});
  const entry=(actor=owner,kind='research-learning',archived=false)=>notebook.researchNotebookAction(actor,'list',{kind,archived}) as Promise<{items:Array<{id:string;version:number;source_available:boolean;content:Record<string,unknown>}>}>;
  before(async()=>{
    db=await import('../../db.js');notebook=await import('./research-notebook.js');library=await import('./workbench-library.js');research=await import('./research.js');
    await db.withoutActor(async tx=>{for(const a of [owner,peer])await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())',[a.userId,a.email]);});
    const dates=(await db.withoutActor(tx=>tx.query('SELECT public.clinic_today()::text AS today,(public.clinic_today()+1)::text AS future'))).rows[0];today=dates.today;future=dates.future;
    sourceHash=research.parseMedline(medline,['12345'])[0]!.hash;
    const r=await library.workbenchLibraryAction(owner,'save',{id:lid,familyId:lid,previousVersion:0,kind:'evidence',name:'Synthetic research evidence',practiceId:null,approved:false,confirmed:true,content:{body:`Synthetic source\nhttps://pubmed.ncbi.nlm.nih.gov/12345/\nSnapshot: ${sourceHash}\nNotices: None returned`,sourceUrl:'https://pubmed.ncbi.nlm.nih.gov/12345/',revision:'Synthetic',owner:'Synthetic owner',province:'Ontario',publishedOn:today,reviewBy:today,approvalReference:'',permissionConfirmed:true,noPatientData:true,steps:[],requiredSources:[]}}) as {hash:string};libraryHash=r.hash;
  });
  after(async()=>{mock.restoreAll();await db?.withoutActor(async tx=>{await tx.query("SET LOCAL app.allow_destructive_purge='on'");await tx.query('DELETE FROM public.users WHERE id=ANY($1)',[[owner.userId,peer.userId]]);});await db?.pool.end();if(db?.adminPool!==db?.pool)await db?.adminPool.end();});
  it('persists exact saved questions with private RLS, explicit confirmation and idempotency',async()=>{
    const role=(await db.pool.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];assert.equal(role.rolsuper,false);assert.equal(role.rolbypassrls,false);
    await assert.rejects(notebook.researchNotebookAction(owner,'save-question',{...questionBody(),noPatientData:false}),{status:400});
    await assert.rejects(notebook.researchNotebookAction(owner,'save-question',{...questionBody(),question:{...question,since:String(Number(today.slice(0,4))+1)}}),{status:400});
    const saved=await notebook.researchNotebookAction(owner,'save-question',questionBody());assert.deepEqual(await notebook.researchNotebookAction(owner,'save-question',questionBody()),saved);
    await assert.rejects(notebook.researchNotebookAction(owner,'save-question',{...questionBody(),name:'Changed retry'}),{status:409});
    assert.deepEqual((await entry(owner,'research-question')).items[0]!.content.question,question);assert.equal((await entry(peer,'research-question')).items.length,0);
    assert.equal((await db.withActor(peer,tx=>tx.query('SELECT id FROM public.practice_work_configs WHERE id=$1',[qid]))).rowCount,0);
    await assert.rejects(db.withActor(owner,tx=>tx.query("UPDATE public.practice_work_configs SET name='Bypass' WHERE id=$1",[qid])));
  });
  it('archives and restores without rewriting saved content; stale and altered retries fail',async()=>{
    const body={id:qid,version:1,mutationId:randomUUID(),archived:true,confirmed:true};
    await assert.rejects(notebook.researchNotebookAction(peer,'archive',body),{status:404});
    const result=await notebook.researchNotebookAction(owner,'archive',body);assert.deepEqual(await notebook.researchNotebookAction(owner,'archive',body),result);
    await assert.rejects(notebook.researchNotebookAction(owner,'archive',{...body,archived:false}),{status:409});
    await assert.rejects(notebook.researchNotebookAction(owner,'archive',{...body,mutationId:randomUUID()}),{status:409});
    assert.equal((await entry(owner,'research-question')).items.length,0);assert.equal((await entry(owner,'research-question',true)).items.length,1);
    await notebook.researchNotebookAction(owner,'archive',{...body,version:2,mutationId:randomUUID(),archived:false});
    assert.deepEqual((await entry(owner,'research-question')).items[0]!.content.question,question);
    await assert.rejects(db.withActor(owner,async tx=>{await tx.query("SET LOCAL app.practice_work_write='on'");await tx.query("UPDATE public.practice_work_configs SET content=jsonb_set(content,'{question,population}','\"Changed\"'),version=version+1 WHERE id=$1",[qid]);}),/immutable/);
  });
  it('records a private reflection without copying the appraisal or granting credits',async()=>{
    await assert.rejects(notebook.researchNotebookAction(peer,'save-learning',learningBody()),{status:409});
    await assert.rejects(notebook.researchNotebookAction(owner,'save-learning',{...learningBody(),learnedOn:future}),{status:400});
    await assert.rejects(notebook.researchNotebookAction(owner,'save-learning',{...learningBody(),libraryHash:'0'.repeat(64)}),{status:409});
    const result=await notebook.researchNotebookAction(owner,'save-learning',learningBody());assert.deepEqual(await notebook.researchNotebookAction(owner,'save-learning',learningBody()),result);
    const records=(await entry()).items;assert.equal(records.length,1);assert.equal(records[0]!.content.minutes,12);assert.equal(records[0]!.content.accredited,false);assert.equal(records[0]!.source_available,true);
    assert.ok(!JSON.stringify(records).includes('No clinical recommendation can be drawn'));assert.equal((await entry(peer)).items.length,0);
  });
  it('rechecks only authorized saved IDs and never rewrites approval, date or snapshot',async t=>{
    await reserveMockPubMed(t,db.pool);
    const fetcher=mock.method(globalThis,'fetch',async(input:URL|string|Request)=>{const url=new URL(String(input));assert.equal(url.hostname,'eutils.ncbi.nlm.nih.gov');assert.equal(url.searchParams.get('id'),'12345');assert.equal(url.searchParams.has('term'),false);return new Response(medline);});
    const body={libraryId:lid,libraryHash,confirmed:true};
    await assert.rejects(research.researchAction(peer,'recheck',body),{status:404});assert.equal(fetcher.mock.calls.length,0);
    await db.withoutActor(async tx=>{
      await tx.query("SELECT pg_advisory_xact_lock(hashtext('research:pubmed'))");
      await assert.rejects(research.researchAction(owner,'recheck',body),{status:429});
    });
    assert.equal(fetcher.mock.calls.length,0);
    const same=await research.researchAction(owner,'recheck',body) as {items:Array<{changed:boolean}>};assert.equal(same.items[0]!.changed,false);
    fetcher.mock.mockImplementation(async()=>new Response(medline+'EIN - Correction requires review\n'));
    const changed=await research.researchAction(owner,'recheck',body) as {items:Array<{changed:boolean;notices:string[]}>};assert.equal(changed.items[0]!.changed,true);assert.equal(changed.items[0]!.notices.length,1);
    fetcher.mock.mockImplementation(async()=>new Response('Unavailable',{status:503}));await assert.rejects(research.researchAction(owner,'recheck',body),{status:502});
    const stored=(await db.withActor(owner,tx=>tx.query('SELECT hash,approved,content FROM public.workbench_library WHERE id=$1',[lid]))).rows[0];assert.equal(stored.hash,libraryHash);assert.equal(stored.approved,false);assert.equal(stored.content.reviewBy,today);assert.ok(!stored.content.body.includes('Correction requires review'));
    fetcher.mock.restore();
  });
  it('lists due entries privately and never resurrects a superseded version after withdrawal',async()=>{
    const queue=async(actor=owner,window='due')=>library.workbenchLibraryAction(actor,'review-queue',{window}) as Promise<{items:Array<{id:string}>}>;
    assert.ok((await queue()).items.some(r=>r.id===lid));assert.equal((await queue(peer)).items.length,0);
    const old=(await db.withActor(owner,tx=>tx.query('SELECT content FROM public.workbench_library WHERE id=$1',[lid]))).rows[0];const newId=randomUUID();
    await library.workbenchLibraryAction(owner,'save',{id:newId,familyId:lid,previousVersion:1,kind:'evidence',name:'Next synthetic version',practiceId:null,approved:false,confirmed:true,content:{...old.content,reviewBy:future}});
    assert.equal((await queue()).items.length,0);assert.ok((await queue(owner,'soon')).items.some(r=>r.id===newId));
    await library.workbenchLibraryAction(owner,'withdraw',{id:newId,confirmed:true});assert.equal((await queue(owner,'all')).items.length,0);
    await library.workbenchLibraryAction(owner,'withdraw',{id:lid,confirmed:true});assert.equal((await entry()).items[0]!.source_available,false);
    await assert.rejects(notebook.researchNotebookAction(owner,'save-learning',{...learningBody(),id:randomUUID()}),{status:409});await assert.rejects(research.researchAction(owner,'recheck',{libraryId:lid,libraryHash,confirmed:true}),{status:404});
  });
  it('saves all four queries and only retained references in the clinician’s private thread', async (t) => {
    await reserveMockPubMed(t, db.pool);
    const { researchDeepAction } = await import('./research-deep.js');
    const requests: string[] = [];
    t.mock.method(globalThis, 'fetch', async (input: URL | string | Request) => {
      const url = new URL(String(input));
      assert.equal(url.hostname, 'eutils.ncbi.nlm.nih.gov');
      requests.push(url.pathname);
      return url.pathname.includes('esearch')
        ? Response.json({ esearchresult: { count: '1', idlist: ['12345'] } })
        : new Response(medline);
    });
    const search = {
      question: 'blood pressure exercise',
      design: 'combined',
      includePmcOpenAccess: false,
      noPatientData: true,
      confirmed: true,
    };
    await assert.rejects(researchDeepAction(owner, 'deep-search', { ...search, confirmed: false }));
    assert.equal(requests.length, 0);
    const result = (await researchDeepAction(owner, 'deep-search', search)) as {
      queryUsed: string;
      manifest: Array<{ query: string; pmids: string[] }>;
      sources: Array<{
        pmid: string;
        title: string;
        journal: string;
        date: string;
        hash: string;
        url: string;
      }>;
    };
    assert.equal(requests.length, 5);
    assert.equal(result.sources.length, 1);
    assert.equal(new Set(result.manifest.map((r) => r.query)).size, 4);
    const payload = {
      queryUsed: result.queryUsed,
      question: search.question,
      manifest: result.manifest,
      turns: [],
      sources: result.sources.map(({ pmid, title, journal, date, hash, url }) => ({
        pmid,
        title,
        journal,
        date,
        hash,
        url,
      })),
    };
    const save = {
      id: randomUUID(),
      title: 'Synthetic comparison',
      mode: 'cited_chat',
      payload,
      expectedVersion: 0,
      mutationId: randomUUID(),
      confirmed: true,
      noPatientData: true,
    };
    await assert.rejects(
      researchDeepAction(owner, 'thread-save', {
        ...save,
        payload: { ...payload, manifest: result.manifest.map((r) => ({ ...r, pmids: ['98765'] })) },
      }),
    );
    await researchDeepAction(owner, 'thread-save', save);
    const list = async (user: typeof owner) =>
      ((await researchDeepAction(user, 'thread-list', {})) as { items: Array<{ payload: typeof payload }> })
        .items;
    assert.deepEqual((await list(owner))[0]?.payload.manifest, result.manifest);
    assert.equal((await list(peer)).length, 0);
    assert.equal(requests.length, 5);
  });
  it('paginates saved entries without losing or duplicating the boundary row',async()=>{
    for(let i=0;i<31;i++)await notebook.researchNotebookAction(owner,'save-question',{...questionBody(),id:randomUUID(),name:`Synthetic question ${i}`});
    const list=(cursor?:string)=>notebook.researchNotebookAction(owner,'list',{kind:'research-question',...(cursor?{cursor}:{})}) as Promise<{items:Array<{id:string}>;nextCursor:string|null}>;
    const first=await list();assert.equal(first.items.length,30);assert.ok(first.nextCursor);const second=await list(first.nextCursor);assert.equal(second.items.length,2);assert.equal(second.nextCursor,null);assert.equal(new Set([...first.items,...second.items].map(r=>r.id)).size,32);
  });
});
