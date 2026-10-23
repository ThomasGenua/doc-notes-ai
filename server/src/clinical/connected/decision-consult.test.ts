import {it} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {CareSource} from './care-cases.js';
process.env.DATABASE_URL??='postgres://synthetic:synthetic@127.0.0.1:55439/synthetic';
process.env.JWT_SIGNING_KEY??='synthetic-decision-tests-only-20261023';
const {carePayload,validateCareDecisions}=await import('./care-cases.js');
const {retainConsultation}=await import('./decision-consult.js');
const referralId=randomUUID(),reportId=randomUUID(),questionId=randomUUID(),itemId=randomUUID();
const sources:[CareSource,CareSource]=[{id:referralId,kind:'referral',hash:'r'.repeat(64),label:'Referral',content:'Please address the documented question.',date:null},
  {id:reportId,kind:'document' as const,hash:'d'.repeat(64),label:'Report',content:'The documented answer is recorded here.',date:null}];
const base=()=>({sources:sources.map(({id,kind,hash})=>({id,kind,hash})),notes:'Clinician review outcome.',details:{date:null,medication:'',dose:'',pharmacy:'',destination:'',requirementSource:'',verifiedOn:null,decision:'pending' as const,decisionReason:''},items:[]});
const review=()=>carePayload.parse({...base(),consultation:{referralId,reportId,questions:[{id:questionId,question:'Documented question',referralQuote:sources[0].content,coverage:'answered',reportQuote:sources[1].content,assessment:'The passage addresses this question.',followupItemId:null}]}});
it('requires explicit decision reasoning and never supplies patient preferences',()=>{
  const memory={choice:'Defer the recorded option.',rationale:'Patient preference discussed at this visit.',alternatives:'Not discussed',patientPreference:'Not recorded',revisitWhen:'Review at the next appointment.',sourceId:null,quote:''};
  assert.equal(carePayload.safeParse({...base(),decisionMemory:{...memory,rationale:''}}).success,false);
  assert.equal(carePayload.safeParse({...base(),decisionMemory:{...memory,patientPreference:undefined}}).success,false);
  validateCareDecisions('decision',carePayload.parse({...base(),decisionMemory:memory}),[],false);
  assert.throws(()=>validateCareDecisions('decision',carePayload.parse(base()),[],false),{status:400});
});
it('validates exact decision evidence without claiming unsourced corroboration',()=>{
  const payload=carePayload.parse({...base(),decisionMemory:{choice:'Recorded decision.',rationale:'Actual clinician reasoning.',alternatives:'Not discussed',patientPreference:'Not discussed',revisitWhen:'Review next visit.',sourceId:null,quote:'Invented evidence'}});
  assert.throws(()=>validateCareDecisions('decision',payload,sources,false),{status:422});
  payload.decisionMemory!.sourceId=reportId;
  assert.throws(()=>validateCareDecisions('decision',payload,sources,false),{status:422});
});
it('rejects a consultation payload in another kind and wrong source kinds',()=>{
  assert.throws(()=>validateCareDecisions('condition',review(),sources,false),{status:400});
  assert.throws(()=>validateCareDecisions('consultation',review(),[sources[0]],false),{status:422});
});
it('requires a unique original question passage and report evidence for answered questions',()=>{
  const payload=review();validateCareDecisions('consultation',payload,sources,false);
  payload.consultation!.questions[0]!.reportQuote='';
  assert.throws(()=>validateCareDecisions('consultation',payload,sources,false),{status:422});
  assert.throws(()=>validateCareDecisions('consultation',review(),[sources[0],{...sources[1],content:`${sources[1].content} ${sources[1].content}`}],false),{status:422});
  const wrong=review();wrong.consultation!.questions[0]!.referralQuote='An invented question';
  assert.throws(()=>validateCareDecisions('consultation',wrong,sources,false),{status:422});
});
it('does not treat pending or not-located answers as completed follow-up',()=>{
  const payload=review(),question=payload.consultation!.questions[0]!;
  question.coverage='pending';validateCareDecisions('consultation',payload,sources,false);
  assert.throws(()=>validateCareDecisions('consultation',payload,sources,true),{status:400});
  question.coverage='not_located';
  assert.throws(()=>validateCareDecisions('consultation',payload,sources,false),{status:422});
  question.reportQuote='';validateCareDecisions('consultation',payload,sources,false);
  assert.throws(()=>validateCareDecisions('consultation',payload,sources,true),{status:400});
  payload.items.push({id:itemId,category:'question',text:'Clarify with the receiving office.',sourceId:null,quote:'',decision:'done',responsible:'Ordering clinician',dueOn:null,outcome:'Clinician recorded the actual clarification.'});question.followupItemId=itemId;
  validateCareDecisions('consultation',payload,sources,true);
});
it('requires an assessment and an accountable person for accepted recommendations',()=>{
  const payload=review();payload.consultation!.questions[0]!.assessment='';
  assert.throws(()=>validateCareDecisions('consultation',payload,sources,false),{status:400});
  payload.consultation!.questions[0]!.assessment='Clinician assessed this passage.';
  payload.items.push({id:itemId,category:'appointment',text:'Discuss documented recommendation.',sourceId:reportId,quote:sources[1].content,decision:'accept',responsible:'',dueOn:null,outcome:''});
  assert.throws(()=>validateCareDecisions('consultation',payload,sources,false),{status:400});
});
it('retains saved questions and the exact referral/report pairing',()=>{
  const prior=review();retainConsultation(prior,review());
  const changed=review();changed.consultation!.reportId=randomUUID();assert.throws(()=>retainConsultation(prior,changed),{status:409});
  const removed=review();removed.consultation!.questions=[];assert.throws(()=>retainConsultation(prior,removed),{status:409});
});
