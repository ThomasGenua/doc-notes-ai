// @vitest-environment jsdom
import {useState} from 'react';
import {afterEach,expect,it} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {LongitudinalReviewFields} from './LongitudinalReviewFields';
import {emptyCarePayload,emptyTreatmentResponse,type CarePayload} from '@/lib/careCases';
afterEach(cleanup);
function Harness({kind,initial}:{kind:'discrepancy'|'response';initial:CarePayload}){
  const [payload,setPayload]=useState(initial);return <><LongitudinalReviewFields kind={kind} payload={payload} sources={[]} onChange={setPayload}/><output data-testid="payload">{JSON.stringify(payload)}</output></>;
}
it('resets an assessed discrepancy when its source passage changes; follow-up remains a review item',()=>{
  const side={sourceId:'n',quote:'Recorded passage',context:'reported' as const,eventOn:null};
  render(<Harness kind="discrepancy" initial={{...emptyCarePayload(),discrepancies:[{id:'d',topic:'Compare accounts',left:side,right:{...side,sourceId:'r'},status:'clarified',resolution:'Previous assessment',followupItemId:null}]}}/>);
  fireEvent.change(screen.getAllByLabelText('Exact supporting passage')[0],{target:{value:'Changed passage'}});
  expect((screen.getByLabelText('Review decision') as HTMLSelectElement).value).toBe('pending');
  expect((screen.getByLabelText('Clinician assessment') as HTMLTextAreaElement).value).toBe('');
  fireEvent.click(screen.getByRole('button',{name:'Add follow-up review item'}));
  const payload=JSON.parse(screen.getByTestId('payload').textContent!);expect(payload.items[0]).toMatchObject({decision:'pending',dueOn:null});expect(payload.discrepancies[0].followupItemId).toBe(payload.items[0].id);
});
it('clears the treatment conclusion when evidence is changed',()=>{
  render(<Harness kind="response" initial={{...emptyCarePayload(),treatmentResponse:{...emptyTreatmentResponse(),conclusion:'Previous conclusion'}}}/>);
  fireEvent.change(screen.getByLabelText('Recorded treatment change'),{target:{value:'New documented change'}});
  expect((screen.getByLabelText('Clinician assessment') as HTMLTextAreaElement).value).toBe('');
  fireEvent.click(screen.getByRole('button',{name:'Add observation'}));
  expect((screen.getByLabelText('Reported by') as HTMLSelectElement).value).toBe('unknown');
  expect((screen.getByLabelText('Value') as HTMLInputElement).value).toBe('');
});
