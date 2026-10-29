// @vitest-environment jsdom
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
const mocks=vi.hoisted(()=>({get:vi.fn(),rpc:vi.fn(),post:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiGet:mocks.get,api:{rpc:mocks.rpc},apiPost:mocks.post}));
vi.mock('./ChartLetterHistory',()=>({ChartLetterHistory:({patientId,onOpenLetter}:{patientId:string;onOpenLetter?:(kind:'work_note')=>void})=><button onClick={()=>onOpenLetter?.('work_note')}>History {patientId}</button>}));
import {FinishVisitPanel} from './FinishVisitPanel';
const source={noteId:'n',patientId:'p',noteVersion:1,checkedAt:'2026-10-28T12:00:00Z',today:'2026-10-28',liveEmr:false,handoff:null,signed:false,instructions:[{reviewed:false}],agenda:[],drafts:[],letters:[],packets:[],tasks:[{id:'t',status:'pending',source_changed:true}],limited:false};
const props=()=>({noteId:'n',patientId:'p',refreshKey:'1',hasUnsavedEdits:false,signed:false,onReviewNote:vi.fn(),onSign:vi.fn(),onInstructions:vi.fn(),onReferral:vi.fn(),onWorkNote:vi.fn(),onOpenLetter:vi.fn(),onFollowUp:vi.fn(),onTasks:vi.fn(),onPacket:vi.fn(),onHandoff:vi.fn()});
beforeEach(()=>{
  mocks.get.mockReset().mockResolvedValue({data:source,error:null});
  mocks.rpc.mockReset().mockResolvedValue({data:[{source_changed:true}],error:null});
  mocks.post.mockReset().mockResolvedValue({data:source,error:null});
});
afterEach(cleanup);
async function open(){fireEvent.click(screen.getByRole('button',{name:'Finish this visit'}));await screen.findByLabelText('Saved visit status');}
it('resumes the first unfinished review in one click using fresh status without executing it',async()=>{
  const p=props();mocks.post.mockResolvedValue({data:{...source,signed:true},error:null});render(<FinishVisitPanel {...p} signed/>);
  fireEvent.click(screen.getByRole('button',{name:'Resume next unfinished review'}));await screen.findByRole('button',{name:'Review patient instructions'});
  expect(mocks.post).toHaveBeenCalledTimes(1);expect(p.onInstructions).not.toHaveBeenCalled();expect(p.onSign).not.toHaveBeenCalled();expect(p.onHandoff).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'3. Referral review'}));expect(mocks.post).toHaveBeenCalledTimes(1);
});
it('reads only the current saved visit; navigating never signs or completes it',async()=>{
  const p=props();render(<FinishVisitPanel {...p}/>);expect(mocks.post).not.toHaveBeenCalled();await open();
  expect(mocks.post).toHaveBeenCalledWith('/clinical/connected/encounter-work/board',{noteId:'n',patientId:'p'});expect(mocks.rpc).not.toHaveBeenCalled();
  expect(screen.getByText('Note still needs signing')).toBeTruthy();
  for(let i=0;i<4;i++)fireEvent.click(screen.getByRole('button',{name:'Next step'}));
  expect(screen.getByRole('button',{name:'Open EMR handoff'}).hasAttribute('disabled')).toBe(true);
  for(const k of ['onSign','onInstructions','onReferral','onFollowUp','onHandoff'] as const)expect(p[k]).not.toHaveBeenCalled();
});
it('opens existing review controls only on explicit clicks and preserves work-note navigation',async()=>{
  const p=props();render(<FinishVisitPanel {...p}/>);await open();fireEvent.click(screen.getByRole('button',{name:'Open signing review'}));expect(p.onSign).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button',{name:'3. Referral review'}));
  expect(screen.queryByText('No letter has been started from this note.')).toBeNull();
  expect(mocks.post.mock.calls.every(([path])=>path==='/clinical/connected/encounter-work/board')).toBe(true);
  fireEvent.click(await screen.findByRole('button',{name:'History p'}));expect(p.onOpenLetter).toHaveBeenCalledWith('work_note');expect(p.onReferral).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Prepare work or school note'}));expect(p.onWorkNote).toHaveBeenCalledOnce();
});
it('fails closed on missing/wrong-patient status and clears previous counts on refresh',async()=>{
  render(<FinishVisitPanel {...props()}/>);await open();mocks.post.mockResolvedValue({data:{...source,patientId:'other'},error:null});
  fireEvent.click(screen.getByRole('button',{name:'Refresh visit status'}));await screen.findByRole('alert');expect(screen.queryByLabelText('Saved visit status')).toBeNull();
});
it('disables downstream controls while unsaved and does not carry old responses to another patient',async()=>{
  const p=props();const view=render(<FinishVisitPanel {...p} hasUnsavedEdits/>);await open();fireEvent.click(screen.getByRole('button',{name:'2. Patient instructions'}));
  expect(screen.getByRole('button',{name:'Review patient instructions'}).closest('fieldset')?.disabled).toBe(true);
  await waitFor(()=>expect(screen.getByRole('button',{name:'Refresh visit status'}).hasAttribute('disabled')).toBe(false));
  let resolve!:(value:unknown)=>void;mocks.post.mockImplementation(()=>new Promise(r=>{resolve=r;}));fireEvent.click(screen.getByRole('button',{name:'Refresh visit status'}));
  await waitFor(()=>expect(resolve).toBeTruthy());view.rerender(<FinishVisitPanel {...p} noteId="new" patientId="other"/>);
  await act(async()=>resolve({data:source,error:null}));expect(screen.queryByLabelText('Saved visit status')).toBeNull();
  expect(screen.getByRole('button',{name:'Finish this visit'}).getAttribute('aria-expanded')).toBe('false');
});
