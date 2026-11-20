// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {RegimenChangeDialog} from './RegimenChangeDialog';
const {post}=vi.hoisted(()=>({post:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiPost:post}));
afterEach(()=>{cleanup();post.mockReset();});
const source={patientId:'p',prescriptionId:'r',name:'Test item',dose:'one unit',frequency:'daily',event:null};
it('requires a fresh review and confirms a chart entry only after the server acknowledges it',async()=>{
  post.mockResolvedValueOnce({data:source}).mockResolvedValueOnce({data:{saved:true}});
  render(<RegimenChangeDialog patientId="p" prescriptionId="r" patientName="Test chart" onClose={()=>{}}/>);
  const dose=await screen.findByLabelText('New charted dose');
  expect(screen.getByText('No earlier change is recorded; prior dose unknown.')).toBeTruthy();
  const save=screen.getByText('Save chart entry') as HTMLButtonElement, confirm=screen.getByRole('checkbox');
  expect(save.disabled).toBe(true);fireEvent.change(dose,{target:{value:'two units'}});expect(save.disabled).toBe(true);
  fireEvent.click(confirm);fireEvent.change(screen.getByLabelText('New charted frequency'),{target:{value:'nightly'}});
  expect(save.disabled).toBe(true);fireEvent.click(confirm);fireEvent.click(save);
  expect(post.mock.calls[1]).toEqual(['/clinical/regimen/record',{patientId:'p',prescriptionId:'r',expectedEvent:null,
    expectedName:'Test item',expectedDose:'one unit',expectedFrequency:'daily',dose:'two units',frequency:'nightly',confirmed:true}]);
  await screen.findByText('Chart entry saved. The issued prescription is unchanged.');
});
it('never enables an editor for a mismatched chart response',async()=>{
  post.mockResolvedValue({data:{...source,patientId:'other'}});
  render(<RegimenChangeDialog patientId="p" prescriptionId="r" patientName="Test chart" onClose={()=>{}}/>);
  await screen.findByRole('alert');expect(screen.queryByText('Save chart entry')).toBeNull();
});
