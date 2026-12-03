// @vitest-environment jsdom
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {SAMPLE_HL7} from '@/utils/hl7Parser';
import {ManualLabIntake} from './ManualLabIntake';
import {HL7LabInterfaceView} from './HL7LabInterfaceView';
const {post}=vi.hoisted(()=>({post:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiPostText:post}));
vi.mock('@/hooks/useAuth',()=>({useAuth:()=>({user:{id:'synthetic-owner'}})}));
const source=['MSH|^~\\&|LAB|TEST|GPTDOC|CLINIC|20261201||ORU^R01|MANUAL-1|P|2.5','PID|||external^^^LAB||Example^Demo||20010101',
  'OBR|1|||T^Panel|||20261201','OBX|1|NM|T^Demo||0|unit|0-5|N|||F'].join('\n');
const original=()=>screen.getByLabelText('HL7 message text') as HTMLTextAreaElement;
const preview=()=>fireEvent.click(screen.getByRole('button',{name:'Preview lab message'}));
const submit=()=>screen.getByRole('button',{name:'Send to identity holding queue'});
const response={intakeId:'11111111-1111-4111-8111-111111111111',ack:'MSH|x\rMSA|AA|MANUAL-1|Accepted and held',idempotent:false,duplicate:false};
beforeEach(()=>post.mockReset());afterEach(cleanup);

it('requires fresh preview after edits; uncertain receipt retains the unmodified original for retry',async()=>{
  const onQueued=vi.fn();render(<ManualLabIntake owner="one" onQueued={onQueued}/>);
  fireEvent.change(original(),{target:{value:source}});preview();expect(post).not.toHaveBeenCalled();
  expect(screen.getByText(/Demo: 0 unit/)).toBeTruthy();
  const edited=source.replace('|0|unit','|1|unit');
  fireEvent.change(original(),{target:{value:edited}});
  expect(screen.queryByRole('button',{name:'Send to identity holding queue'})).toBeNull();
  preview();
  post.mockResolvedValueOnce({data:{...response,ack:'MSA|AA|OTHER|Accepted'},error:null})
    .mockResolvedValueOnce({data:null,error:{message:'Connection closed'}})
    .mockResolvedValueOnce({data:{...response,idempotent:true},error:null});
  fireEvent.click(submit());await screen.findByText(/Receipt not confirmed/);
  expect(original().value).toBe(edited);expect(onQueued).not.toHaveBeenCalled();
  fireEvent.click(submit());await screen.findByText('Connection closed');
  expect(original().value).toBe(edited);
  fireEvent.click(submit());await screen.findByText(/Previously received/);
  expect(original().value).toBe('');expect(onQueued).toHaveBeenCalledTimes(1);
  expect(post.mock.calls).toEqual(Array.from({length:3},()=>['/interop/hl7/inbound',edited]));
});

it('never queues a built-in example or an HRM preview; a real submission cannot be double clicked',async()=>{
  render(<HL7LabInterfaceView/>);
  fireEvent.click(screen.getByRole('button',{name:'Sample lab'}));preview();
  expect(screen.queryByRole('button',{name:'Send to identity holding queue'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'HRM report example'}));preview();await screen.findByText(/Document preview only/);
  expect(screen.queryByRole('button',{name:'Send to identity holding queue'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Clear input'}));
  fireEvent.change(original(),{target:{value:SAMPLE_HL7}});preview();
  expect(screen.queryByRole('button',{name:'Send to identity holding queue'})).toBeNull();expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Clear input'}));fireEvent.change(original(),{target:{value:source}});
  fireEvent.click(screen.getByRole('button',{name:'Sample lab'}));expect(original().value).toBe(source);preview();
  let done!:()=>void;
  post.mockImplementationOnce(()=>new Promise(resolve=>{done=()=>resolve({data:response,error:null});}));
  const button=submit();fireEvent.click(button);fireEvent.click(button);expect(post).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/Received for identity review/)).toBeNull();done();
  await waitFor(()=>expect(screen.getByText('Received for identity review. No chart result was created.')).toBeTruthy());
  expect(screen.getByText('Server receipt')).toBeTruthy();
});
