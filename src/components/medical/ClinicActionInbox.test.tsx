// @vitest-environment jsdom
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
const api=vi.hoisted(()=>({post:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiPost:api.post}));
vi.mock('@/hooks/useAuth',()=>({useAuth:()=>({user:{id:'doctor'}})}));
vi.mock('./TaskLifecycleControls',()=>({TaskLifecycleControls:({allowedActions}:{allowedActions?:string[]})=> <button>{allowedActions?.includes('cancel')?'Withdraw obsolete task':'Advance task'}</button>}));
vi.mock('./TeamHandoffPanel',()=>({TeamHandoffPanel:({initialHandoffId}:{initialHandoffId:string})=><p>Shared handoff {initialHandoffId}</p>}));
vi.mock('./ResultFollowthroughPanel',()=>({ResultFollowthroughPanel:()=> <p>Review source</p>}));
import {ClinicActionInbox} from './ClinicActionInbox';
beforeEach(()=>api.post.mockReset());afterEach(()=>{cleanup();vi.restoreAllMocks();});
describe('clinic action inbox',()=>{
  it('loads explicitly and gives shared staff instructions no chart navigation',async()=>{
    const openPatient=vi.fn();render(<ClinicActionInbox onOpenPatient={openPatient}/>);expect(api.post).not.toHaveBeenCalled();
    api.post.mockResolvedValueOnce({data:{items:[{id:'shared',kind:'handoff',title:'Explicit shared instructions',state:'assigned',patient_id:null,is_owner:false}],nextCursor:null}});
    fireEvent.click(screen.getByRole('button',{name:'Refresh clinic inbox'}));await screen.findByText('Explicit shared instructions');
    expect(screen.queryByRole('button',{name:'Open patient chart'})).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Open action'}));await screen.findByText('Shared handoff shared');expect(openPatient).not.toHaveBeenCalled();
  });
  it('does not offer task progress or sharing while its source is stale',async()=>{
    render(<ClinicActionInbox/>);
    api.post.mockResolvedValueOnce({data:{items:[{id:'task',kind:'task',title:'Owned task',state:'pending',patient_id:'patient',is_owner:true}],nextCursor:null}});
    fireEvent.click(screen.getByRole('button',{name:'Refresh clinic inbox'}));await screen.findByText('Owned task');
    api.post.mockResolvedValueOnce({data:{task:{id:'task',title:'Source-bound task',description:'Private clinician instructions',source_current:false}}});
    fireEvent.click(screen.getByRole('button',{name:'Open action'}));await screen.findByText('Review and refresh the changed source before progressing this task.');
    expect(screen.queryByRole('button',{name:'Advance task'})).toBeNull();expect(screen.queryByText(/^Shared handoff/)).toBeNull();
    expect(screen.getByRole('button',{name:'Withdraw obsolete task'})).toBeTruthy();
  });
  it('clears only the loaded coverage version after explicit confirmation',async()=>{
    vi.spyOn(window,'confirm').mockReturnValue(true);render(<ClinicActionInbox/>);
    api.post.mockResolvedValueOnce({data:{members:[],coverage:{practice_id:'practice',backup_id:'backup',starts_on:'2026-10-12',ends_on:'2026-10-14',enabled:true,version:4}}});
    fireEvent.click(screen.getByRole('button',{name:'Load coverage settings'}));
    const clear=await screen.findByRole('button',{name:'Clear away dates'});
    api.post.mockResolvedValueOnce({data:{cleared:true}}).mockResolvedValueOnce({data:{members:[],coverage:{enabled:false,version:5}}});
    fireEvent.click(clear);await screen.findByText('Away dates are cleared. No automatic reassignment occurred.');
    expect(api.post).toHaveBeenCalledWith('/clinical/connected/inbox/clear-coverage',{version:4,confirmed:true,mutationId:expect.any(String)});
  });
  it('does not offer linking when the original result is unavailable',async()=>{
    render(<ClinicActionInbox/>);
    api.post.mockResolvedValueOnce({data:{items:[{id:'result',kind:'result',title:'Source unavailable',state:'received',patient_id:'patient',is_owner:true,source_stamp:null}],nextCursor:null}});
    fireEvent.click(screen.getByRole('button',{name:'Refresh clinic inbox'}));await screen.findByText('Source unavailable');
    fireEvent.click(screen.getByRole('button',{name:'Open action'}));
    await screen.findByText('The result source is unavailable or no longer approved. Review the original source before linking or refreshing a task.');
    expect(screen.queryByRole('button',{name:'Save linked task'})).toBeNull();
  });
  it('shows an unlinked referral source and refuses linking against a different version',async()=>{
    render(<ClinicActionInbox/>);
    api.post.mockResolvedValueOnce({data:{items:[{id:'referral',kind:'referral',title:'Synthetic referral',state:'not-sent',patient_id:'patient',is_owner:true,source_stamp:'old',letter_id:null}],nextCursor:null}});
    fireEvent.click(screen.getByRole('button',{name:'Refresh clinic inbox'}));await screen.findByText('Synthetic referral');
    api.post.mockResolvedValueOnce({data:{referral:{id:'referral',reason:'Documented referral reason',notes:'Original notes',report_summary:null,source_stamp:'new'}}});
    fireEvent.click(screen.getByRole('button',{name:'Open action'}));await screen.findByText('Documented referral reason');
    await screen.findByText('Original notes');
    expect(api.post).toHaveBeenCalledWith('/clinical/connected/inbox/read-referral',{id:'referral',patientId:'patient'});
    expect(screen.getByRole('button',{name:'Save linked task'}).closest('fieldset')?.disabled).toBe(true);
  });
});

it('orders by operational priority and prepares a follow-up without committing anything',async()=>{
  render(<ClinicActionInbox daily/>);
  api.post.mockResolvedValueOnce({data:{items:[{id:'r',kind:'result',title:'Synthetic report',state:'received',
    patient_id:'p',source_stamp:'s',followup_gap:true,is_owner:true}],nextCursor:null}});
  fireEvent.click(screen.getByLabelText('Results and referrals without a linked task'));
  fireEvent.click(screen.getByLabelText('Overdue first, then attention requests and reports'));
  fireEvent.click(screen.getByRole('button',{name:'Refresh clinic inbox'}));
  fireEvent.click(await screen.findByRole('button',{name:'Open action'}));
  fireEvent.click(await screen.findByRole('button',{name:'Prepare follow-up draft'}));
  expect((screen.getByLabelText('Task title') as HTMLInputElement).value).toBe('Review result and confirm follow-up');
  expect((screen.getByRole('button',{name:'Save linked task'}) as HTMLButtonElement).disabled).toBe(true);
  expect(api.post).toHaveBeenCalledTimes(1);
  expect(api.post.mock.calls[0][1]).toMatchObject({daily:true,gapsOnly:true,prioritize:true});
});
