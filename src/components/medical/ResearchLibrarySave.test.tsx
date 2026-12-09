// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
const {post}=vi.hoisted(()=>({post:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiPost:post}));
vi.mock('@/hooks/useUnsavedWork',()=>({useUnsavedWork:vi.fn()}));
import {ResearchLibrarySave} from './ResearchLibrarySave';
const consent='I reviewed this exact snapshot, have permission to save its excerpts, and confirmed it contains no patient-identifying information.';
const defaults={canadian:true,scope:'synthetic',body:'Reviewed snapshot',sourceUrl:'https://pubmed.ncbi.nlm.nih.gov/123/',ready:true,onSaved:vi.fn()};
const button=()=>screen.getByRole('button',{name:'Save unapproved private snapshot'}) as HTMLButtonElement;
function metadata(){
  fireEvent.click(screen.getByText('Save private evidence snapshot',{selector:'summary'}));
  for(const [label,value] of [['Appraisal name','Synthetic appraisal'],['Content owner','Synthetic clinician'],['Province','Ontario'],['Appraisal date','2026-10-29'],['Review by','2026-11-29']])fireEvent.change(screen.getByLabelText(label,{exact:true}),{target:{value}});
}
function confirm(){fireEvent.click(screen.getByRole('checkbox',{name:consent}));}
afterEach(()=>{cleanup();vi.resetAllMocks();});
it('requires exact-snapshot consent and saves a private unapproved reference only once',async()=>{
  post.mockResolvedValue({data:{id:'saved'},error:null});render(<ResearchLibrarySave {...defaults}/>);
  metadata();expect(button().disabled).toBe(true);expect(post).not.toHaveBeenCalled();confirm();fireEvent.click(button());
  await screen.findByText('Saved privately under External evidence. Search the evidence library to reopen it; clinical use is not approved.');
  expect(defaults.onSaved).toHaveBeenCalledOnce();expect(button().disabled).toBe(true);
  expect(post).toHaveBeenCalledOnce();const [path,body]=post.mock.calls[0];
  expect(path).toBe('/clinical/connected/workbench-library/save');
  expect(body).toMatchObject({familyId:body.id,previousVersion:0,kind:'evidence',name:'Synthetic appraisal',practiceId:null,approved:false,confirmed:true,content:{body:defaults.body,sourceUrl:defaults.sourceUrl,approvalReference:'',permissionConfirmed:true,noPatientData:true,steps:[],requiredSources:[]}});
  expect(body).not.toHaveProperty('patientId');
});
it('reuses the exact request identity after an ambiguous failure instead of duplicating a snapshot',async()=>{
  post.mockRejectedValueOnce(new Error('Network disconnected')).mockResolvedValueOnce({data:{id:'saved'},error:null});
  render(<ResearchLibrarySave {...defaults}/>);metadata();confirm();fireEvent.click(button());await screen.findByRole('alert');
  expect(button().disabled).toBe(false);fireEvent.click(button());await waitFor(()=>expect(defaults.onSaved).toHaveBeenCalledOnce());
  expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
});
it('requires fresh consent for changed source, appraisal or metadata and blocks unready work',()=>{
  const view=render(<ResearchLibrarySave {...defaults}/>);metadata();confirm();expect(button().disabled).toBe(false);
  view.rerender(<ResearchLibrarySave {...defaults} body="Changed appraisal"/>);expect(button().disabled).toBe(true);expect((screen.getByRole('checkbox',{name:consent}) as HTMLInputElement).checked).toBe(false);
  confirm();expect(button().disabled).toBe(false);view.rerender(<ResearchLibrarySave {...defaults} body="Changed appraisal" sourceUrl="https://pubmed.ncbi.nlm.nih.gov/456/"/>);expect(button().disabled).toBe(true);
  confirm();fireEvent.change(screen.getByLabelText('Appraisal name'),{target:{value:'Renamed'}});expect(button().disabled).toBe(true);
  confirm();view.rerender(<ResearchLibrarySave {...defaults} body="Changed appraisal" sourceUrl="https://pubmed.ncbi.nlm.nih.gov/456/" ready={false}/>);expect(button().disabled).toBe(true);expect(post).not.toHaveBeenCalled();
});
it('refuses overlong work without truncating the exact preview',()=>{
  render(<ResearchLibrarySave {...defaults} body={'x'.repeat(12001)}/>);metadata();expect(button().disabled).toBe(true);expect(screen.getByRole('alert').textContent).toContain('nothing will be truncated');
  expect(screen.getByText('x'.repeat(12001)).textContent).toHaveLength(12001);expect(post).not.toHaveBeenCalled();
});
it('does not mark newer edits saved when a delayed earlier request succeeds',async()=>{
  let resolve!:(value:unknown)=>void;post.mockImplementation(()=>new Promise(r=>{resolve=r;}));
  const view=render(<ResearchLibrarySave {...defaults}/>);metadata();confirm();fireEvent.click(button());
  view.rerender(<ResearchLibrarySave {...defaults} body="Newer unsaved work"/>);
  await act(async()=>resolve({data:{id:'saved'},error:null}));
  expect(defaults.onSaved).not.toHaveBeenCalled();expect(screen.getByRole('status').textContent).toContain('Current edits remain unsaved');expect(button().disabled).toBe(true);
  expect(post.mock.calls[0][1].content.body).toBe(defaults.body);
});
it('ignores late completion after the editor unmounts',async()=>{
  let resolve!:(value:unknown)=>void;post.mockImplementation(()=>new Promise(r=>{resolve=r;}));
  const view=render(<ResearchLibrarySave {...defaults}/>);metadata();confirm();fireEvent.click(button());view.unmount();
  await act(async()=>resolve({data:{id:'saved'},error:null}));expect(defaults.onSaved).not.toHaveBeenCalled();
});
