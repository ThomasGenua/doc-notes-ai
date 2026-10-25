// @vitest-environment jsdom
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {unsavedWork} from '@/lib/unsavedWork';
import type {EncounterRead} from '@/lib/encounterWork';
const api=vi.hoisted(()=>({post:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiPost:api.post}));
vi.mock('@/hooks/useAuth',()=>({useAuth:()=>({user:{id:'synthetic-doctor'}})}));
import {EncounterDesk} from './EncounterDesk';
import {EncounterCorrection} from './EncounterCorrection';
import {NoteReviewControls,ReviewQueueStart} from './NoteReviewQueue';
const props={patientId:'patient-a',noteId:'note-a',disabled:false,signed:false,onInsert:vi.fn(),onInstructions:vi.fn(),onPacket:vi.fn()};
const snapshot=():EncounterRead=>({source:{hash:'source-hash',note:{id:'note-a',notes:'Corrected wording in saved source.',chief_complaint:'Synthetic',created_at:'2026-10-25',version:1},addenda:[]},workspace:{version:0,payload:{agenda:[],followup:{priorId:null,priorHash:null,since:'',findings:'',next:''},pack:null}},identity:{first_name:'Synthetic',last_name:'Encounter',date_of_birth:'1980-01-01'},patientIdentityHash:'identity-hash'});
beforeEach(()=>{api.post.mockReset();props.onInsert.mockReset();});
afterEach(()=>{cleanup();unsavedWork.abandon();});
async function open(data=snapshot()){
  api.post.mockResolvedValueOnce({data});render(<EncounterDesk {...props}/>);
  fireEvent.click(screen.getByRole('button',{name:'Open encounter preparation'}));await screen.findByText(/Synthetic Encounter/);
}
describe('encounter workflow safeguards',()=>{
  it('does not load chart data automatically and does not misreport an error as completion',async()=>{
    render(<EncounterDesk {...props}/>);expect(api.post).not.toHaveBeenCalled();
    api.post.mockResolvedValueOnce({error:{message:'Source unavailable'}});fireEvent.click(screen.getByRole('button',{name:'Open encounter preparation'}));
    await screen.findByRole('alert');expect(screen.queryByText('Note signed')).toBeNull();
  });
  it('keeps failed agenda saves, reuses their retry identity and clears the navigation guard synchronously',async()=>{
    await open();fireEvent.change(screen.getByLabelText('New agenda concern'),{target:{value:'Synthetic concern'}});fireEvent.click(screen.getByRole('button',{name:'Add concern'}));
    expect(unsavedWork.hasDirty()).toBe(true);
    fireEvent.click(screen.getByRole('checkbox',{name:/I confirmed this patient/}));api.post.mockResolvedValueOnce({error:{message:'Offline'}});
    fireEvent.click(screen.getByRole('button',{name:'Save encounter preparation'}));await screen.findByText('Offline');
    const request=api.post.mock.calls.at(-1)![1];expect(unsavedWork.hasDirty()).toBe(true);
    const leave=vi.fn();void unsavedWork.request(leave);api.post.mockResolvedValueOnce({data:{version:1}});
    await act(async()=>{await unsavedWork.decide('save');});expect(leave).toHaveBeenCalledOnce();expect(unsavedWork.hasDirty()).toBe(false);
    expect(api.post.mock.calls.at(-1)![1].mutationId).toBe(request.mutationId);
  });
  it('requires an explicit task action and protects the staged task during navigation',async()=>{
    const data=snapshot();data.workspace.version=1;data.workspace.payload.agenda=[{id:'concern-a',label:'Synthetic concern',state:'follow-up',outcome:'Clinician next step'}];
    await open(data);fireEvent.click(screen.getByRole('button',{name:'Prepare follow-up task'}));
    fireEvent.change(screen.getByLabelText('Task title'),{target:{value:'Edited task'}});
    const leave=vi.fn();void unsavedWork.request(leave);await act(async()=>{await unsavedWork.decide('save');});
    expect(leave).not.toHaveBeenCalled();expect(api.post).toHaveBeenCalledTimes(1);
    await act(async()=>{await unsavedWork.decide('discard');});expect(leave).toHaveBeenCalledOnce();expect(screen.queryByLabelText('Task title')).toBeNull();
  });
  it('refreshes a changed source without dropping local agenda entries or advancing their saved version',async()=>{
    await open();fireEvent.change(screen.getByLabelText('New agenda concern'),{target:{value:'Keep this concern'}});fireEvent.click(screen.getByRole('button',{name:'Add concern'}));
    fireEvent.click(screen.getByText('Review latest saved source without discarding preparation'));
    const fresh=snapshot();fresh.source.hash='new-source';fresh.source.note.notes='Updated saved note';fresh.workspace.version=2;
    api.post.mockResolvedValueOnce({data:fresh});fireEvent.click(screen.getByRole('button',{name:'Refresh source, keep my preparation'}));await screen.findByText('Updated saved note');
    expect(screen.getByText('Keep this concern')).toBeTruthy();expect(unsavedWork.hasDirty()).toBe(true);expect(screen.getByText(/Another session changed/)).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox',{name:/I confirmed this patient/}));api.post.mockResolvedValueOnce({error:{message:'Preparation version changed'}});fireEvent.click(screen.getByRole('button',{name:'Save encounter preparation'}));await screen.findByText('Preparation version changed');
    expect(api.post.mock.calls.at(-1)![1]).toMatchObject({sourceHash:'new-source',version:0,payload:{agenda:[{label:'Keep this concern'}]}});expect(unsavedWork.hasDirty()).toBe(true);
  });
  it('previews follow-up separately and rechecks freshness before inserting',async()=>{
    const data=snapshot();data.workspace.version=1;data.workspace.payload.followup={priorId:'prior-a',priorHash:'prior-hash',since:'Patient report',findings:'New findings',next:'Next step'};
    await open(data);fireEvent.click(screen.getByText('Follow-up visit mode'));api.post.mockResolvedValueOnce({data:{text:'Today: New findings'}});
    fireEvent.click(screen.getByRole('button',{name:'Preview insertion into unsigned note'}));await screen.findByText('Today: New findings');expect(props.onInsert).not.toHaveBeenCalled();
    api.post.mockResolvedValueOnce({error:{message:'Prior source changed'}});fireEvent.click(screen.getByRole('button',{name:'Append reviewed follow-up text'}));await screen.findByText('Prior source changed');expect(props.onInsert).not.toHaveBeenCalled();
    api.post.mockResolvedValueOnce({data:{text:'Today: New findings'}});fireEvent.click(screen.getByRole('button',{name:'Append reviewed follow-up text'}));await waitFor(()=>expect(props.onInsert).toHaveBeenCalledWith('Today: New findings'));
  });
  it('rejects a stale specialty pack instead of silently adding its questions',async()=>{
    await open();fireEvent.click(screen.getByText('Clinic specialty pack'));api.post.mockResolvedValueOnce({data:{items:[{id:'pack-a',name:'Synthetic pack',version:2,content:{questions:[{key:'q',label:'Pack question'}],instructions:'Review',reviewBy:'2099-01-01'}}]}});
    fireEvent.click(screen.getByRole('button',{name:'Load clinic-approved packs'}));const select=await screen.findByRole('button',{name:'Synthetic pack · v2'});
    api.post.mockResolvedValueOnce({error:{message:'Linked form expired'}});fireEvent.click(select);await screen.findByText('Linked form expired');
    expect(screen.queryByRole('button',{name:'Add questions to agenda'})).toBeNull();expect(unsavedWork.hasDirty()).toBe(false);
  });
  it('shows exact task and delivery states without equating a download with receipt',async()=>{
    await open();fireEvent.click(screen.getByText('Encounter completion board'));
    api.post.mockResolvedValueOnce({data:{signed:true,agenda:[],drafts:[],letters:[{id:'l',kind:'referral_letter',title:'Synthetic letter',sent_at:'2026-10-25',provider_confirmed_at:'2026-10-25',recipient_confirmed_at:null}],instructions:[],packets:[{id:'p',status:'ready',download_count:1}],tasks:[{id:'t',title:'Synthetic task',status:'pending',due_date:'2099-01-01'}],limited:false}});
    fireEvent.click(screen.getByRole('button',{name:'Refresh linked visit work'}));await screen.findByText(/recipient receipt unknown/);
    expect(screen.getByText(/recorded download requests \(not delivery receipts\)/)).toBeTruthy();expect(screen.getByText(/Linked task: Synthetic task · pending/)).toBeTruthy();
  });
  it('requires individual correction approval and never applies previews automatically',async()=>{
    const onApplied=vi.fn();render(<EncounterCorrection patientId="patient-a" noteId="note-a" identityHash="identity" disabled={false} onApplied={onApplied}/>);
    fireEvent.click(screen.getByText('Correct related drafts'));fireEvent.change(screen.getByLabelText('Original wording'),{target:{value:'old phrase'}});fireEvent.change(screen.getByLabelText('Corrected wording already saved in the source'),{target:{value:'Corrected wording'}});fireEvent.change(screen.getByLabelText('Correction reason'),{target:{value:'Clinician correction'}});
    api.post.mockResolvedValueOnce({data:{source:snapshot().source,candidates:[{id:'a',kind:'letter',label:'Letter A',version:1,before:'old phrase',after:'Corrected wording',eligible:true,reason:'',hash:'a-hash'},{id:'b',kind:'instructions',label:'Instructions B',version:1,before:'old phrase',after:'Corrected wording',eligible:true,reason:'',hash:'b-hash'}]}});
    fireEvent.click(screen.getByRole('button',{name:'Preview related draft changes'}));const title=await screen.findByText('Letter A');const article=within(title.closest('article')!);
    expect((article.getByRole('button') as HTMLButtonElement).disabled).toBe(true);expect(onApplied).not.toHaveBeenCalled();
    fireEvent.click(article.getByRole('checkbox'));api.post.mockResolvedValueOnce({data:{id:'a',version:2}});fireEvent.click(article.getByRole('button'));
    await waitFor(()=>expect(onApplied).toHaveBeenCalledOnce());expect(api.post.mock.calls.at(-1)![1].id).toBe('a');expect(screen.getByText('Instructions B')).toBeTruthy();
  });
  it('discards a late response when switching patient or note',async()=>{
    let resolve!:(value:unknown)=>void;api.post.mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));const view=render(<EncounterDesk {...props}/>);
    fireEvent.click(screen.getByRole('button',{name:'Open encounter preparation'}));view.rerender(<EncounterDesk {...props} patientId="patient-b" noteId="note-b"/>);
    await act(async()=>{resolve({data:snapshot()});});expect(screen.queryByText(/Synthetic Encounter/)).toBeNull();
  });
});
describe('single-note review queue',()=>{
  it('does not call a failed queue empty',async()=>{
    api.post.mockResolvedValueOnce({error:{message:'Unavailable'}});render(<ReviewQueueStart onOpen={vi.fn()}/>);fireEvent.click(screen.getByRole('button'));
    await screen.findByText(/not confirmed empty/);expect(screen.queryByText(/No active-chart/)).toBeNull();
  });
  it('does not navigate on failed save and never signs on Alt+N',async()=>{
    const next=vi.fn().mockResolvedValue(undefined),save=vi.fn().mockResolvedValue(false),sign=vi.fn();render(<NoteReviewControls onNext={next} onSave={save} onSignNext={sign} onExit={vi.fn()} signed={false}/>);
    fireEvent.click(screen.getByRole('button',{name:'Save and open next'}));await waitFor(()=>expect(save).toHaveBeenCalledOnce());expect(next).not.toHaveBeenCalled();
    fireEvent.keyDown(window,{altKey:true,key:'n'});await waitFor(()=>expect(next).toHaveBeenCalledOnce());expect(sign).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'Sign this note and open next…'}));expect(sign).toHaveBeenCalledOnce();expect(next).toHaveBeenCalledOnce();
  });
  it('blocks keyboard navigation while an editor has unsaved work',async()=>{
    let dirty=true;const unregister=unsavedWork.register({dirty:()=>dirty,save:async()=>false,discard:async()=>{dirty=false;}}),next=vi.fn().mockResolvedValue(undefined);
    render(<NoteReviewControls onNext={next} onSave={vi.fn()} onSignNext={vi.fn()} onExit={vi.fn()} signed={false}/>);
    fireEvent.keyDown(window,{altKey:true,key:'n'});expect(next).not.toHaveBeenCalled();await act(async()=>{await unsavedWork.decide('discard');});expect(next).toHaveBeenCalledOnce();unregister();
  });
});
