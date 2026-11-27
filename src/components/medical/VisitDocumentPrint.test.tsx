// @vitest-environment jsdom
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {WriteFromVisitCard} from './WriteFromVisitCard';

const {post,run}=vi.hoisted(()=>({post:vi.fn(),run:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiPost:post}));
vi.mock('@/lib/connectedWorkflows',()=>({useWorkflowClient:()=>({run,busy:false})}));
vi.mock('@/integrations/supabase/client',()=>({supabase:{functions:{invoke:vi.fn()}}}));
const title='Employer & school',body='Synthetic example: A < B\nBring this page.';
const doc={id:'document',patientId:'patient',noteId:'note',fromBundle:true,kind:'work_note',title,
  content:body,requestPrompt:'Review',version:1};
beforeEach(()=>{run.mockResolvedValue({items:[doc]});});
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.clearAllMocks();});
async function openTab(){
  render(<WriteFromVisitCard patientId="patient" noteId="note" note="Signed synthetic source" signed/>);
  fireEvent.click(await screen.findByRole('button',{name:title}));
  return screen.getByRole('button',{name:'Print / PDF'});
}
function reserve(){
  const target={opener:window,closed:false,close:vi.fn(),document:{write:vi.fn<(html:string)=>void>(),close:vi.fn()}};
  const open=vi.spyOn(window,'open').mockReturnValue(target as unknown as Window);
  return {target,open};
}
it('reserves one blank window on click and prints the correct title and body only after verification',async()=>{
  let resolve!:(r:unknown)=>void;post.mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));
  const {target,open}=reserve();fireEvent.click(await openTab());
  expect(open).toHaveBeenCalledTimes(1);expect(target.opener).toBeNull();expect(target.document.write).not.toHaveBeenCalled();
  expect(post).toHaveBeenCalledWith('/clinical/connected/paperwork/verify',{noteId:'note',patientId:'patient',documentId:'document',version:1});
  await act(async()=>{resolve({data:{verified:true}});});
  const page=new DOMParser().parseFromString(target.document.write.mock.calls[0]![0],'text/html');
  expect(page.title).toBe(title);expect(page.querySelector('h1')?.textContent).toBe(title);
  expect(page.querySelector('article div')?.textContent).toBe(body.replace('\n',''));
  expect(page.querySelector('article br')).not.toBeNull();expect(open).toHaveBeenCalledTimes(1);
});
it('closes the empty window without printing when the source changed',async()=>{
  post.mockResolvedValueOnce({data:null,error:{message:'Source changed'}});
  const {target}=reserve();fireEvent.click(await openTab());
  await waitFor(()=>expect(target.close).toHaveBeenCalled());
  expect(target.document.write).not.toHaveBeenCalled();expect(screen.getByRole('alert').textContent).toMatch(/Source changed/);
});
it('explains a blocked popup without reading or printing the source',async()=>{
  vi.spyOn(window,'open').mockReturnValue(null);fireEvent.click(await openTab());
  expect(screen.getByRole('alert').textContent).toMatch(/blocked the new tab/);expect(post).not.toHaveBeenCalled();
});
