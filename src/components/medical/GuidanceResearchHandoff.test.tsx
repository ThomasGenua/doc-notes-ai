// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within,waitFor} from '@testing-library/react';
import {ConsultationReferenceTools} from './ConsultationReferenceTools';
import {AskCanadianGuidance} from './AskCanadianGuidance';
import {guidanceTopics} from '@/lib/canadianGuidanceCatalog';
const {post}=vi.hoisted(()=>({post:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiPost:post}));
vi.mock('@/hooks/useGuidanceRegister',()=>({useGuidanceRegister:()=>null}));
afterEach(()=>{cleanup();post.mockReset();vi.restoreAllMocks();});
const searches=()=>post.mock.calls.filter(([path])=>path.endsWith('/research/search'));
const general='What evidence compares follow-up intervals in adults?';
async function handoff(question:string){
  fireEvent.change(screen.getByLabelText('Your general question'),{target:{value:question}});
  fireEvent.click(screen.getByRole('button',{name:'Look up question'}));
  fireEvent.click(await screen.findByRole('button',{name:'Continue in PubMed research'}));
  const form=within(screen.getByRole('region',{name:'PubMed research draft'}));
  await form.findByRole('button',{name:'Retrieve PubMed sources'});return form;
}
it('copies only the question, requires approval for each edit and never carries the draft into another visit',async()=>{
  post.mockImplementation(async(path:string)=>({data:path.endsWith('/practices')?[]:path.endsWith('/research/search')?{sources:[],total:'0',queryTranslation:'',retrievedAt:new Date().toISOString()}:{synthesisEnabled:false,followupsEnabled:false},error:null}));
  const tools=(id:string)=><ConsultationReferenceTools region="CA" province="ON" key={id} note="PRIVATE SYNTHETIC NOTE" onInsert={null} chart={{patientId:'private-chart-id',physicianId:'private-clinician-id',label:'Private Chart'}}/>;
  const view=render(tools('first'));
  fireEvent.click(screen.getByText('Consultation tools: coverage, evidence and calculators'));
  fireEvent.click(await screen.findByText('Ask this visit: Ontario guidance'));
  const form=await handoff(general),field=form.getByLabelText('Question to send to PubMed') as HTMLInputElement;
  const retrieve=form.getByRole('button',{name:'Retrieve PubMed sources'}) as HTMLButtonElement;
  expect(field.value).toBe(general);expect(retrieve.disabled).toBe(true);expect(searches()).toEqual([]);
  const confirm=form.getByRole('checkbox',{name:/I reviewed this exact query/}) as HTMLInputElement;
  fireEvent.click(confirm);expect(searches()).toEqual([]);
  const edited='Comparison of follow-up intervals in primary care';
  fireEvent.change(field,{target:{value:edited}});expect(confirm.checked).toBe(false);expect(retrieve.disabled).toBe(true);
  fireEvent.click(confirm);fireEvent.click(retrieve);
  await waitFor(()=>expect(searches()).toEqual([['/clinical/connected/research/search',{query:edited,confirmed:true}]]));
  expect(JSON.stringify(post.mock.calls)).not.toMatch(/PRIVATE SYNTHETIC NOTE|private-chart-id|private-clinician-id|Private Chart/);
  expect(form.getByText(/not approved Ontario guidance/i)).toBeTruthy();
  view.rerender(tools('second'));expect(screen.queryByRole('region',{name:'PubMed research draft'})).toBeNull();
});
it('offers research when sign-off is withheld, and does not replace a previously edited draft without consent',async()=>{
  render(<AskCanadianGuidance standalone/>);fireEvent.click(screen.getByText('Ask Canadian Guidance'));
  let form=await handoff(guidanceTopics[0].question);
  expect(screen.getByText(/No current clinical sign-off/)).toBeTruthy();
  fireEvent.change(form.getByLabelText('Question to send to PubMed'),{target:{value:'My unsent research draft'}});
  const replace=vi.spyOn(window,'confirm').mockReturnValue(false);
  form=await handoff(general);expect((form.getByLabelText('Question to send to PubMed') as HTMLInputElement).value).toBe('My unsent research draft');
  replace.mockReturnValue(true);fireEvent.click(screen.getByRole('button',{name:'Continue in PubMed research'}));
  expect((screen.getByLabelText('Question to send to PubMed') as HTMLInputElement).value).toBe(general);expect(searches()).toEqual([]);
});
