// @vitest-environment jsdom
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {unsavedWork} from '@/lib/unsavedWork';
const api=vi.hoisted(()=>({post:vi.fn(),user:{id:'synthetic-owner'}}));
vi.mock('@/lib/api/client',()=>({apiPost:api.post}));
vi.mock('@/hooks/useAuth',()=>({useAuth:()=>({user:api.user})}));
vi.mock('./PdfPagePreview',()=>({PdfPagePreview:()=>null}));
import {ClinicPilotPanel} from './ClinicPilotPanel';
import {ReferralPackagePanel} from './ReferralPackagePanel';
beforeEach(()=>api.post.mockReset());afterEach(()=>{cleanup();unsavedWork.abandon();vi.restoreAllMocks();});
it('does not record pilot observations without explicit confirmation or when stopped',async()=>{
  api.post.mockResolvedValueOnce({data:{items:[{id:'pilot',name:'Synthetic pilot',content:{syntheticOnly:true}}]}});
  render(<ClinicPilotPanel/>);fireEvent.click(screen.getByRole('button',{name:'Load pilot protocols'}));await screen.findByRole('option',{name:/Synthetic pilot/});
  api.post.mockResolvedValueOnce({data:{scope:'Synthetic report',rows:[],stopped:true}});
  fireEvent.change(screen.getByLabelText('Selected protocol'),{target:{value:'pilot'}});await screen.findByText(/Pilot stopped/);
  expect(screen.getByRole('button',{name:'Record observation'}).closest('fieldset')?.disabled).toBe(true);
  expect(api.post.mock.calls.every(([path])=>!String(path).endsWith('/record'))).toBe(true);
});
it('preserves an unconfirmed referral draft and invalidates confirmation when wording changes',async()=>{
  api.post.mockResolvedValueOnce({data:{patient:{first_name:'Synthetic',last_name:'Patient',date_of_birth:'1980-01-01'},patientIdentityHash:'a'.repeat(64),work:{version:3,content:{questions:[]},response:{answers:{}}},packages:[]}});
  render(<ReferralPackagePanel patientId="patient" workId="work"/>);fireEvent.click(screen.getByRole('button',{name:'Load referral preparation and packages'}));await screen.findByLabelText('Exact referral letter');
  fireEvent.change(screen.getByLabelText('Exact referral letter'),{target:{value:'Synthetic draft'}});
  const confirm=screen.getByRole('checkbox',{name:/I verified this patient, recipient/});fireEvent.click(confirm);expect((confirm as HTMLInputElement).checked).toBe(true);
  fireEvent.change(screen.getByLabelText('Exact referral letter'),{target:{value:'Revised draft'}});expect((confirm as HTMLInputElement).checked).toBe(false);
  expect((screen.getByRole('button',{name:'Prepare package preview'}) as HTMLButtonElement).disabled).toBe(true);
  expect(unsavedWork.hasDirty()).toBe(true);
});
it('saving a new protocol does not move or clear an unfinished observation',async()=>{
  const protocol={id:'first',name:'First protocol',content:{syntheticOnly:true}};
  api.post.mockResolvedValueOnce({data:{items:[protocol]}});
  render(<ClinicPilotPanel/>);fireEvent.click(screen.getByRole('button',{name:'Load pilot protocols'}));await screen.findByRole('option',{name:/First protocol/});
  api.post.mockResolvedValueOnce({data:{scope:'First report',rows:[],stopped:false}});
  fireEvent.change(screen.getByLabelText('Selected protocol'),{target:{value:'first'}});await screen.findByText('First report');
  fireEvent.change(screen.getByLabelText('Active minutes'),{target:{value:'12'}});
  fireEvent.change(screen.getByLabelText('Protocol name'),{target:{value:'Second protocol'}});
  fireEvent.click(screen.getByRole('checkbox',{name:/I confirmed the stated evidence/}));
  api.post.mockResolvedValueOnce({data:{id:'second'}}).mockResolvedValueOnce({data:{items:[protocol,{id:'second',name:'Second protocol',content:{syntheticOnly:true}}]}});
  fireEvent.click(screen.getByRole('button',{name:'Save pilot protocol'}));await screen.findByRole('option',{name:/Second protocol/});
  expect((screen.getByLabelText('Selected protocol') as HTMLSelectElement).value).toBe('first');
  expect((screen.getByLabelText('Active minutes') as HTMLInputElement).value).toBe('12');
  expect(unsavedWork.hasDirty()).toBe(true);
});
it('does not load an old recipient after a work-scope unmount',async()=>{
  let complete:(v:unknown)=>void=()=>{};api.post.mockReturnValue(new Promise(resolve=>{complete=resolve;}));
  const view=render(<ReferralPackagePanel patientId="patient" workId="work"/>);fireEvent.click(screen.getByRole('button',{name:'Load referral preparation and packages'}));view.unmount();
  render(<ReferralPackagePanel patientId="second" workId="other"/>);complete({data:{patient:{first_name:'Old',last_name:'Patient'},work:{content:{questions:[]}},packages:[]}});
  await waitFor(()=>expect(screen.queryByText('Old Patient')).toBeNull());
});
