import {expect,it} from 'vitest';
import {applyDecisionSuggestion,applyQuestionSuggestion,applyDiscrepancySuggestion} from './careDrafts';
import {emptyCarePayload,type CareSource} from './careCases';
const source:CareSource={id:'n',kind:'note',hash:'h',label:'Synthetic',date:null,content:'Documented decision.'};
const row={choice:source.content,rationale:null,alternatives:null,patientPreference:null,revisitWhen:null};
it('adds discrepancies only as pending review, without changing sources or creating tasks',()=>{
  const right={...source,id:'r',content:'A different recorded account.'},payload={...emptyCarePayload(),sources:[source,right],discrepancies:[]};
  const candidate={topic:'Compare accounts',left:{sourceId:source.id,quote:source.content},right:{sourceId:right.id,quote:right.content}};
  const next=applyDiscrepancySuggestion(payload,candidate)!;
  expect(next.discrepancies?.[0]).toMatchObject({status:'pending',resolution:'',followupItemId:null,left:{context:'uncertain',eventOn:null},right:{context:'uncertain',eventOn:null}});
  expect(next.sources).toEqual(payload.sources);expect(next.items).toEqual([]);expect(payload.discrepancies).toEqual([]);
  expect(applyDiscrepancySuggestion(next,{...candidate,left:candidate.right,right:candidate.left})).toBeNull();
  expect(applyDiscrepancySuggestion(payload,{...candidate,right:candidate.left})).toBeNull();
  expect(applyDiscrepancySuggestion({...payload,sources:[source]},candidate)).toBeNull();
});
it('prefills only an explicitly linked empty decision, keeping missing details blank',()=>{
  const payload={...emptyCarePayload(),sources:[source]};
  const next=applyDecisionSuggestion(payload,row,source)!;
  expect(next.decisionMemory).toEqual({choice:source.content,rationale:'',alternatives:'',patientPreference:'',revisitWhen:'',sourceId:'n',quote:source.content});
  expect(payload.decisionMemory).toBeUndefined();expect(next.items).toEqual([]);
  expect(applyDecisionSuggestion(next,row,source)).toBeNull();
  expect(applyDecisionSuggestion(emptyCarePayload(),row,source)).toBeNull();
  expect(applyDecisionSuggestion(payload,row,{...source,hash:'changed'})).toBeNull();
});
it('never overwrites a clinician edit in any memory field',()=>{
  const payload=applyDecisionSuggestion({...emptyCarePayload(),sources:[source]},row,source)!;
  for(const field of ['choice','rationale','alternatives','patientPreference','revisitWhen','quote']){
    const memory={choice:'',rationale:'',alternatives:'',patientPreference:'',revisitWhen:'',quote:'',sourceId:null,[field]:'Clinician entry'};
    expect(applyDecisionSuggestion({...payload,decisionMemory:memory},row,source)).toBeNull();
  }
});
it('adds only pending questions, without tasks or an assessment; refuses changed pairs/duplicates',()=>{
  const payload={...emptyCarePayload(),consultation:{referralId:'r',reportId:'d',questions:[]}};
  const next=applyQuestionSuggestion(payload,{referralQuote:'Question?',reportQuote:'Candidate passage'},'r','d')!;
  expect(next.consultation?.questions[0]).toMatchObject({coverage:'pending',assessment:'',followupItemId:null,reportQuote:'Candidate passage'});
  expect(next.items).toEqual([]);expect(payload.consultation.questions).toEqual([]);
  expect(applyQuestionSuggestion(next,{referralQuote:'Question?',reportQuote:null},'r','d')).toBeNull();
  expect(applyQuestionSuggestion(payload,{referralQuote:'Question?',reportQuote:null},'r','other')).toBeNull();
  expect(applyQuestionSuggestion({...next,consultation:{...next.consultation!,questions:Array(20).fill(next.consultation!.questions[0])}},{referralQuote:'New question?',reportQuote:null},'r','d')).toBeNull();
});
