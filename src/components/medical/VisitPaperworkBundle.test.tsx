// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {VisitPaperworkBundle} from './VisitPaperworkBundle';
const {post}=vi.hoisted(()=>({post:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiPost:post}));
afterEach(()=>{cleanup();post.mockReset();});
const props={patientId:'p',noteId:'n',onOpen:vi.fn(),onPrepared:vi.fn()};
const data={...props,sourceHash:'h',visitType:'follow-up',patientName:'Test Person',defaultsVersion:1,selected:['patient_take_home'],
  items:[{kind:'patient_take_home',title:'Patient instructions',content:'Synthetic saved plan'},{kind:'gp_letter',title:'Letter to the referring clinician',existing:true,stale:true}]};
it('requires preview and explicit review; a kept draft is not overwritten',async()=>{
  post.mockResolvedValueOnce({data}).mockResolvedValueOnce({data:{noteId:'n',patientId:'p',created:['patient_take_home'],kept:['gp_letter']}});
  render(<VisitPaperworkBundle {...props}/>);expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Preview paperwork bundle'));await screen.findByText('Synthetic saved plan');
  const prepare=screen.getByText('Prepare unsigned drafts') as HTMLButtonElement;expect(prepare.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('Letter to the referring clinician'));fireEvent.click(screen.getByLabelText(/I checked the patient/));fireEvent.click(prepare);
  await screen.findByText('Prepared: 1. Existing drafts kept: 1.');
  expect(post.mock.calls[1][1]).toMatchObject({kinds:['patient_take_home','gp_letter'],remember:false,confirmed:true,sourceHash:'h'});
});
it('refuses a mismatched preview and offers retry after a stale prepare',async()=>{
  post.mockResolvedValueOnce({data:{...data,noteId:'different'}}).mockResolvedValueOnce({data}).mockResolvedValueOnce({error:{message:'Source changed'}});
  render(<VisitPaperworkBundle {...props}/>);fireEvent.click(screen.getByText('Preview paperwork bundle'));
  await screen.findByRole('alert');expect(screen.queryByText('Synthetic saved plan')).toBeNull();fireEvent.click(screen.getByText('Preview paperwork bundle'));
  await screen.findByText('Synthetic saved plan');fireEvent.click(screen.getByLabelText(/I checked/));fireEvent.click(screen.getByText('Prepare unsigned drafts'));
  await waitFor(()=>expect(screen.getByRole('alert').textContent).toBe('Source changed'));expect(screen.queryByText('Prepare unsigned drafts')).toBeNull();
});
