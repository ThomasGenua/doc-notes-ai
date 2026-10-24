// @vitest-environment jsdom
import {afterEach,expect,it} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {useState} from 'react';
import {DecisionConsultFields} from './DecisionConsultFields';
import {emptyCarePayload,refreshCareSource,careWorksheet,type CarePayload} from '@/lib/careCases';
import {DECISION_CONSULT_MESSAGES} from '@/lib/decisionConsultMessages';
afterEach(cleanup);
const source={id:'report',kind:'document' as const,label:'Synthetic report',content:'Synthetic exact answer.',hash:'hash',date:null};
function fixture():CarePayload{return {...emptyCarePayload(),sources:[source],consultation:{referralId:'referral',reportId:'report',questions:[{id:'question',question:'Synthetic question',referralQuote:'Synthetic original question',coverage:'answered',reportQuote:source.content,assessment:'Previously reviewed',followupItemId:null}]}};}
function Editor({saved=false}:{saved?:boolean}){const [payload,setPayload]=useState(fixture());return <><DecisionConsultFields kind="consultation" payload={payload} sources={[source,{...source,id:'referral',kind:'referral'}]} onChange={setPayload} saved={saved}/><output>{JSON.stringify(payload)}</output></>;}
it('invalidates answer review when an evidence passage changes',()=>{
  render(<Editor/>);fireEvent.change(screen.getByLabelText('Exact report passage'),{target:{value:'Changed passage'}});
  expect((screen.getByLabelText('Answer coverage') as HTMLSelectElement).value).toBe('pending');
  expect((screen.getByLabelText('Clinician assessment of the answer') as HTMLTextAreaElement).value).toBe('');
});
it('keeps not-located distinct from pending and clears claimed evidence',()=>{
  render(<Editor/>);fireEvent.change(screen.getByLabelText('Answer coverage'),{target:{value:'not_located'}});
  expect((screen.getByLabelText('Answer coverage') as HTMLSelectElement).value).toBe('not_located');
  expect((screen.getByLabelText('Exact report passage') as HTMLTextAreaElement).value).toBe('');
  fireEvent.click(screen.getByRole('button',{name:'Add follow-up for this question'}));
  const value=JSON.parse(screen.getByRole('status').textContent!);expect(value.items[0].decision).toBe('pending');expect(value.items[0].responsible).toBe('');expect(value.consultation.questions[0].followupItemId).toBe(value.items[0].id);
});
it('does not allow removing saved questions or changing saved referral/report identity',()=>{
  render(<Editor saved/>);expect((screen.getByLabelText('Original referral') as HTMLSelectElement).disabled).toBe(true);
  expect((screen.getByLabelText('Consultation report') as HTMLSelectElement).disabled).toBe(true);expect(screen.queryByRole('button',{name:'Remove unsaved question'})).toBeNull();
});
it('relinking a source invalidates all consultation answers without changing their wording',()=>{
  const next=refreshCareSource(fixture(),{...source,hash:'new'});expect(next.consultation!.questions[0]).toMatchObject({coverage:'pending',assessment:'',reportQuote:source.content});
});
it('includes decision rationale and question coverage in the source-linked worksheet',()=>{
  expect(careWorksheet('Synthetic review',fixture(),[source])).toContain('Clinician-assessed coverage: answered');
  const payload={...emptyCarePayload(),decisionMemory:{choice:'Actual decision',rationale:'Actual rationale',alternatives:'Not discussed',patientPreference:'Not recorded',revisitWhen:'Next visit',sourceId:null,quote:''}};
  expect(careWorksheet('Synthetic memory',payload,[])).toContain('Rationale: Actual rationale');
});
it('has nonempty interface translations in all six requested languages',()=>{
  for(const values of Object.values(DECISION_CONSULT_MESSAGES)){expect(values).toHaveLength(6);expect(values.every(v=>v.trim().length>0)).toBe(true);}
});
