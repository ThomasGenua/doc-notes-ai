// @vitest-environment jsdom
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {unsavedWork} from '@/lib/unsavedWork';
const api=vi.hoisted(()=>({post:vi.fn(),upload:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiPost:api.post}));
vi.mock('@/hooks/useAuth',()=>({useAuth:()=>({user:{id:'owner'}})}));
vi.mock('@/integrations/supabase/client',()=>({supabase:{storage:{from:()=>({upload:api.upload})}}}));
vi.mock('./PdfPagePreview',()=>({PdfPagePreview:({page,onReady}:{page:number;onReady:(ready:boolean)=>void})=><button onClick={()=>onReady(true)}>Rendered page {page}</button>}));
import {DocumentMessageRelease} from './DocumentMessageRelease';
import {DocumentIntakeWorkspace} from './DocumentIntakeWorkspace';
const prepared={patient:{first_name:'Synthetic',last_name:'Alpha',date_of_birth:'1980-01-02'},patientIdentityHash:'identity-at-review',portalAccountIds:['account'],portalAccounts:[{id:'account',email:'patient@test.local'}],portalAccessHash:'access',draft:{title:'Follow-up',text:'Contact the clinic.'},composer:null,sourceHash:'source',sourceCurrent:true,release:null};
const message=()=>render(<DocumentMessageRelease patientId="patient" reviewId="review" actionId="action"/>);
const disabled=(element:HTMLElement)=>(element as HTMLButtonElement).disabled;
beforeEach(()=>{api.post.mockReset();api.upload.mockReset();});
afterEach(()=>{cleanup();unsavedWork.abandon();vi.restoreAllMocks();});
describe('reviewed patient portal release',()=>{
  it('requires both confirmations and revokes wording approval after an edit',async()=>{
    api.post.mockResolvedValue({data:prepared});message();
    const send=await screen.findByRole('button',{name:'Send reviewed message'});expect(disabled(send)).toBe(true);
    fireEvent.click(screen.getByRole('checkbox',{name:/I confirmed the patient/}));
    fireEvent.click(screen.getByRole('checkbox',{name:/I reviewed the final wording/}));expect(disabled(send)).toBe(false);
    fireEvent.change(screen.getByLabelText('Message wording'),{target:{value:'Reviewed change'}});expect(disabled(send)).toBe(true);
    expect(api.post).toHaveBeenCalledTimes(1);
  });
  it('retains failed send content and reuses the exact mutation on retry',async()=>{
    api.post.mockResolvedValueOnce({data:prepared});message();await screen.findByLabelText('Message wording');
    fireEvent.click(screen.getByRole('checkbox',{name:/I confirmed the patient/}));fireEvent.click(screen.getByRole('checkbox',{name:/I reviewed the final wording/}));
    api.post.mockResolvedValueOnce({error:{message:'Connection interrupted'}});fireEvent.click(screen.getByRole('button',{name:'Send reviewed message'}));await screen.findByText('Connection interrupted');
    const first=api.post.mock.calls.at(-1);api.post.mockResolvedValueOnce({data:{release:{message_id:'message',subject:'Follow-up',content:'Contact the clinic.',sent_at:'2026-10-17T10:00:00Z',read_at:null,replied_at:null}}});
    fireEvent.click(screen.getByRole('button',{name:'Send reviewed message'}));await screen.findByText('No read receipt recorded');expect(api.post.mock.calls.at(-1)).toEqual(first);
    expect(first?.[1]).toMatchObject({patientIdentityHash:'identity-at-review'});
    expect(screen.getByText('No linked reply recorded')).toBeTruthy();expect(screen.queryByRole('button',{name:'Send reviewed message'})).toBeNull();
  });
  it('revokes both confirmations when refreshed patient identifiers change',async()=>{
    api.post.mockResolvedValueOnce({data:prepared});message();await screen.findByLabelText('Message wording');
    fireEvent.click(screen.getByRole('checkbox',{name:/I confirmed the patient/}));fireEvent.click(screen.getByRole('checkbox',{name:/I reviewed the final wording/}));
    api.post.mockResolvedValueOnce({data:{...prepared,patient:{...prepared.patient,last_name:'Corrected'},patientIdentityHash:'corrected-identity'}});
    fireEvent.click(screen.getByRole('button',{name:'Refresh message status'}));await screen.findByText(/Synthetic Corrected/);
    expect((screen.getByRole('checkbox',{name:/I confirmed the patient/}) as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole('checkbox',{name:/I reviewed the final wording/}) as HTMLInputElement).checked).toBe(false);
    expect(disabled(screen.getByRole('button',{name:'Send reviewed message'}))).toBe(true);
  });
  it.each([{sourceCurrent:false},{portalAccountIds:[],portalAccounts:[]}])('blocks sending but permits saving when prerequisites are missing: %j',async patch=>{
    api.post.mockResolvedValue({data:{...prepared,...patch}});message();await screen.findByLabelText('Message wording');
    fireEvent.change(screen.getByLabelText('Message wording'),{target:{value:'Keep this draft'}});fireEvent.click(screen.getByRole('checkbox',{name:/I confirmed the patient/}));fireEvent.click(screen.getByRole('checkbox',{name:/I reviewed the final wording/}));
    expect(disabled(screen.getByRole('button',{name:'Send reviewed message'}))).toBe(true);expect(disabled(screen.getByRole('button',{name:'Save message draft'}))).toBe(false);
  });
  it('save-and-leave saves without releasing a message',async()=>{
    api.post.mockResolvedValueOnce({data:prepared});message();fireEvent.change(await screen.findByLabelText('Message wording'),{target:{value:'Saved on navigation'}});
    const leave=vi.fn();let request:Promise<boolean>;act(()=>{request=unsavedWork.request(leave);});expect(leave).not.toHaveBeenCalled();
    api.post.mockResolvedValueOnce({data:{version:1}});await act(async()=>{await unsavedWork.decide('save');});expect(await request!).toBe(true);
    expect(api.post.mock.calls.at(-1)?.[0]).toBe('/clinical/connected/document-messages/save');expect(leave).toHaveBeenCalledOnce();
  });
});
const detail={item:{id:'intake',file_name:'Mixed.pdf',page_count:2,version:1,state:'held',pages:[],draft:{}},filings:[],duplicates:[],duplicatesLimited:false};
const filing={id:'filing',intake_id:'identical-upload',document_id:'document',page_numbers:[1],first_name:'Synthetic',last_name:'Alpha',file_name:'Filed referral.pdf'};
async function editor(options:{draft?:{pages:number[];patientId:string;title:string};filings?:Array<typeof filing>}={}){
  const current={...detail,item:{...detail.item,draft:options.draft??{}},filings:options.filings??[]};
  api.post.mockImplementation(async(path:string)=>({data:path.endsWith('/list')?{items:[current.item],nextCursor:null}:path.endsWith('/read')?current:path.endsWith('/preview')?{pdfBase64:'synthetic'}:path.endsWith('/candidates')?{items:[{id:'patient',first_name:'Synthetic',last_name:'Alpha',date_of_birth:'1980-01-02',identityHash:'candidate-identity'}],limited:false,suggestedCategory:'referral'}:{version:2}}));
  render(<DocumentIntakeWorkspace/>);fireEvent.click(screen.getByText('Incoming document sorting'));fireEvent.click(screen.getByRole('button',{name:'Refresh sorting queue'}));fireEvent.click(await screen.findByRole('button',{name:'Sort document'}));return within(await screen.findByRole('region',{name:'Document sorting workspace'}));
}
describe('incoming document holding workspace',()=>{
  it('shows duplicate filing provenance and removes already-filed pages from a saved plan',async()=>{
    const view=await editor({draft:{pages:[1,2],patientId:'patient',title:'Unfiled pages'},filings:[filing]});
    expect(view.getByText('Already-filed pages were removed from this selection. Verify the remaining pages again.')).toBeTruthy();
    fireEvent.click(view.getByText('Page filing history'));
    expect(view.getByText(/Filed from an identical upload/)).toBeTruthy();
    expect((view.getByRole('checkbox',{name:'Page 1 · Filed'}) as HTMLInputElement).disabled).toBe(true);
    expect((view.getByRole('checkbox',{name:'Page 1 · Filed'}) as HTMLInputElement).checked).toBe(false);
    expect((view.getByRole('checkbox',{name:'Page 2'}) as HTMLInputElement).checked).toBe(true);
    expect(view.queryByText('A patient choice was saved. Search and verify that patient again before filing.')).toBeNull();
    fireEvent.click(view.getByRole('button',{name:'Save sorting draft'}));await view.findByText('Sorting draft saved. Nothing was filed.');
    expect(api.post.mock.calls.at(-1)?.[1]).toMatchObject({draft:{pages:[2],patientId:null,title:'Unfiled pages'}});
  });
  it('binds filing to the selected candidate and clears selection and approvals on candidate refresh',async()=>{
    const view=await editor();fireEvent.click(view.getByRole('checkbox',{name:'Page 1'}));fireEvent.click(view.getByRole('button',{name:'Find patient candidates'}));
    fireEvent.click(await view.findByRole('radio'));fireEvent.change(view.getByLabelText('Chart document title'),{target:{value:'Reviewed referral'}});
    for(const name of [/I verified the original/,/I inspected every selected/,/Create a static image/])fireEvent.click(view.getByRole('checkbox',{name}));
    fireEvent.click(view.getByRole('button',{name:'Open original page preview'}));fireEvent.click(await view.findByRole('button',{name:'Rendered page 1'}));
    api.post.mockResolvedValueOnce({error:{message:'Patient identifiers changed'}});
    fireEvent.click(view.getByRole('button',{name:'File reviewed pages'}));await view.findByText('Patient identifiers changed');
    expect(api.post.mock.calls.at(-1)?.[1]).toMatchObject({patientId:'patient',patientIdentityHash:'candidate-identity',pages:[1]});
    fireEvent.click(view.getByRole('button',{name:'Find patient candidates'}));
    await waitFor(()=>expect((view.getByRole('radio') as HTMLInputElement).checked).toBe(false));
    for(const name of [/I verified the original/,/I inspected every selected/,/Create a static image/])expect((view.getByRole('checkbox',{name}) as HTMLInputElement).checked).toBe(false);
    expect(disabled(view.getByRole('button',{name:'File reviewed pages'}))).toBe(true);
  });
  it('does not auto-select patient candidates; requires each selected page preview and resets identity when pages change',async()=>{
    const view=await editor();fireEvent.click(view.getByRole('checkbox',{name:'Page 1'}));fireEvent.click(view.getByRole('button',{name:'Find patient candidates'}));
    const candidate=await view.findByRole('radio');expect((candidate as HTMLInputElement).checked).toBe(false);fireEvent.click(candidate);
    fireEvent.change(view.getByLabelText('Chart document title'),{target:{value:'Reviewed referral'}});
    for(const name of [/I verified the original/,/I inspected every selected/,/Create a static image/])fireEvent.click(view.getByRole('checkbox',{name}));
    const file=view.getByRole('button',{name:'File reviewed pages'});expect(disabled(file)).toBe(true);
    fireEvent.click(view.getByRole('button',{name:'Open original page preview'}));fireEvent.click(await view.findByRole('button',{name:'Rendered page 1'}));expect(disabled(file)).toBe(false);
    fireEvent.click(view.getByRole('checkbox',{name:'Page 2'}));expect(disabled(file)).toBe(true);expect(view.queryByRole('radio')).toBeNull();
    expect(api.post.mock.calls.some(([path])=>path.endsWith('/file'))).toBe(false);
  });
  it('save-and-leave persists an incomplete sorting plan without filing or approving text',async()=>{
    const view=await editor();fireEvent.click(view.getByRole('checkbox',{name:'Page 1'}));fireEvent.change(view.getByLabelText('Chart document title'),{target:{value:'Uncertain identity'}});
    const leave=vi.fn();let request:Promise<boolean>;act(()=>{request=unsavedWork.request(leave);});await act(async()=>{await unsavedWork.decide('save');});expect(await request!).toBe(true);
    expect(api.post.mock.calls.at(-1)?.[0]).toBe('/clinical/connected/document-intake/save');expect(api.post.mock.calls.at(-1)?.[1]).toMatchObject({draft:{pages:[1],patientId:null,title:'Uncertain identity'}});
  });
  it('retries registration without re-uploading an original after an uncertain response',async()=>{
    api.upload.mockResolvedValue({data:{path:'owner/key.pdf'}});api.post.mockResolvedValueOnce({error:{message:'Registration interrupted'}});
    render(<DocumentIntakeWorkspace/>);fireEvent.click(screen.getByText('Incoming document sorting'));
    fireEvent.change(screen.getByLabelText('Incoming PDFs'),{target:{files:[new File(['%PDF-'],'Mixed.pdf',{type:'application/pdf'})]}});
    fireEvent.click(screen.getByRole('button',{name:/Upload or retry pending files/}));await screen.findByText('Registration interrupted');const first=api.post.mock.calls[0];
    api.post.mockResolvedValueOnce({data:{item:detail.item}}).mockResolvedValueOnce({data:{items:[detail.item],nextCursor:null}});
    fireEvent.click(screen.getByRole('button',{name:/Upload or retry pending files/}));await screen.findByText('Uploaded to the identity holding queue. Nothing was filed into a chart.');
    expect(api.upload).toHaveBeenCalledOnce();expect(api.post.mock.calls[1]).toEqual(first);await waitFor(()=>expect(unsavedWork.hasDirty()).toBe(false));
  });
});
