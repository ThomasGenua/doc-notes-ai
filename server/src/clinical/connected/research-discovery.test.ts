import {it} from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL??='postgres://synthetic:synthetic@127.0.0.1:55439/synthetic';
process.env.JWT_SIGNING_KEY??='synthetic-research-watch-tests-only';
const {watchTerm,watchEvent}=await import('./research-watches.js');
const {verifiedFollowup,researchFollowup}=await import('./research-followup.js');
const {parseMedline}=await import('./research.js');
const {pubmedWatchQuery,pubmedQuery}=await import('./research-query.js');
const s=parseMedline('PMID- 123\nTI  - Synthetic trial\nAB  - Adults over 75 were not enrolled. Follow-up duration was not specified.\n',['123'])[0]!;
it('pins an explicitly open-ended watch across New Year without changing the one-time query',()=>{
  const q={population:'Adults',intervention:'Walking',comparison:'',outcome:'',design:'any' as const,since:'2020'};
  assert.match(pubmedQuery(q,2026)!,/2020:2026/);assert.match(pubmedWatchQuery(q,2026)!,/2020:3000/);
  assert.equal(pubmedWatchQuery(q,2026),pubmedWatchQuery(q,2027));assert.equal(pubmedWatchQuery({...q,since:'2028'},2026),null);
});
it('uses PubMed create dates for discovery, revision dates for notices, and never scans before consent',()=>{
  const base={query:'(Adults) AND (Exercise)',scan_day:'2026-01-01',start_day:'2025-12-31'};
  assert.equal(watchTerm({...base,stream:'new'}),'((Adults) AND (Exercise)) AND 2025/12/31:2026/01/01[crdt]');
  assert.match(watchTerm({...base,start_day:'2025-11-01',stream:'notice'}),/2025\/12\/30:2026\/01\/01\[lr\].*hasretractionin/);
  assert.equal(watchEvent(s,'new').kind,'new');
  const flagged={...s,notices:['RIN: Synthetic retraction']};assert.deepEqual(watchEvent(flagged,'new'),watchEvent(flagged,'notice'));
  assert.equal(watchEvent({...s,publicationTypes:['Retracted Publication']},'new').kind,'notice');
  assert.equal(watchEvent(s,'notice').kind,'notice');
});
it('verifies every answer against one exact passage in a selected PMID, fails the entire invalid answer and allows abstention',()=>{
  const claim={pmid:'123',quote:'Adults over 75 were not enrolled.',answer:'The abstract excludes this age group.'};
  assert.deepEqual(verifiedFollowup({claims:[claim]},[s]),[claim]);assert.deepEqual(verifiedFollowup({claims:[]},[s]),[]);
  for(const claims of [[claim,{...claim,pmid:'999'}],[{...claim,quote:'Adults over 75 were enrolled.'}],[claim,claim]])assert.throws(()=>verifiedFollowup({claims},[s]),/verified/);
  assert.throws(()=>verifiedFollowup({claims:[claim]},[{...s,abstract:s.abstract+s.abstract}]),/verified/);
  assert.throws(()=>verifiedFollowup({claims:[],outsideAnswer:'invented'},[s]),/format/);
});
it('rejects chart fields, client-supplied abstracts, absent consent and disabled model access before any external call',async()=>{
  const actor={userId:'synthetic',email:''},body={question:'Who was enrolled?',sources:[{pmid:s.pmid,hash:s.hash}],previousQuestions:[],confirmed:true,noPatientData:true};
  for(const b of [{...body,patientId:'x'},{...body,noPatientData:false},{...body,sources:[{...body.sources[0],abstract:'untrusted'}]},{...body,previousQuestions:Array(3).fill('Prior question?')}])
    await assert.rejects(researchFollowup(actor,b),{status:400});
  if(process.env.AI_RESEARCH_FOLLOWUPS_ENABLED!=='true')await assert.rejects(researchFollowup(actor,body),{status:503});
});
