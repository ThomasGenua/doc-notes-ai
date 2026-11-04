import {after,before,describe,it,mock} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {canadianReferenceRevision,canadianReferenceText,type CanadianReference} from './research-canadian-reference.js';
describe('manual Canadian references - restricted private library',{skip:!process.env.DATABASE_URL},()=>{
  let db:typeof import('../../db.js'),library:typeof import('./workbench-library.js'),research:typeof import('./research.js');
  const owner={userId:randomUUID(),email:`${randomUUID()}@test.local`},peer={userId:randomUUID(),email:`${randomUUID()}@test.local`};
  const id=randomUUID();let today:string,future:string,hash:string;
  const reference=():CanadianReference=>({kind:'canada-ca-manual',url:'https://www.canada.ca/en/health-canada/services/synthetic-test.html',
    title:'Synthetic source, not a real guideline',sourceRevision:'Not stated',sourceDate:'',accessedOn:today,
    locator:'Synthetic section',applicability:'Current local guidance requires review.',
    assessment:`Synthetic notes, no clinical conclusion.\nhttps://pubmed.ncbi.nlm.nih.gov/12345/\nSnapshot: ${'a'.repeat(64)}`});
  const body=(ref=reference())=>({id,familyId:id,previousVersion:0,kind:'evidence',name:'Synthetic manual Canadian reference',practiceId:null,approved:false,confirmed:true,
    content:{body:canadianReferenceText(ref),sourceUrl:ref.url,revision:canadianReferenceRevision,province:'Ontario',owner:'Synthetic reviewer',
      publishedOn:today,reviewBy:today,approvalReference:'',noPatientData:true,permissionConfirmed:true,steps:[],requiredSources:[],canadianReference:ref}});
  before(async()=>{
    db=await import('../../db.js');library=await import('./workbench-library.js');research=await import('./research.js');
    await db.withoutActor(async tx=>{for(const actor of [owner,peer])await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())',[actor.userId,actor.email]);});
    const dates=(await db.withoutActor(tx=>tx.query('SELECT public.clinic_today()::text AS today,(public.clinic_today()+1)::text AS future'))).rows[0];today=dates.today;future=dates.future;
  });
  after(async()=>{
    mock.restoreAll();
    await db?.withoutActor(async tx=>{await tx.query("SET LOCAL app.allow_destructive_purge='on'");await tx.query('DELETE FROM public.users WHERE id=ANY($1)',[[owner.userId,peer.userId]]);});
    await db?.pool.end();if(db?.adminPool!==db?.pool)await db?.adminPool.end();
  });
  it('rejects altered provenance, patient context, false permissions and future access dates',async()=>{
    for(const invalid of [
      {...body(),patientId:randomUUID()},
      {...body(),kind:'playbook'},
      {...body(),content:{...body().content,body:'Altered source body'}},
      {...body(),content:{...body().content,noPatientData:false}},
      {...body(),content:{...body().content,permissionConfirmed:false}},
      body({...reference(),accessedOn:future}),
    ])await assert.rejects(library.workbenchLibraryAction(owner,'save',invalid),{status:400});
    assert.equal((await db.withActor(owner,tx=>tx.query('SELECT id FROM public.workbench_library WHERE id=$1',[id]))).rowCount,0);
  });
  it('persists exact metadata privately and unapproved with stable retries and restricted RLS',async()=>{
    const role=(await db.pool.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];assert.equal(role.rolsuper,false);assert.equal(role.rolbypassrls,false);
    const saved=await library.workbenchLibraryAction(owner,'save',body()) as {hash:string};hash=saved.hash;
    assert.deepEqual(await library.workbenchLibraryAction(owner,'save',body()),saved);
    await assert.rejects(library.workbenchLibraryAction(owner,'save',{...body(),name:'Changed retry'}),{status:409});
    const stored=(await db.withActor(owner,tx=>tx.query('SELECT content,practice_id,approved,hash FROM public.workbench_library WHERE id=$1',[id]))).rows[0];
    assert.deepEqual(stored.content.canadianReference,reference());assert.equal(stored.content.body,canadianReferenceText(reference()));
    assert.equal(stored.practice_id,null);assert.equal(stored.approved,false);assert.equal(stored.hash,hash);
    assert.equal((await db.withActor(peer,tx=>tx.query('SELECT id FROM public.workbench_library WHERE id=$1',[id]))).rowCount,0);
    const hidden=await library.workbenchLibraryAction(peer,'list',{kind:'evidence',query:'Synthetic manual Canadian reference'}) as {items:unknown[]};assert.equal(hidden.items.length,0);
    const own=await library.workbenchLibraryAction(owner,'review-queue',{window:'due'}) as {items:Array<{id:string}>};assert.ok(own.items.some(item=>item.id===id));
  });
  it('refuses automated rechecks before any provider call even if clinician notes contain a PubMed block',async()=>{
    const fetcher=mock.method(globalThis,'fetch',async()=>{throw Error('No external call is permitted');});
    await assert.rejects(research.researchAction(owner,'recheck',{libraryId:id,libraryHash:hash,confirmed:true}),/require manual review/);
    await assert.rejects(research.researchAction(peer,'recheck',{libraryId:id,libraryHash:hash,confirmed:true}),{status:404});
    assert.equal(fetcher.mock.calls.length,0);fetcher.mock.restore();
  });
  it('preserves provenance in immutable review revisions, detects stale versions and honors withdrawal',async()=>{
    const next=randomUUID();
    const revision={...body(),id:next,previousVersion:1,content:{...body().content,reviewBy:future}};
    await library.workbenchLibraryAction(owner,'save',revision);
    await assert.rejects(library.workbenchLibraryAction(owner,'save',{...revision,id:randomUUID()}),{status:409});
    const stored=(await db.withActor(owner,tx=>tx.query('SELECT content FROM public.workbench_library WHERE id=$1',[next]))).rows[0];assert.deepEqual(stored.content.canadianReference,reference());
    await library.workbenchLibraryAction(owner,'withdraw',{id:next,confirmed:true});
    const queue=await library.workbenchLibraryAction(owner,'review-queue',{window:'all'}) as {items:unknown[]};assert.equal(queue.items.length,0);
  });
});
