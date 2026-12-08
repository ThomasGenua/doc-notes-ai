// @vitest-environment jsdom
import {it,expect,vi,afterEach} from 'vitest';
import {render,screen,fireEvent,cleanup} from '@testing-library/react';
import {EvidenceBenchmark} from './EvidenceBenchmark';
const {post}=vi.hoisted(()=>({post:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiPost:post}));
vi.mock('@/hooks/useUnsavedWork',()=>({useUnsavedWork:vi.fn()}));
afterEach(()=>{cleanup();vi.resetAllMocks();});
it('runs a US case only after source selection and compares a clinician-reviewed answer with a retrieved passage',async()=>{
  const source={pmid:'12345',title:'Synthetic reference',abstract:'Verbatim synthetic passage.',openAccessExcerpt:null,
    url:'https://pubmed.ncbi.nlm.nih.gov/12345/',hash:'a'.repeat(64),publicationTypes:[],notices:[]};
  post.mockResolvedValue({data:{queryUsed:'test',total:'1',retrievedAt:new Date().toISOString(),sources:[source]}});
  render(<EvidenceBenchmark initialRegion="US"/>);
  const retrieve=screen.getByRole('button',{name:'Retrieve benchmark sources'}) as HTMLButtonElement;
  expect(retrieve.disabled).toBe(true);
  expect((screen.getByLabelText('Patient-free question') as HTMLTextAreaElement).value).toContain('USPSTF');
  fireEvent.change(screen.getByLabelText('Decisive reference (required)'),{target:{value:'Synthetic reference'}});
  fireEvent.change(screen.getByLabelText('Decisive PMID (if indexed)'),{target:{value:'12345'}});
  fireEvent.click(screen.getByRole('checkbox')); fireEvent.click(retrieve);
  await screen.findByText(/Synthetic reference · PMID/);
  expect(post.mock.calls[0][1]).not.toHaveProperty('decisiveSource');
  fireEvent.change(screen.getByLabelText('Answer under review'),{target:{value:'Synthetic answer'}});
  fireEvent.change(screen.getByLabelText('Exact supporting passage'),{target:{value:source.abstract}});
  fireEvent.change(screen.getByLabelText('Clinician assessment'),{target:{value:'true'}});
  expect(screen.getByRole('status').textContent).toContain('Supported by a verified passage 1');
  const firstQuestion=(screen.getByLabelText('Patient-free question') as HTMLTextAreaElement).value;
  fireEvent.change(screen.getByLabelText('Benchmark case'),{target:{value:'1'}});
  fireEvent.change(screen.getByLabelText('Patient-free question'),{target:{value:firstQuestion}});
  expect(screen.getByRole('alert').textContent).toMatch(/distinct questions/);
  fireEvent.change(screen.getByLabelText('Patient-free question'),{target:{value:'Another fictional question?'}});
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.change(screen.getByLabelText('Benchmark case'),{target:{value:'0'}});
  expect(screen.getByRole('status').textContent).toContain('Supported by a verified passage 1');
});
