// @vitest-environment jsdom
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
const mocks=vi.hoisted(()=>({post:vi.fn(),boundary:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiPost:mocks.post,fetchAiBoundary:mocks.boundary}));
import {CareDraftSuggestions} from './CareDraftSuggestions';
import {emptyCarePayload,type CareSource} from '@/lib/careCases';
const source:CareSource={id:'n',kind:'note',hash:'h'.repeat(64),label:'Synthetic signed note',date:null,content:'We deferred the option.'};
const row={choice:source.content,rationale:null,alternatives:null,patientPreference:null,revisitWhen:null};
const props=()=>({patientId:'p',identityHash:'i'.repeat(64),kind:'decision' as const,payload:{...emptyCarePayload(),sources:[source]},sources:[source],onChange:vi.fn()});
beforeEach(()=>{mocks.post.mockReset().mockImplementation(async(path:string)=>({data:path.endsWith('/verify')?{current:true}:{proposals:{decisions:[row]}},error:null}));mocks.boundary.mockReset().mockResolvedValue({data:{gatewayHost:'synthetic.invalid',acknowledged:true,careDraftsEnabled:true},error:null});});
afterEach(cleanup);
async function select(){fireEvent.click(screen.getByText('Source-linked draft suggestions'));await screen.findByText('synthetic.invalid');fireEvent.change(screen.getByRole('combobox'),{target:{value:'n'}});fireEvent.click(screen.getByRole('checkbox'));}
async function generate(){fireEvent.click(screen.getByRole('button',{name:'Suggest draft passages'}));await screen.findByRole('button',{name:'Use as unsaved draft'});}
it('requires explicit selection/confirmation, previews first, and verifies before applying an unsaved draft',async()=>{
  const p=props();render(<CareDraftSuggestions {...p}/>);await select();expect(mocks.post).not.toHaveBeenCalled();await generate();expect(p.onChange).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Use as unsaved draft'}));await waitFor(()=>expect(p.onChange).toHaveBeenCalledOnce());
  expect(mocks.post).toHaveBeenLastCalledWith('/clinical/connected/care-drafts/verify',expect.objectContaining({patientId:'p',sources:[{id:'n',kind:'note',hash:source.hash}],confirmed:true}));
  expect(p.onChange.mock.calls[0][0].decisionMemory.rationale).toBe('');expect(mocks.post.mock.calls.some(([path])=>path.endsWith('/save'))).toBe(false);
});
it('keeps manual editing available while the service flag is off',async()=>{
  mocks.boundary.mockResolvedValue({data:{gatewayHost:'synthetic.invalid',acknowledged:true,careDraftsEnabled:false},error:null});render(<CareDraftSuggestions {...props()}/>);await select();
  expect(screen.getByRole('button',{name:'Suggest draft passages'}).hasAttribute('disabled')).toBe(true);expect(mocks.post).not.toHaveBeenCalled();
});
it('does not apply after source/consent rejection',async()=>{
  const p=props();render(<CareDraftSuggestions {...p}/>);await select();await generate();mocks.post.mockResolvedValue({data:null,error:{message:'Source or consent changed'}});
  fireEvent.click(screen.getByRole('button',{name:'Use as unsaved draft'}));await screen.findByText('Source or consent changed');expect(p.onChange).not.toHaveBeenCalled();
});
it('ignores late proposals for an old patient and resets confirmation on source revision',async()=>{
  const p=props(),view=render(<CareDraftSuggestions {...p}/>);await select();let resolve!:(value:unknown)=>void;
  mocks.post.mockImplementation(()=>new Promise(r=>{resolve=r;}));fireEvent.click(screen.getByRole('button',{name:'Suggest draft passages'}));
  view.rerender(<CareDraftSuggestions {...p} patientId="other"/>);await act(async()=>resolve({data:{proposals:{decisions:[row]}},error:null}));
  expect(screen.queryByRole('button',{name:'Use as unsaved draft'})).toBeNull();expect(p.onChange).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Source-linked draft suggestions'));expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
});
it('rechecks the latest local text before applying so in-flight manual edits survive',async()=>{
  const p=props(),view=render(<CareDraftSuggestions {...p}/>);await select();await generate();let resolve!:(value:unknown)=>void;
  mocks.post.mockImplementation(()=>new Promise(r=>{resolve=r;}));fireEvent.click(screen.getByRole('button',{name:'Use as unsaved draft'}));
  view.rerender(<CareDraftSuggestions {...p} payload={{...p.payload,decisionMemory:{choice:'Clinician entry',rationale:'',alternatives:'',patientPreference:'',revisitWhen:'',sourceId:null,quote:''}}}/>);
  await act(async()=>resolve({data:{current:true},error:null}));expect(p.onChange).not.toHaveBeenCalled();await screen.findByRole('alert');
});
