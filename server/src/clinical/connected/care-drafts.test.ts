import {it} from 'node:test';
import assert from 'node:assert/strict';
import type {CareSource} from './care-cases.js';
process.env.DATABASE_URL??='postgres://synthetic:synthetic@127.0.0.1:55439/synthetic';
process.env.JWT_SIGNING_KEY??='synthetic-care-drafts-tests-only-20261023';
const {verifyCareDraft,CARE_DRAFT_PROMPTS,careDraftAction}=await import('./care-drafts.js');
const {config}=await import('../../config.js');
const note:CareSource={id:'note',kind:'note',hash:'n'.repeat(64),label:'Synthetic note',date:null,content:'We deferred the option. The patient preferred another discussion. Revisit at the next appointment.'};
const row={choice:'We deferred the option.',rationale:null,alternatives:null,patientPreference:null,revisitWhen:null};
const question='Please assess the synthetic concern.',answer='The concern was discussed; no procedure was performed.';
const sources:CareSource[]=[{...note,id:'referral',kind:'referral',content:JSON.stringify({reason:question,notes:null,report_summary:'This is not an original question.'})},{...note,id:'report',kind:'document',content:answer}];
it('keeps unknown decision fields null and permits an empty result',()=>{
  assert.deepEqual(verifyCareDraft('decision',{decisions:[row]},[note]),{decisions:[row]});
  assert.deepEqual(verifyCareDraft('decision',{decisions:[]},[note]),{decisions:[]});
});
it('rejects invented, translated and ambiguous passages',()=>{
  for(const choice of ['A fabricated decision.','Nous avons reporté cette option.'])assert.throws(()=>verifyCareDraft('decision',{decisions:[{...row,choice}]},[note]));
  assert.throws(()=>verifyCareDraft('decision',{decisions:[row]},[{...note,content:`${note.content} ${note.content}`}]),{status:422});
  assert.throws(()=>verifyCareDraft('decision',{decisions:[{...row,rationale:'An inferred causal reason.'}]},[note]),{status:422});
});
it('preserves source-language quotations and explicit negative statements without translation',()=>{
  for(const choice of ['Nous avons reporté cette option.','Decidimos posponer esta opción.','Decidimos adiar esta opção.','我们决定暂缓这一方案。','この選択肢を延期することにしました。','Abbiamo deciso di rinviare questa opzione.','No procedure was performed.']){
    assert.deepEqual(verifyCareDraft('decision',{decisions:[{...row,choice}]},[{...note,content:choice}]),{decisions:[{...row,choice}]});
  }
});
it('rejects duplicate, overlong and extra model fields instead of coercing them',()=>{
  for(const raw of [{decisions:[row,row]},{decisions:[{...row,approved:true}]},{decisions:[{...row,choice:'x'.repeat(2001)}]},{decisions:[{choice:row.choice}]},{decisions:Array(6).fill(row)}])assert.throws(()=>verifyCareDraft('decision',raw,[note]));
});
it('returns candidate report quotes without inferring answer coverage',()=>{
  const raw={questions:[{referralQuote:question,reportQuote:answer}]};
  assert.deepEqual(verifyCareDraft('consultation',raw,sources),raw);
  assert.deepEqual(verifyCareDraft('consultation',{questions:[{referralQuote:question,reportQuote:null}]},sources),{questions:[{referralQuote:question,reportQuote:null}]});
  assert.throws(()=>verifyCareDraft('consultation',{questions:[{...raw.questions[0],coverage:'answered'}]},sources));
});
it('refuses referral metadata, summary-only questions and wrong report evidence',()=>{
  for(const raw of [{referralQuote:'This is not an original question.',reportQuote:null},{referralQuote:question,reportQuote:'Invented answer.'}])assert.throws(()=>verifyCareDraft('consultation',{questions:[raw]},sources),{status:422});
  assert.throws(()=>verifyCareDraft('consultation',{questions:[{referralQuote:question,reportQuote:null},{referralQuote:question,reportQuote:null}]},sources),{status:422});
});
it('prompts explicitly preserve negation and forbid invented reasoning or answer grades',()=>{
  assert.match(CARE_DRAFT_PROMPTS.decision,/negation/);assert.match(CARE_DRAFT_PROMPTS.decision,/never your own explanation/);
  assert.match(CARE_DRAFT_PROMPTS.consultation,/grade an answer/);assert.match(CARE_DRAFT_PROMPTS.consultation,/null proves no answer exists/);
});
it('fails closed by default, including the apply-time check',async()=>{
  assert.equal(config.AI_CARE_DRAFTS_ENABLED,false);
  const actor={userId:'synthetic',email:'synthetic@test.local'};
  for(const action of ['generate','verify'])await assert.rejects(careDraftAction(actor,action,{}),{status:503});
});
it('keeps discrepancy candidates unassessed and verifies both distinct source passages',()=>{
  const left={...note,id:'11111111-1111-4111-8111-111111111111'},right={...note,id:'22222222-2222-4222-8222-222222222222',content:'The patient reported taking the option previously.'};
  const candidate={topic:'Different recorded accounts',left:{sourceId:left.id,quote:'We deferred the option.'},right:{sourceId:right.id,quote:right.content}};
  assert.deepEqual(verifyCareDraft('discrepancy',{discrepancies:[candidate]},[left,right]),{discrepancies:[candidate]});
  for(const discrepancies of [[{...candidate,right:candidate.left}],[{...candidate,left:{...candidate.left,quote:'An invented passage.'}}],[candidate,{...candidate,left:candidate.right,right:candidate.left}],[{...candidate,status:'resolved'}]])assert.throws(()=>verifyCareDraft('discrepancy',{discrepancies},[left,right]));
  assert.equal(config.AI_DISCREPANCY_DRAFTS_ENABLED,false);
  assert.match(CARE_DRAFT_PROMPTS.discrepancy,/negation/);
});
