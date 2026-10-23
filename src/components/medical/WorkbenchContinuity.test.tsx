// @vitest-environment jsdom
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {emptyWorkbench,type WorkbenchEditorSeed} from '@/lib/clinicalWorkbench';
const api=vi.hoisted(()=>({post:vi.fn(),boundary:vi.fn(),user:{id:'owner'}}));
vi.mock('@/lib/api/client',()=>({apiPost:api.post,fetchAiBoundary:api.boundary}));
vi.mock('@/hooks/useAuth',()=>({useAuth:()=>({user:api.user})}));
import {WorkbenchDraftImport} from './WorkbenchDraftImport';
import {WorkbenchSuggestions} from './WorkbenchSuggestions';
import {WorkbenchReconcile} from './WorkbenchReconcile';
const seed:WorkbenchEditorSeed={ownerId:'owner',patientId:'patient',id:'workbench',version:3,documentId:'draft',candidateHash:'a'.repeat(64),patientIdentityHash:'b'.repeat(64),kind:'note'};
beforeEach(()=>{api.post.mockReset();api.user={id:'owner'};api.boundary.mockResolvedValue({data:{workbenchDraftsEnabled:true,acknowledged:true,gatewayHost:'synthetic.test'}});});
afterEach(()=>{cleanup();vi.restoreAllMocks();});
it('previews then revalidates an explicit import without signing or saving',async()=>{
  api.post.mockResolvedValue({data:{text:'Unsigned synthetic draft'}});const apply=vi.fn();render(<WorkbenchDraftImport seed={seed} patientId="patient" empty onApply={apply}/>);
  expect(apply).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'Preview current draft'}));await screen.findByText('Unsigned synthetic draft');
  expect((screen.getByRole('button',{name:'Insert into blank editor'}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(screen.getByRole('button',{name:'Insert into blank editor'}));await waitFor(()=>expect(apply).toHaveBeenCalledWith('Unsigned synthetic draft'));
  expect(api.post.mock.calls).toHaveLength(2);expect(api.post.mock.calls.every(([path])=>path.endsWith('/workbench/editor-draft'))).toBe(true);expect(api.post.mock.calls[0][1]).not.toHaveProperty('ownerId');
});
it('will not overwrite content, cross a patient boundary, or import for another account',()=>{
  const apply=vi.fn(),view=render(<WorkbenchDraftImport seed={seed} patientId="other" empty onApply={apply}/>);
  expect((screen.getByRole('button',{name:'Preview current draft'}) as HTMLButtonElement).disabled).toBe(true);
  view.rerender(<WorkbenchDraftImport seed={seed} patientId="patient" empty={false} onApply={apply}/>);expect((screen.getByRole('button',{name:'Preview current draft'}) as HTMLButtonElement).disabled).toBe(true);
  api.user={id:'other'};view.rerender(<WorkbenchDraftImport seed={seed} patientId="patient" empty onApply={apply}/>);expect(screen.queryByRole('button')).toBeNull();expect(api.post).not.toHaveBeenCalled();
});
it('clears a preview and refuses insertion after server withdrawal or a newly occupied destination',async()=>{
  api.post.mockResolvedValue({data:{text:'Withdrawn synthetic draft'}});const apply=vi.fn(),view=render(<WorkbenchDraftImport seed={seed} patientId="patient" empty onApply={apply}/>);
  fireEvent.click(screen.getByRole('button',{name:'Preview current draft'}));await screen.findByText('Withdrawn synthetic draft');fireEvent.click(screen.getByRole('checkbox'));
  api.post.mockResolvedValue({error:{message:'Source unavailable'}});fireEvent.click(screen.getByRole('button',{name:'Insert into blank editor'}));await screen.findByText('Source unavailable');expect(screen.queryByText('Withdrawn synthetic draft')).toBeNull();expect(apply).not.toHaveBeenCalled();
  let resolve!:(data:unknown)=>void;api.post.mockImplementation(()=>new Promise(r=>{resolve=r;}));fireEvent.click(screen.getByRole('button',{name:'Preview current draft'}));view.rerender(<WorkbenchDraftImport seed={seed} patientId="patient" empty={false} onApply={apply}/>);await act(async()=>resolve({data:{text:'Late draft'}}));expect(screen.queryByText('Late draft')).toBeNull();expect(apply).not.toHaveBeenCalled();
});
it('keeps suggestions separate until individual acceptance, supports rejection, and leaves dates blank',async()=>{
  const quote='No procedure was performed.',second='The synthetic patient preferred waiting.',payload={...emptyWorkbench(),sources:[{id:'source',kind:'note' as const,hash:'a'.repeat(64)}]},change=vi.fn();
  api.post.mockImplementation(async(path:string)=>({data:path.endsWith('/generate')?{proposals:{rows:[{sourceId:'source',category:'treatment',quote},{sourceId:'source',category:'question',quote:second}]}}:{current:true}}));
  render(<WorkbenchSuggestions patientId="patient" identityHash={seed.patientIdentityHash} payload={payload} onChange={change}/>);fireEvent.click(screen.getByText('Assisted chart review'));await screen.findByText('synthetic.test');
  fireEvent.click(screen.getAllByRole('checkbox')[0]);fireEvent.click(screen.getAllByRole('checkbox')[1]);fireEvent.click(screen.getByRole('button',{name:'Suggest draft passages'}));await screen.findByText(quote);expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getAllByRole('button',{name:'Reject suggestion'})[1]);expect(screen.queryByText(second)).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Use as unsaved draft'}));await waitFor(()=>expect(change).toHaveBeenCalledTimes(1));expect(change.mock.calls[0][0].rows[0]).toMatchObject({date:null,treatment:quote,quote,sourceId:'source',problem:''});expect(api.post.mock.calls[1][0]).toContain('/verify');
});
it('reconciliation needs a preview, reason, confirmation and a stable retry ID',async()=>{
  const plan={version:3,previewHash:'c'.repeat(64),changes:[{id:'source',kind:'note',status:'changed'}],affectedRowIds:['row'],clearedDraftIds:['draft']},done=vi.fn();
  api.post.mockImplementation(async(path:string)=>path.endsWith('/preview')?{data:plan}:{error:{message:'Synthetic retry'}});
  render(<WorkbenchReconcile patientId="patient" id="workbench" identityHash={seed.patientIdentityHash} onDone={done}/>);fireEvent.click(screen.getByRole('button',{name:'Preview reconciliation'}));await screen.findByLabelText('Reason');expect((screen.getByRole('button',{name:'Apply reconciliation'}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Reason'),{target:{value:'Synthetic correction'}});fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(screen.getByRole('button',{name:'Apply reconciliation'}));await screen.findByText('Synthetic retry');fireEvent.click(screen.getByRole('button',{name:'Apply reconciliation'}));await waitFor(()=>expect(api.post.mock.calls).toHaveLength(3));expect(api.post.mock.calls[1][1].mutationId).toBe(api.post.mock.calls[2][1].mutationId);expect(done).not.toHaveBeenCalled();
});
