// @vitest-environment jsdom
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {unsavedWork} from '@/lib/unsavedWork';
const api=vi.hoisted(()=>({post:vi.fn(),user:{id:'owner'}}));
vi.mock('@/lib/api/client',()=>({apiPost:api.post}));
vi.mock('@/hooks/useAuth',()=>({useAuth:()=>({user:api.user})}));
vi.mock('./PdfPagePreview',()=>({PdfPagePreview:()=>null}));
import {PracticeWorkPanel} from './PracticeWorkPanel';
import {PracticeConfigPanel} from './PracticeConfigPanel';
const row={id:'work',kind:'checkin',title:'Synthetic check-in',patient_label:'Synthetic Patient',due_on:'2099-01-01',version:2,state:'submitted',audience:'patient',isOwner:false,content:{instructions:'Synthetic clinician instructions.',questions:[{key:'q1',label:'Synthetic question?'}],templateId:null,pharmacy:null},response:{answers:{q1:'Synthetic answer.'},reportedBy:'caregiver-reported',at:'2026-01-01T12:00:00Z'},disposition:null};
const disabled=(element:HTMLElement)=>(element as HTMLButtonElement).disabled;
beforeEach(()=>{api.post.mockReset();});
afterEach(()=>{cleanup();unsavedWork.abandon();vi.restoreAllMocks();});
describe('practice follow-through',()=>{
  it('preserves failed response, clears review on edits, reuses retry identity and hides clinician actions',async()=>{
    api.post.mockResolvedValueOnce({data:{items:[row],nextCursor:null}});
    render(<PracticeWorkPanel/>);fireEvent.click(screen.getByRole('button',{name:'Load shared work'}));
    await screen.findByDisplayValue('Synthetic answer.');
    expect(screen.queryByRole('button',{name:'Confirm clinician review'})).toBeNull();
    const submit=screen.getByRole('button',{name:'Submit for clinician review'});expect(disabled(submit)).toBe(true);
    fireEvent.click(screen.getByRole('checkbox',{name:'I reviewed these exact answers and this action.'}));
    fireEvent.change(screen.getByLabelText('Synthetic question?'),{target:{value:'Changed synthetic answer'}});expect(disabled(submit)).toBe(true);
    fireEvent.click(screen.getByRole('checkbox',{name:'I reviewed these exact answers and this action.'}));
    api.post.mockResolvedValue({error:{message:'Synthetic uncertain save'}});
    fireEvent.click(submit);await screen.findByText('Synthetic uncertain save');const first=api.post.mock.calls.at(-1);
    fireEvent.click(submit);await waitFor(()=>expect(api.post).toHaveBeenCalledTimes(3));expect(api.post.mock.calls.at(-1)).toEqual(first);
    expect(first?.[1]).toMatchObject({id:'work',version:2,answers:{q1:'Changed synthetic answer'}});
    expect(screen.getByDisplayValue('Changed synthetic answer')).toBeTruthy();
  });
  it('requires explicit reviewer outcome and exact confirmation',async()=>{
    api.post.mockResolvedValueOnce({data:{items:[{...row,isOwner:true}],nextCursor:null}});
    render(<PracticeWorkPanel patientId="patient"/>);fireEvent.click(screen.getByRole('button',{name:'Load shared work'}));
    const review=await screen.findByRole('button',{name:'Confirm clinician review'});expect(disabled(review)).toBe(true);
    fireEvent.change(screen.getByLabelText('Review outcome or contact note'),{target:{value:'Reviewed synthetic report.'}});
    fireEvent.click(screen.getByRole('checkbox',{name:'I reviewed these exact answers and this action.'}));expect(disabled(review)).toBe(false);
    fireEvent.change(screen.getByLabelText('Review outcome or contact note'),{target:{value:'Revised outcome.'}});expect(disabled(review)).toBe(true);
  });
  it('does not restore another patient’s shared responses after a context switch',async()=>{
    let complete:(v:unknown)=>void=()=>{};api.post.mockReturnValue(new Promise(resolve=>{complete=resolve;}));
    const view=render(<PracticeWorkPanel patientId="patient-a"/>);fireEvent.click(screen.getByRole('button',{name:'Load shared work'}));
    view.rerender(<PracticeWorkPanel patientId="patient-b"/>);complete({data:{items:[row],nextCursor:null}});
    await waitFor(()=>expect(screen.queryByDisplayValue('Synthetic answer.')).toBeNull());
  });
  it('requires fresh preview before a PDF qualification can be saved',()=>{
    render(<PracticeConfigPanel templates={[]}/>);
    fireEvent.click(screen.getByRole('button',{name:'Qualify a mapped PDF'}));
    expect(disabled(screen.getByRole('button',{name:'Save configuration'}))).toBe(true);
    expect((screen.getByRole('checkbox',{name:/I checked every rendered page/}) as HTMLInputElement).disabled).toBe(true);
  });
});
