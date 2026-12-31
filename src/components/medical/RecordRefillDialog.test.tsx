// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {RecordRefillDialog} from './RecordRefillDialog';
const {post}=vi.hoisted(()=>({post:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiPost:post}));
afterEach(()=>{cleanup();post.mockReset();});
const source={patientId:'p',prescriptionId:'r',name:'Test drug',dosage:'1 unit',frequency:'daily',event:null,remaining:3,lastRefillDate:null};
it('confirms a recorded refill only with the reviewed count and the server acknowledgement',async()=>{
  const onRecorded=vi.fn();
  post.mockResolvedValueOnce({data:source}).mockResolvedValueOnce({data:{saved:true}});
  render(<RecordRefillDialog patientId="p" prescriptionId="r" patientName="Test chart" onClose={()=>{}} onRecorded={onRecorded}/>);
  await screen.findByText('Refills remaining: 3');
  expect(screen.getByText('No refill has been recorded yet.')).toBeTruthy();
  const save=screen.getByText('Save refill record') as HTMLButtonElement, confirm=screen.getByRole('checkbox');
  expect(save.disabled).toBe(true);fireEvent.click(confirm);expect(save.disabled).toBe(false);fireEvent.click(save);
  expect(post.mock.calls[1]).toEqual(['/clinical/prescriptions/refill',{patientId:'p',prescriptionId:'r',expectedEvent:null,expectedRemaining:3,confirmed:true}]);
  await screen.findByText('Refill recorded. The issued prescription is unchanged.');
  expect(onRecorded).toHaveBeenCalledTimes(1);
});
it('never enables save for a mismatched chart response',async()=>{
  post.mockResolvedValue({data:{...source,patientId:'other'}});
  render(<RecordRefillDialog patientId="p" prescriptionId="r" patientName="Test chart" onClose={()=>{}}/>);
  await screen.findByRole('alert');expect(screen.queryByText('Save refill record')).toBeNull();
});
it('shows the last recorded refill and hides save when no refills remain',async()=>{
  post.mockResolvedValue({data:{...source,remaining:0,event:'e1',lastRefillDate:'2026-12-30T15:00:00.000Z'}});
  render(<RecordRefillDialog patientId="p" prescriptionId="r" patientName="Test chart" onClose={()=>{}}/>);
  await screen.findByText('Refills remaining: 0');
  expect(screen.getByText(/^Last recorded refill: /)).toBeTruthy();
  expect(screen.getByText('No refills remain. Write a renewal instead of recording a refill.')).toBeTruthy();
  expect(screen.queryByText('Save refill record')).toBeNull();
  expect(screen.queryByRole('checkbox')).toBeNull();
});
it('stays in error when the server refuses a stale record',async()=>{
  post.mockResolvedValueOnce({data:source}).mockResolvedValueOnce({error:'The record changed or is unavailable.'});
  render(<RecordRefillDialog patientId="p" prescriptionId="r" patientName="Test chart" onClose={()=>{}}/>);
  await screen.findByText('Refills remaining: 3');
  fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(screen.getByText('Save refill record'));
  await screen.findByRole('alert');
  expect(screen.queryByText('Refill recorded. The issued prescription is unchanged.')).toBeNull();
});
