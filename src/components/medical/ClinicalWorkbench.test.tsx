// @vitest-environment jsdom
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {unsavedWork} from '@/lib/unsavedWork';
import {emptyWorkbench,type WorkbenchRead} from '@/lib/clinicalWorkbench';
const api=vi.hoisted(()=>({post:vi.fn(),user:{id:'owner'}}));
vi.mock('@/lib/api/client',()=>({apiPost:api.post,fetchAiBoundary:async()=>({data:{workbenchDraftsEnabled:false,acknowledged:false}})}));
vi.mock('@/hooks/useAuth',()=>({useAuth:()=>({user:api.user})}));
import {ClinicalWorkbench} from './ClinicalWorkbench';
import {WorkbenchConsultInbox} from './WorkbenchConsultInbox';
import {WorkbenchLibrary} from './WorkbenchLibrary';
const context={patient:{first_name:'Synthetic',last_name:'Patient',date_of_birth:'1980-01-01'},patientIdentityHash:'a'.repeat(64),items:[],nextCursor:null};
const loaded=():WorkbenchRead=>({item:{id:'workbench',title:'Synthetic workspace',version:3,payload:{...emptyWorkbench(),documents:[{id:'draft',kind:'note',title:'Draft',body:'Synthetic text',rowIds:[]}]},prepared:{draft:{text:'Previous text',hash:'b'.repeat(64)}},approvals:{}},sources:[],stale:[],unavailable:false,library:[],candidates:{draft:{text:'Proposed text content',hash:'c'.repeat(64)}},recipeSteps:[]});
beforeEach(()=>{api.post.mockReset();api.user={id:'owner'};api.post.mockImplementation(async(path:string)=>({data:path.endsWith('care-cases/context')?context:path.endsWith('practice-work/context')?{members:[]}:path.endsWith('workbench/list')?{items:[{id:'workbench',title:'Synthetic workspace',version:3}],nextCursor:null}:path.endsWith('workbench/read')?loaded():{items:[],nextCursor:null,practices:[]}}));});
afterEach(()=>{cleanup();unsavedWork.abandon();vi.restoreAllMocks();});
const disabled=(name:string)=>(screen.getByRole('button',{name}) as HTMLButtonElement).disabled;
async function newWorkbench(){fireEvent.click(screen.getByRole('button',{name:'New workbench'}));await screen.findByLabelText('Workspace title');}
async function openWorkbench(){fireEvent.click(screen.getByRole('button',{name:'Load workbenches'}));fireEvent.click(await screen.findByRole('button',{name:'Synthetic workspace · v3'}));await screen.findByDisplayValue('Synthetic workspace');}
it('opens the exact workbench selected by the daily inbox without another list selection',async()=>{
  render(<ClinicalWorkbench patientId="patient" initialId="workbench"/>);await screen.findByDisplayValue('Synthetic workspace');expect(api.post.mock.calls.some(([path,body])=>path.endsWith('workbench/read')&&body.id==='workbench')).toBe(true);
});
it('requires explicit identity/content confirmation and resets it on edits',async()=>{
  render(<ClinicalWorkbench patientId="patient"/>);await newWorkbench();expect(disabled('Save workbench')).toBe(true);
  const check=screen.getByRole('checkbox',{name:'I verified patient identity, exact source passages and the proposed preparation content.'});fireEvent.click(check);expect(disabled('Save workbench')).toBe(false);
  fireEvent.change(screen.getByLabelText('Workspace title'),{target:{value:'Manual review'}});expect(disabled('Save workbench')).toBe(true);expect(unsavedWork.hasDirty()).toBe(true);
});
it('retains failed saves and their retry identity without applying drafts',async()=>{
  render(<ClinicalWorkbench patientId="patient"/>);await newWorkbench();fireEvent.change(screen.getByLabelText('Workspace title'),{target:{value:'Keep this draft'}});fireEvent.click(screen.getByRole('checkbox',{name:/I verified patient identity/}));
  api.post.mockResolvedValue({data:null,error:{message:'Synthetic failure'}});fireEvent.click(screen.getByRole('button',{name:'Save workbench'}));await screen.findByText('Synthetic failure');
  fireEvent.click(screen.getByRole('button',{name:'Save workbench'}));await waitFor(()=>expect(api.post.mock.calls.filter(([p])=>p.endsWith('workbench/save'))).toHaveLength(2));
  const saves=api.post.mock.calls.filter(([p])=>p.endsWith('workbench/save'));expect(saves[0][1].mutationId).toBe(saves[1][1].mutationId);expect((screen.getByLabelText('Workspace title') as HTMLInputElement).value).toBe('Keep this draft');
});
it('shows old and proposed draft text and blocks draft review until explicitly applied',async()=>{
  render(<ClinicalWorkbench patientId="patient"/>);await openWorkbench();fireEvent.click(screen.getByText('Linked drafts',{selector:'summary'}));
  expect(screen.getByText('Previous text')).toBeTruthy();expect(screen.getByText('Proposed text content')).toBeTruthy();expect(disabled('Mark draft reviewed')).toBe(true);expect(disabled('Apply proposed draft')).toBe(false);expect(disabled('Download unsigned draft')).toBe(true);
  fireEvent.change(screen.getByLabelText('Clinician-authored draft text'),{target:{value:'Unsaved edit'}});expect(disabled('Apply proposed draft')).toBe(true);expect(screen.queryByText('Proposed text content')).toBeNull();
});
it('discarding changes restores saved content even when another editor opens without unmounting the workbench',async()=>{
  render(<ClinicalWorkbench patientId="patient"/>);await openWorkbench();fireEvent.change(screen.getByLabelText('Workspace title'),{target:{value:'Discard this unsaved title'}});
  fireEvent.click(screen.getByRole('button',{name:'New library version'}));await act(async()=>unsavedWork.decide('discard'));
  expect((screen.getByLabelText('Workspace title') as HTMLInputElement).value).toBe('Synthetic workspace');expect(unsavedWork.hasDirty()).toBe(false);
});
it('reuses a failed share retry ID and resets confirmation when its selection changes',async()=>{
  const original=api.post.getMockImplementation()!,data=loaded();data.item!.payload.rows=[{id:'row',sourceId:'source',quote:'Synthetic passage',date:null,problem:'Synthetic concern',treatment:'',response:'',recommendation:'',question:'',conflict:false}];data.item!.payload.questions=['Synthetic question'];
  api.post.mockImplementation((path:string,body:unknown)=>path.endsWith('workbench/read')?Promise.resolve({data}):path.endsWith('practice-work/context')?Promise.resolve({data:{members:[{practice_id:'practice',user_id:'peer',display_name:'Synthetic colleague',member_role:'provider'}]}}):original(path,body));
  render(<ClinicalWorkbench patientId="patient"/>);await openWorkbench();fireEvent.click(screen.getByText('Consultation packet',{selector:'summary'}));fireEvent.change(screen.getByLabelText('Practice colleague'),{target:{value:'practice:peer'}});fireEvent.click(screen.getByRole('checkbox',{name:'Share review row 1'}));fireEvent.click(screen.getByRole('checkbox',{name:'I verified the recipient, authority to share and exact selected packet.'}));
  api.post.mockResolvedValue({data:null,error:{message:'Uncertain share result'}});fireEvent.click(screen.getByRole('button',{name:'Share selected packet'}));await screen.findByText('Uncertain share result');fireEvent.click(screen.getByRole('button',{name:'Share selected packet'}));
  await waitFor(()=>expect(api.post.mock.calls.filter(([p])=>p.endsWith('workbench-consults/create'))).toHaveLength(2));const calls=api.post.mock.calls.filter(([p])=>p.endsWith('workbench-consults/create'));expect(calls[0][1].id).toBe(calls[1][1].id);
  fireEvent.click(screen.getByRole('checkbox',{name:'Share review row 1'}));expect(disabled('Share selected packet')).toBe(true);
});
it('clears old patient state and ignores late source context after patient changes',async()=>{
  let resolve!:(value:unknown)=>void;api.post.mockImplementation(()=>new Promise(r=>{resolve=r;}));const view=render(<ClinicalWorkbench patientId="first"/>);fireEvent.click(screen.getByRole('button',{name:'New workbench'}));
  view.rerender(<ClinicalWorkbench patientId="second"/>);await act(async()=>resolve({data:context}));expect(screen.queryByLabelText('Workspace title')).toBeNull();expect(screen.queryByText('Synthetic Patient')).toBeNull();
});
it('withholds unavailable workbench content and actions',async()=>{
  const original=api.post.getMockImplementation()!;api.post.mockImplementation((path:string,body:unknown)=>path.endsWith('workbench/read')?Promise.resolve({data:{...loaded(),item:null,unavailable:true,candidates:{}}}):original(path,body));
  render(<ClinicalWorkbench patientId="patient"/>);fireEvent.click(screen.getByRole('button',{name:'Load workbenches'}));fireEvent.click(await screen.findByRole('button',{name:'Synthetic workspace · v3'}));
  await screen.findByText('A source is unavailable. Copied content and history are withheld.');expect(screen.queryByText('Previous text')).toBeNull();expect(screen.queryByRole('button',{name:'Save workbench'})).toBeNull();
});
it('library starts unapproved and requires permissions and visibility confirmation',async()=>{
  render(<WorkbenchLibrary/>);fireEvent.click(screen.getByRole('button',{name:'New library version'}));await screen.findByLabelText('Name');
  expect((screen.getByRole('checkbox',{name:'Clinic approval recorded for this exact version'}) as HTMLInputElement).checked).toBe(false);expect(disabled('Save library version')).toBe(true);
  fireEvent.click(screen.getByRole('checkbox',{name:/I checked content permissions/}));fireEvent.change(screen.getByLabelText('Name'),{target:{value:'A clinic-owned guide'}});expect(disabled('Save library version')).toBe(true);
});
it('consultation inbox clears copied content on access failure and never exposes chart navigation',async()=>{
  const data={id:'consult',isOwner:false,expiresAt:'2099-01-01',revoked:false,packet:{patient:context.patient,title:'Selected only',rows:[],questions:['Synthetic question']},comments:[],before:null};
  api.post.mockImplementation(async(path:string)=>({data:path.endsWith('/list')?{items:[{id:'consult',expires_at:'2099-01-01',is_owner:false,revoked:false}],nextCursor:null}:data}));
  render(<WorkbenchConsultInbox/>);fireEvent.click(screen.getByRole('button',{name:'Load consultation packets'}));fireEvent.click(await screen.findByRole('button',{name:'Open selected packet'}));await screen.findByText('Selected only');
  expect(screen.queryByRole('button',{name:'Open chart'})).toBeNull();api.post.mockResolvedValue({data:null,error:{message:'Access revoked'}});fireEvent.click(screen.getByRole('button',{name:'Open selected packet'}));await screen.findByText('Access revoked');expect(screen.queryByText('Selected only')).toBeNull();
});
it('comment confirmation resets on typing and failed retry preserves its identity',async()=>{
  const data={id:'consult',isOwner:false,expiresAt:'2099-01-01',revoked:false,packet:{patient:context.patient,title:'Selected only',rows:[],questions:[]},comments:[],before:null};
  api.post.mockImplementation(async(path:string)=>({data:path.endsWith('/list')?{items:[{id:'consult',expires_at:'2099-01-01',is_owner:false,revoked:false}],nextCursor:null}:data}));
  render(<WorkbenchConsultInbox/>);fireEvent.click(screen.getByRole('button',{name:'Load consultation packets'}));fireEvent.click(await screen.findByRole('button',{name:'Open selected packet'}));const comment=await screen.findByLabelText('Colleague comment');
  fireEvent.change(comment,{target:{value:'Unapproved colleague input'}});fireEvent.click(screen.getByRole('checkbox',{name:/I reviewed this packet/}));api.post.mockResolvedValue({data:null,error:{message:'Retry safely'}});
  fireEvent.click(screen.getByRole('button',{name:'Add colleague comment'}));await screen.findByText('Retry safely');fireEvent.click(screen.getByRole('button',{name:'Add colleague comment'}));await waitFor(()=>expect(api.post.mock.calls.filter(([p])=>p.endsWith('/comment'))).toHaveLength(2));
  const calls=api.post.mock.calls.filter(([p])=>p.endsWith('/comment'));expect(calls[0][1].commentId).toBe(calls[1][1].commentId);
  fireEvent.change(comment,{target:{value:'Changed'}});expect(disabled('Add colleague comment')).toBe(true);
});
