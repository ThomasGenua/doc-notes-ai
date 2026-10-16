// @vitest-environment jsdom
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {unsavedWork} from '@/lib/unsavedWork';
const api=vi.hoisted(()=>({post:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiPost:api.post}));
vi.mock('./MedicationComparisonPanel',()=>({MedicationComparisonPanel:({documentId}:{documentId:string})=><p>Medication source: {documentId}</p>}));
import {DocumentActionsPanel} from './DocumentActionsPanel';
import {ReferralExceptionPanel} from './ReferralExceptionPanel';
import {ClinicFormPacks} from './ClinicFormPacks';
beforeEach(()=>api.post.mockReset());afterEach(()=>{cleanup();vi.restoreAllMocks();});
const proposed={id:'action',kind:'task',title:'Follow-up',text:'Arrange the documented follow-up.',quote:'Arrange the documented follow-up with the clinic.',dueDate:null,decision:'pending'};
const prepared={source:{label:'Reviewed report',content:proposed.quote},sourceHash:'hash',patient:{first_name:'Synthetic',last_name:'Patient',date_of_birth:'2000-01-01'},draft:null,history:[],duplicates:[]};
describe('reviewed clinic workflow screens',()=>{
  it('requires patient matching and per-action review, and invalidates approval when wording changes',async()=>{
    api.post.mockResolvedValueOnce({data:prepared}).mockResolvedValueOnce({data:{actions:[proposed]}});
    render(<DocumentActionsPanel patientId="patient" documentId="document"/>);
    fireEvent.click(await screen.findByRole('button',{name:'Suggest documented actions'}));
    await screen.findByDisplayValue('Follow-up');
    const apply=screen.getByRole('button',{name:'Record reviewed actions'});expect((apply as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Review decision'),{target:{value:'approve'}});
    fireEvent.click(screen.getByRole('checkbox',{name:/I checked the original document identifiers/}));
    fireEvent.click(screen.getByRole('checkbox',{name:/I reviewed every decision/}));expect((apply as HTMLButtonElement).disabled).toBe(false);
    fireEvent.change(screen.getByLabelText('Clinician-reviewed wording'),{target:{value:'Changed wording'}});
    expect((apply as HTMLButtonElement).disabled).toBe(true);expect((screen.getByLabelText('Review decision') as HTMLSelectElement).value).toBe('pending');
    expect(screen.getByText('Medication source: document')).toBeTruthy();
  });
  it('keeps failed draft edits and reuses the exact request on retry',async()=>{
    api.post.mockResolvedValueOnce({data:{...prepared,draft:{id:'review',source_hash:'hash',actions:[proposed],version:3,state:'draft'}}});
    render(<DocumentActionsPanel patientId="patient" documentId="document"/>);
    fireEvent.change(await screen.findByLabelText('Clinician-reviewed wording'),{target:{value:'Keep these clinician edits'}});
    api.post.mockResolvedValueOnce({error:{message:'Temporary failure'}});
    fireEvent.click(screen.getByRole('button',{name:'Save action draft'}));await screen.findByText('Temporary failure');
    const first=api.post.mock.calls.at(-1);expect(screen.getByDisplayValue('Keep these clinician edits')).toBeTruthy();
    api.post.mockResolvedValueOnce({data:{item:{id:'review',source_hash:'hash',actions:[{...proposed,text:'Keep these clinician edits'}],version:4,state:'draft'}}});
    fireEvent.click(screen.getByRole('button',{name:'Save action draft'}));await screen.findByText('Document action draft saved.');expect(api.post.mock.calls.at(-1)).toEqual(first);
  });
  it('blocks a stale saved source but retains its editable draft and offers dismissal',async()=>{
    api.post.mockResolvedValue({data:{...prepared,draft:{id:'review',source_hash:'old',actions:[proposed],version:1,state:'draft'}}});
    render(<DocumentActionsPanel patientId="patient" documentId="document"/>);
    await screen.findByText('This saved draft uses an older source. Dismiss it and review the current document before creating actions.');
    expect((screen.getByRole('button',{name:'Record reviewed actions'}) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('button',{name:'Dismiss saved action draft'})).toBeTruthy();expect(screen.getByDisplayValue(proposed.text)).toBeTruthy();
  });
  it('save-and-leave persists a draft without applying its proposed actions',async()=>{
    api.post.mockResolvedValueOnce({data:{...prepared,draft:{id:'review',source_hash:'hash',actions:[proposed],version:1,state:'draft'}}});
    render(<DocumentActionsPanel patientId="patient" documentId="document"/>);
    fireEvent.change(await screen.findByLabelText('Title'),{target:{value:'Preserved on navigation'}});
    const leave=vi.fn();let requested:Promise<boolean>;
    act(()=>{requested=unsavedWork.request(leave);});expect(leave).not.toHaveBeenCalled();
    api.post.mockResolvedValueOnce({data:{item:{id:'review',source_hash:'hash',actions:[{...proposed,title:'Preserved on navigation'}],version:2,state:'draft'}}});
    await act(async()=>{await unsavedWork.decide('save');});expect(await requested!).toBe(true);expect(leave).toHaveBeenCalledOnce();
    expect(api.post.mock.calls.at(-1)?.[0]).toBe('/clinical/connected/document-actions/save');
  });
  it('requires referral confirmation and preserves text on version conflict',async()=>{
    api.post.mockResolvedValueOnce({data:{referral:{stamp:'stamp',status:'pending'},item:null,events:[],letters:[]}});
    render(<ReferralExceptionPanel patientId="patient" referralId="referral"/>);
    fireEvent.change(await screen.findByLabelText('Next action or resolution'),{target:{value:'Obtain missing report'}});
    fireEvent.change(screen.getByLabelText('Action due date'),{target:{value:'2026-10-20'}});
    const save=screen.getByRole('button',{name:'Save referral exception'});expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox',{name:/I verified this referral issue/}));
    api.post.mockResolvedValueOnce({error:{message:'The referral changed.'}});fireEvent.click(save);await screen.findByText('The referral changed.');
    expect(screen.getByDisplayValue('Obtain missing report')).toBeTruthy();
    expect(api.post.mock.calls.at(-1)?.[1]).toMatchObject({sourceStamp:'stamp',version:0,confirmed:true,nextAction:'Obtain missing report'});
    expect(api.post.mock.calls.filter(([path])=>path.includes('reroute'))).toHaveLength(0);
  });
  it('requires explicit suitability confirmation before importing a versioned clinic worksheet',async()=>{
    const onImport=vi.fn();api.post.mockResolvedValueOnce({data:{items:[{key:'work-function',version:1,title:'Work and functional abilities',description:'Clinic worksheet',fields:[{name:'capacity',label:'Capacity',kind:'judgment',hint:'Clinician only'}]}]}});
    render(<ClinicFormPacks onImport={onImport}/>);fireEvent.click(screen.getByText('Ready-to-use clinic form packs'));
    fireEvent.click(screen.getByRole('button',{name:'Browse clinic form packs'}));
    const button=await screen.findByRole('button',{name:'Import clinic form pack'});expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox'));api.post.mockResolvedValueOnce({data:{template:{id:'template',name:'Clinic worksheet',fields:[]}}});fireEvent.click(button);
    await waitFor(()=>expect(onImport).toHaveBeenCalledWith({id:'template',name:'Clinic worksheet',fields:[]}));
    expect(api.post.mock.calls.at(-1)).toEqual(['/clinical/connected/form-packs/import',{key:'work-function',version:1,confirmed:true}]);
  });
});
