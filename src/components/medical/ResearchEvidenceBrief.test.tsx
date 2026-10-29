// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
const {post}=vi.hoisted(()=>({post:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiPost:post}));
vi.mock('@/hooks/useUnsavedWork',()=>({useUnsavedWork:vi.fn()}));
import {ResearchEvidenceBrief} from './ResearchEvidenceBrief';
const result={sources:[{pmid:'123',title:'Synthetic source',journal:'Test journal',date:'2025',authors:[],publicationTypes:[],abstract:'Synthetic result without a clinical recommendation.',notices:[],url:'https://pubmed.ncbi.nlm.nih.gov/123/',hash:'a'.repeat(64)}],total:'1',queryTranslation:'Adults AND exercise',retrievedAt:'2026-10-29T12:00:00Z'};
afterEach(()=>{cleanup();vi.resetAllMocks();});
it('requires query approval, never requests synthesis by default, and invalidates changed-query use',async()=>{
  post.mockImplementation(async(path:string)=>({data:path.endsWith('/search')?result:{synthesisEnabled:false,gatewayHost:'disabled'},error:null}));
  const view=render(<ResearchEvidenceBrief scope="synthetic" query="Adults AND exercise" approved={false}/>);
  expect((screen.getByRole('button',{name:'Retrieve PubMed sources'}) as HTMLButtonElement).disabled).toBe(true);
  view.rerender(<ResearchEvidenceBrief scope="synthetic" query="Adults AND exercise" approved/>);
  fireEvent.click(screen.getByRole('button',{name:'Retrieve PubMed sources'}));await screen.findByRole('link',{name:'Synthetic source'});
  await waitFor(()=>expect(post).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('button',{name:'Draft source-linked appraisal'})).toBeNull();
  fireEvent.click(screen.getByLabelText('Include this source'));
  fireEvent.change(screen.getByLabelText('Canadian and local applicability, conflicts and missing evidence'),{target:{value:'Needs local review.'}});
  fireEvent.change(screen.getByLabelText('Clinician assessment'),{target:{value:'Insufficient for a clinical conclusion.'}});
  expect((screen.getByRole('button',{name:'Copy reviewed evidence brief'}) as HTMLButtonElement).disabled).toBe(false);
  view.rerender(<ResearchEvidenceBrief scope="synthetic" query="Adults AND sleep" approved={false}/>);
  expect(screen.getByRole('alert').textContent).toContain('query changed');
  expect((screen.getByRole('button',{name:'Copy reviewed evidence brief'}) as HTMLButtonElement).disabled).toBe(true);
  expect(post.mock.calls.every(([path])=>!path.endsWith('/synthesize'))).toBe(true);
});
it('ignores a delayed retrieval after the query changes',async()=>{
  let resolve!:(value:unknown)=>void;post.mockImplementation(()=>new Promise(r=>{resolve=r;}));
  const view=render(<ResearchEvidenceBrief scope="synthetic" query="Adults AND exercise" approved/>);
  fireEvent.click(screen.getByRole('button',{name:'Retrieve PubMed sources'}));
  view.rerender(<ResearchEvidenceBrief scope="synthetic" query="Adults AND sleep" approved={false}/>);
  resolve({data:result,error:null});
  await waitFor(()=>expect((screen.getByRole('button',{name:'Retrieve PubMed sources'}) as HTMLButtonElement).disabled).toBe(true));
  expect(screen.queryByRole('link',{name:'Synthetic source'})).toBeNull();expect(post).toHaveBeenCalledTimes(1);
});
