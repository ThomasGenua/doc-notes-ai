// @vitest-environment jsdom
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {unsavedWork} from '@/lib/unsavedWork';
const api=vi.hoisted(()=>({post:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiPost:api.post}));
vi.mock('@/hooks/useAuth',()=>({useAuth:()=>({user:{id:'doctor'}})}));
import {ReportCatalog} from './ReportCatalog';
import {ResultNextActions} from './ResultNextActions';
import {CorrectionEditor} from './CorrectionResolutionPanel';
import {PatientConversationInbox} from './PatientConversationInbox';
import {ResultFollowthroughPanel} from './ResultFollowthroughPanel';
beforeEach(()=>api.post.mockReset());afterEach(()=>{unsavedWork.abandon();cleanup();vi.restoreAllMocks();});
describe('clinic workflow continuity controls',()=>{
  it('pages reports with the original filters and clears the selected source on filter changes',async()=>{
    const change=vi.fn(),cursor={day:'2025-01-01',kind:'lab',id:'old'};
    api.post.mockResolvedValueOnce({data:{items:[{id:'one',kind:'lab',label:'Synthetic report',day:'2025-01-01'}],nextCursor:cursor}});
    render(<ReportCatalog patientId="patient" onChange={change}/>);
    await screen.findByRole('option',{name:'Synthetic report · 2025-01-01'});
    fireEvent.change(screen.getByLabelText('Matching report'),{target:{value:'lab:one'}});expect(change).toHaveBeenLastCalledWith(expect.objectContaining({id:'one'}));
    api.post.mockResolvedValueOnce({data:{items:[],nextCursor:null}});fireEvent.click(screen.getByRole('button',{name:'Next page'}));await screen.findByText('No reports on this page.');
    expect(api.post).toHaveBeenLastCalledWith('/clinical/connected/results/sources',expect.objectContaining({patientId:'patient',cursor}));
    fireEvent.change(screen.getByLabelText('Search reports'),{target:{value:'older'}});expect(change).toHaveBeenLastCalledWith(null);expect(screen.queryByText('No reports on this page.')).toBeNull();
    api.post.mockResolvedValueOnce({error:{message:'Catalog unavailable'}});fireEvent.click(screen.getByRole('button',{name:'Search reports'}));await screen.findByText('Catalog unavailable');expect(screen.queryByText('No reports on this page.')).toBeNull();
  });
  it('retains failed response wording, guards navigation and reuses a safe retry without sending',async()=>{
    const detail={source:{hash:'hash'},sourceCurrent:true,sourceStamp:null,linkedTaskId:null,responseDraft:null};
    api.post.mockResolvedValueOnce({data:detail});render(<ResultNextActions id="result" patientId="patient"/>);
    fireEvent.change(await screen.findByLabelText('Patient response draft'),{target:{value:'Synthetic reply not sent.'}});
    api.post.mockResolvedValue({error:{message:'Save unavailable'}});fireEvent.click(screen.getByRole('button',{name:'Save response draft'}));await screen.findByText('Save unavailable');
    const first=api.post.mock.calls.at(-1)![1];expect(first.body).toBe('Synthetic reply not sent.');expect(unsavedWork.hasDirty()).toBe(true);
    const leave=vi.fn();void unsavedWork.request(leave);await act(async()=>{await unsavedWork.decide('save');});expect(leave).not.toHaveBeenCalled();
    expect(api.post.mock.calls.at(-1)![1].mutationId).toBe(first.mutationId);expect((screen.getByLabelText('Patient response draft') as HTMLTextAreaElement).value).toBe(first.body);
    api.post.mockResolvedValueOnce({data:{version:1}}).mockResolvedValueOnce({data:{...detail,responseDraft:{body:first.body,source_hash:'hash',version:1}}});
    await act(async()=>{await unsavedWork.decide('save');});await waitFor(()=>expect(leave).toHaveBeenCalledOnce());
    expect(api.post.mock.calls.every(([path])=>!String(path).includes('/send')&&!String(path).includes('/advance'))).toBe(true);
  });
  it('blocks stale-source draft saving and keeps clinical task confirmation separate',async()=>{
    api.post.mockResolvedValueOnce({data:{source:{hash:'new'},sourceCurrent:false,sourceStamp:null,linkedTaskId:null,responseDraft:{body:'Earlier draft',source_hash:'old',version:1}}});
    render(<ResultNextActions id="result" patientId="patient"/>);fireEvent.change(await screen.findByLabelText('Patient response draft'),{target:{value:'Changed'}});
    expect((screen.getByRole('button',{name:'Save response draft'}) as HTMLButtonElement).disabled).toBe(true);expect(screen.queryByRole('button',{name:'Save linked task'})).toBeNull();
  });
  it('requires explicit reconciliation confirmation and never attests through navigation save',async()=>{
    const detail={patient:{first_name:'Synthetic',last_name:'Patient',date_of_birth:'1980-01-01'},patientIdentityHash:'hash',correction:{reason:'Synthetic correction',created_at:'2026-01-01',impact:{}},keys:['external_copies'],work:{state:'open',due_on:null,notes:'',checks:{},version:0},history:[],older:null};
    api.post.mockResolvedValueOnce({data:detail});render(<CorrectionEditor id="correction" patientId="patient" onChanged={()=>{}}/>);
    fireEvent.change(await screen.findByLabelText('Overall reconciliation outcome'),{target:{value:'Synthetic outcome'}});
    expect((screen.getByRole('button',{name:'Save reconciliation'}) as HTMLButtonElement).disabled).toBe(true);
    const leave=vi.fn();void unsavedWork.request(leave);await act(async()=>{await unsavedWork.decide('save');});expect(api.post).toHaveBeenCalledTimes(1);expect(leave).not.toHaveBeenCalled();
    await act(async()=>{await unsavedWork.decide('stay');});fireEvent.click(screen.getByRole('checkbox'));
    api.post.mockResolvedValueOnce({error:{message:'Concurrent reconciliation'}});fireEvent.click(screen.getByRole('button',{name:'Save reconciliation'}));await screen.findByText('Concurrent reconciliation');
    expect((screen.getByLabelText('Overall reconciliation outcome') as HTMLTextAreaElement).value).toBe('Synthetic outcome');
  });
  it('sends conversation search and follow-up filters without resolving any thread',async()=>{
    render(<PatientConversationInbox/>);fireEvent.change(screen.getByLabelText('Search conversations'),{target:{value:'Synthetic question'}});fireEvent.click(screen.getByLabelText('Follow-up due'));
    api.post.mockResolvedValueOnce({data:{items:[],nextCursor:null}});fireEvent.click(screen.getByRole('button',{name:'Refresh conversations'}));await screen.findByText('No conversations on this page.');
    expect(api.post).toHaveBeenCalledOnce();expect(api.post).toHaveBeenCalledWith('/clinical/connected/conversations/list',{state:'needs_action',query:'Synthetic question',dueOnly:true,waitingOnly:false});
  });
  it('opens the existing workflow from a directly selected lab instead of creating a duplicate',async()=>{
    const item={id:'tracked-result',patient_id:'patient',title:'Glucose',state:'received',plan:'',communication:'',due_date:null,version:1};
    api.post.mockResolvedValueOnce({data:{title:'Glucose',hash:'hash',content:'Current lab source',existingId:'tracked-result'}})
      .mockResolvedValueOnce({data:{item,source:{title:'Glucose',hash:'hash',content:'Current lab source'},sourceCurrent:true,events:[]}})
      .mockResolvedValueOnce({data:{source:{hash:'hash'},sourceCurrent:true,sourceStamp:null,linkedTaskId:null,responseDraft:null}});
    render(<ResultFollowthroughPanel patientId="patient" initialSource={{id:'lab-source',kind:'lab',label:'Glucose'}}/>);
    await screen.findByText('Glucose · Received — review needed');
    expect(api.post).toHaveBeenNthCalledWith(1,'/clinical/connected/results/source',{patientId:'patient',kind:'lab',sourceId:'lab-source'});
    expect(api.post).toHaveBeenNthCalledWith(2,'/clinical/connected/results/read',{patientId:'patient',id:'tracked-result'});
    expect(screen.queryByRole('button',{name:'Add result to worklist'})).toBeNull();
  });
  it('requires explicit confirmation before adding a directly selected result',async()=>{
    api.post.mockResolvedValueOnce({data:{title:'Glucose',hash:'hash',content:'Current lab source',existingId:null}})
      .mockResolvedValueOnce({data:{item:{id:'tracked-result',patient_id:'patient',title:'Glucose',state:'received',plan:'',communication:'',due_date:null,version:1}}});
    render(<ResultFollowthroughPanel patientId="patient" initialSource={{id:'lab-source',kind:'lab',label:'Glucose'}}/>);
    await screen.findByText('Current lab source');
    const add=screen.getByRole('button',{name:'Add result to worklist'}) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('This source belongs to this patient and I want to track its follow-up.'));
    fireEvent.click(add);
    await waitFor(()=>expect(api.post).toHaveBeenNthCalledWith(2,'/clinical/connected/results/start',expect.objectContaining({
      patientId:'patient',kind:'lab',sourceId:'lab-source',sourceHash:'hash',confirmed:true,
    })));
  });
});
