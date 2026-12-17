import {it} from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL??='postgres://synthetic:synthetic@127.0.0.1:55439/synthetic';
process.env.JWT_SIGNING_KEY??='synthetic-research-tests-only-20261029';
const {boundedText,parseMedline,pubmedUrl,verifyResearchBrief,savedResearchReferences}=await import('./research.js');
const medline='PMID- 12345\nTI  - Synthetic study\n      continued title\nAB  - Synthetic observed result, not proof of causation.\n      Follow-up was incomplete.\nDP  - 2025 Jan\nPT  - Randomized Controlled Trial\nEIN - Synthetic correction\n';
it('rechecks only bounded canonical PubMed reference blocks, including legacy saved appraisals',()=>{
  const block=`https://pubmed.ncbi.nlm.nih.gov/12345/\nSnapshot: ${'a'.repeat(64)}`;
  assert.deepEqual(savedResearchReferences(block),[{pmid:'12345',hash:'a'.repeat(64)}]);
  for(const bad of ['',block.replace('pubmed.ncbi.nlm.nih.gov','evil.test'),block.replace('12345','../secret'),block+'\n'+block])assert.throws(()=>savedResearchReferences(bad),/unambiguous/);
});
it('parses MEDLINE continuations and preserves notices and absence of abstracts',()=>{
  const sources=parseMedline(medline,['12345']);assert.equal(sources[0]!.title,'Synthetic study continued title');assert.match(sources[0]!.abstract,/Follow-up was incomplete/);assert.deepEqual(sources[0]!.notices,['EIN: Synthetic correction']);assert.equal(sources[0]!.hash.length,64);
  assert.equal(parseMedline('PMID- 123\nTI  - No abstract\n',['123'])[0]!.abstract,'');
  assert.throws(()=>parseMedline(medline,['999']),/unexpected/);assert.throws(()=>parseMedline(medline,['12345','999']),/unavailable/);assert.throws(()=>parseMedline(medline+medline,['12345']),/unavailable/);
});
it('rejects invented/ambiguous citations and duplicate findings',()=>{
  const sources=parseMedline(medline,['12345']),finding={pmid:'12345',quote:'Synthetic observed result, not proof of causation.',interpretation:'Clinician must examine the limitations.'};
  verifyResearchBrief({findings:[finding],questions:[]},sources);
  assert.throws(()=>verifyResearchBrief({findings:[{...finding,pmid:'999'}],questions:[]},sources),/verified/);
  assert.throws(()=>verifyResearchBrief({findings:[{...finding,quote:'This study proves benefit.'}],questions:[]},sources),/verified/);
  assert.throws(()=>verifyResearchBrief({findings:[finding,finding],questions:[]},sources),/Duplicate/);
  assert.throws(()=>verifyResearchBrief({findings:[finding],questions:[]},[{...sources[0]!,abstract:finding.quote+finding.quote}]),/verified/);
});
it('cannot change the retrieval host through the query and bounds streaming responses',async()=>{
  const url=pubmedUrl('esearch',{term:'https://127.0.0.1/secret?db=other',db:'other'});assert.equal(url.hostname,'eutils.ncbi.nlm.nih.gov');assert.equal(url.searchParams.get('db'),'pubmed');
  assert.equal(await boundedText(new Response('safe'),5),'safe');await assert.rejects(()=>boundedText(new Response('too large'),5),/size/);await assert.rejects(()=>boundedText(new Response('error',{status:500})),/failed/);
});

it('only refreshes explicitly confirmed IDs and retains publication notices and order',async t=>{
  const {readCitations,researchDeepAction} = await import('./research-deep.js');
  const owner = {userId:'00000000-0000-4000-a000-000000000111',email:'example@test.invalid'};
  const body={ids:['111','222'],includePmcOpenAccess:false,confirmed:true};
  const urls:URL[]=[];
  const first='PMID- 111\nTI  - First\nAB  - Synthetic abstract';
  const second='PMID- 222\nTI  - Second\nAB  - Synthetic abstract\nPT  - Retracted Publication\nRIN - Later publication';
  t.mock.method(globalThis,'fetch',async (url:URL)=>{
    urls.push(new URL(String(url)));
    return new Response(urls.length===1?second+'\n\n'+first:first);
  });
  for (const invalid of [{ids:['111','111']},{confirmed:false},{question:'Unexpected question'},{ids:['111','bad']}]) {
    await assert.rejects(researchDeepAction(owner,'reload-sources',{...body,...invalid}),{status:400});
  }
  assert.equal(urls.length,0);
  const refreshed=await readCitations(body.ids,false);
  assert.equal(urls.length,1);
  assert.equal(urls[0]?.searchParams.get('id'),'111,222');
  assert.equal(urls[0]?.searchParams.has('term'),false);
  assert.deepEqual(refreshed.map(s=>s.pmid),body.ids);
  assert.ok(refreshed[1]?.notices.length);
  await assert.rejects(readCitations(body.ids,false),{status:502});
});
