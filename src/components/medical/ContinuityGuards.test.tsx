// @vitest-environment jsdom
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {unsavedWork} from '@/lib/unsavedWork';
const mocks=vi.hoisted(()=>({post:vi.fn(),from:vi.fn(),toast:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiPost:mocks.post}));
vi.mock('@/hooks/useAuth',()=>({useAuth:()=>({user:{id:'owner',email:'owner@example.test'}})}));
vi.mock('@/hooks/use-toast',()=>({useToast:()=>({toast:mocks.toast})}));
vi.mock('@/integrations/supabase/client',()=>({supabase:{from:mocks.from}}));
import {InstructionEditor} from './InstructionEditor';
import {ScribeTemplateEditor} from './ScribeTemplateEditor';
import {PracticeInvitations} from './PracticeInvitations';
const row={id:'instruction',title:'Synthetic handout',source_text:'Original',translated_text:'Traduction',language:'fr',status:'translated',released_to_patient:false,error:null,updated_at:'2026-10-01',content_hash:'reviewed-hash'};
beforeEach(()=>{mocks.post.mockReset();mocks.from.mockReset();mocks.toast.mockReset();window.history.replaceState(null,'','/app');});
afterEach(()=>{unsavedWork.abandon();cleanup();});
it('does not bypass translation attestation, preserves a failed edit and requires explicit discard',async()=>{
  const onCancel=vi.fn(),onSaved=vi.fn();render(<InstructionEditor row={row} onCancel={onCancel} onSaved={onSaved}/>);
  fireEvent.change(screen.getByLabelText('Revised original'),{target:{value:'Edited original'}});
  fireEvent.change(screen.getByLabelText('Reason for change'),{target:{value:'Clinician correction'}});
  const leave=vi.fn();void unsavedWork.request(leave);
  await act(async()=>{await unsavedWork.decide('save');});
  expect(mocks.post).not.toHaveBeenCalled();expect(leave).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox'));
  mocks.post.mockResolvedValueOnce({error:{status:409,message:'Changed elsewhere'}});
  await act(async()=>{await unsavedWork.decide('save');});
  expect(mocks.post).toHaveBeenCalledWith('/instructions/edit',expect.objectContaining({contentHash:'reviewed-hash',translationAligned:true}));
  expect((screen.getByLabelText('Revised original') as HTMLTextAreaElement).value).toBe('Edited original');
  expect(leave).not.toHaveBeenCalled();expect(onSaved).not.toHaveBeenCalled();
  await act(async()=>{await unsavedWork.decide('discard');});
  expect(onCancel).toHaveBeenCalledOnce();expect(leave).toHaveBeenCalledOnce();
});
it('does not publish a late handout save after a security exit',async()=>{
  let finish!:(value:unknown)=>void;mocks.post.mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
  const onSaved=vi.fn(),leave=vi.fn();render(<InstructionEditor row={row} onCancel={vi.fn()} onSaved={onSaved}/>);
  fireEvent.change(screen.getByLabelText('Revised original'),{target:{value:'Edited original'}});
  fireEvent.change(screen.getByLabelText('Reason for change'),{target:{value:'Correction'}});fireEvent.click(screen.getByRole('checkbox'));
  void unsavedWork.request(leave);let saving!:Promise<void>;act(()=>{saving=unsavedWork.decide('save');});
  unsavedWork.abandon();await act(async()=>{finish({data:{id:row.id},error:null});await saving;});
  expect(onSaved).not.toHaveBeenCalled();expect(leave).not.toHaveBeenCalled();
});
it('saves an existing note template only against the version that was opened',async()=>{
  const updatedAt='2026-10-01T10:00:00Z',filters:unknown[][]=[];
  const chain={select:()=>chain,eq:(...args:unknown[])=>{filters.push(args);return chain;},is:()=>chain,update:vi.fn(()=>chain),
    maybeSingle:vi.fn(async()=>({data:null,error:null})),then:(resolve:(value:unknown)=>void)=>resolve({data:[{id:'template',name:'Follow-up',is_default:false,sections:[{heading:'Plan'}],updated_at:updatedAt}],error:null})};
  mocks.from.mockReturnValue(chain);
  render(<ScribeTemplateEditor physicianId="owner" onChanged={vi.fn()}/>);
  fireEvent.click(screen.getByRole('button',{name:'Manage templates'}));fireEvent.click(await screen.findByRole('button',{name:'Edit'}));
  fireEvent.change(screen.getByLabelText('Name'),{target:{value:'Changed template'}});
  const leave=vi.fn();void unsavedWork.request(leave);await act(async()=>{await unsavedWork.decide('save');});
  expect(filters).toContainEqual(['updated_at',updatedAt]);expect(chain.update).toHaveBeenCalledOnce();
  expect(leave).not.toHaveBeenCalled();expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Changed template');
  await act(async()=>{await unsavedWork.decide('discard');});expect(leave).toHaveBeenCalledOnce();
});
it('opens invitation review after a same-document hash change without accepting it',async()=>{
  const id='00000000-0000-4000-8000-000000000123';
  mocks.post.mockResolvedValue({data:{practices:[],limited:false,items:[{id,practice_id:'practice',practice_name:'Synthetic clinic',sender_email:'sender@example.test',recipient_email:'recipient@example.test',role:'staff',state:'pending',expires_at:'2099-01-01',expired:false,is_recipient:true}]}});
  render(<PracticeInvitations/>);expect(mocks.post).not.toHaveBeenCalled();
  act(()=>{window.history.replaceState(null,'',`/app#practice-invitation=${id}`);window.dispatchEvent(new HashChangeEvent('hashchange'));});
  await screen.findByText('sender@example.test → recipient@example.test');
  expect(screen.getByText('Clinic invitations').closest('details')?.open).toBe(true);
  await waitFor(()=>expect(mocks.post).toHaveBeenCalledTimes(1));
  expect(mocks.post).toHaveBeenCalledWith('/clinical/connected/invitations/options',{});
});
it('says so when the invitation link is not this account’s to answer',async()=>{
  const id='00000000-0000-4000-8000-000000000124';
  mocks.post.mockResolvedValue({data:{practices:[],limited:false,items:[]}});
  render(<PracticeInvitations/>);
  act(()=>{window.history.replaceState(null,'',`/app#practice-invitation=${id}`);window.dispatchEvent(new HashChangeEvent('hashchange'));});
  expect((await screen.findByRole('alert')).textContent).toContain('cannot be used by owner@example.test');
  expect(screen.queryByRole('button',{name:'Accept invitation'})).toBeNull();
});
