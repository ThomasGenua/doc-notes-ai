// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {CoveragePaperwork} from './CoveragePaperwork';
import {SignedVisitBooking} from './SignedVisitBooking';
import {ChartExpectedTest} from './ChartExpectedTest';
import {worksheetProductKey} from '@/lib/coveragePaperwork';
const {post,access}=vi.hoisted(()=>({post:vi.fn(),access:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiPost:post,api:{frontDesk:{clinicianAccess:access}}}));
afterEach(()=>{cleanup();vi.restoreAllMocks();post.mockReset();access.mockReset();});
const btn=(s:string)=>screen.getByRole('button',{name:s}) as HTMLButtonElement;
const fields={product:'Synthetic',indication:'Reason',criterion:'Criterion',reasonCode:'',history:'Independently edited history.',rationale:'Rationale.'};
const listing={din:'01234567',effective:'2026-10-30',status:'not-found' as const};
const chart={patientId:'patient-a',physicianId:'doc-a',label:'Synthetic chart'};
async function resume(changed:boolean){
  vi.spyOn(window,'confirm').mockReturnValue(true);
  post.mockImplementation(async(path:string)=>({error:null,data:path.endsWith('draft-status')?{version:2}:path.endsWith('draft-load')?
    {version:2,changed,current:[],draft:{fields,sources:[],effective:listing.effective,productKey:worksheetProductKey(listing),preview:'Exact edited final wording',previousPreview:'Earlier wording for comparison'}}:{verified:true}}));
  render(<CoveragePaperwork listing={listing} chart={chart}/>);fireEvent.click(btn('Prepare coverage paperwork'));
  fireEvent.change(screen.getByLabelText('Paperwork pathway'),{target:{value:'eap'}});
  fireEvent.click(btn('Check for a saved worksheet'));fireEvent.click(await screen.findByText('Resume saved worksheet'));
  await screen.findByDisplayValue(fields.history);
}
it('resumes the exact edited preview and requires fresh criteria and copy confirmation',async()=>{
  await resume(false);expect((screen.getByLabelText('Editable worksheet — not submitted') as HTMLTextAreaElement).value).toBe('Exact edited final wording');
  expect(screen.getByText('Earlier wording for comparison')).toBeTruthy();
  fireEvent.click(screen.getByLabelText('I reviewed this exact draft and its destination before copying.'));expect(btn('Copy reviewed worksheet').disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('I checked the current Ministry criteria for this pathway and product.'));
  expect(btn('Copy reviewed worksheet').disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('I reviewed this exact draft and its destination before copying.'));expect(btn('Copy reviewed worksheet').disabled).toBe(false);
  expect(post.mock.calls.some(([url])=>url.endsWith('draft-save'))).toBe(false);
});
it('keeps stale preview wording for comparison only and rebuilds using current sources',async()=>{
  await resume(true);expect(screen.queryByLabelText('Editable worksheet — not submitted')).toBeNull();
  expect(screen.getByText('Exact edited final wording')).toBeTruthy();expect(screen.getByRole('alert').textContent).toContain('sources changed');
  fireEvent.click(screen.getByLabelText('I checked the current Ministry criteria for this pathway and product.'));fireEvent.click(btn('Prepare editable draft'));
  const editor=await screen.findByLabelText('Editable worksheet — not submitted') as HTMLTextAreaElement;
  expect(editor.value).toContain(fields.history);expect(editor.value).not.toContain('Exact edited final wording');
});
it('uses the encounter date from the API for the shortcut, without sending a request until confirmed',async()=>{
  access.mockResolvedValue({data:{practices:[{id:'c',name:'Synthetic clinic',allowed:true,staffSeats:1}]}});
  post.mockResolvedValue({data:{items:[],visitDay:'2099-01-01'},error:null});
  render(<SignedVisitBooking patientId="p" noteId="n"/>);fireEvent.click(btn('Front desk follow-up'));
  fireEvent.click(await screen.findByRole('button',{name:'Two weeks from encounter'}));
  expect((screen.getByLabelText('Earliest date') as HTMLInputElement).value).toBe('2099-01-15');expect(post).toHaveBeenCalledTimes(1);
  fireEvent.click(btn('Confirm and send to front desk'));await waitFor(()=>expect(post).toHaveBeenCalledWith(expect.stringMatching(/\/send$/),expect.objectContaining({noteId:'n',patientId:'p',practiceId:'c',throughDay:'2099-01-15',confirmed:true})));
});
it('will not open the expected-result editor if the chart identity does not match',async()=>{
  post.mockResolvedValue({data:{patient:{id:'p-wrong'},items:[]}});render(<ChartExpectedTest patientId="p" noteId="n"/>);
  fireEvent.click(btn('Track a test I ordered'));await screen.findByRole('alert');expect(screen.queryByLabelText('Requested test')).toBeNull();
  expect(post).toHaveBeenCalledWith(expect.stringMatching(/\/context$/),{patientId:'p',noteId:'n'});
});
