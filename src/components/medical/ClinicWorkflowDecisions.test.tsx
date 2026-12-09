// @vitest-environment jsdom
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {ClinicDial} from './ClinicDial';
import {PromiseSweep} from './PromiseSweep';
import {ClinicProtocolLookup} from './ClinicProtocolLookup';
const post=vi.hoisted(()=>vi.fn());
vi.mock('@/hooks/useAuth',()=>({useAuth:()=>({user:{id:'one'}})}));
vi.mock('@/lib/api/client',()=>({apiPost:post}));
vi.mock('@/hooks/useGuidanceRegister',()=>({useGuidanceRegister:()=>null}));
vi.mock('@/hooks/useUiTranslation',()=>({useUiTranslation:()=>(s:string)=>s}));
beforeEach(()=>post.mockReset());afterEach(cleanup);
it('never dials on open or on ID confirmation alone, and never equates initiation with contact',async()=>{
  const scope={practiceId:'clinic',clinicianId:'doctor',requestId:'request',revision:2};
  post.mockResolvedValueOnce({data:{enabled:true,name:'Synthetic',number:'+14165550123',from:'+14165550100',contactHash:'hash'}})
    .mockResolvedValueOnce({data:{state:'unknown',requestedAt:'2030-01-01T00:00:00Z'}});
  render(<ClinicDial scope={scope} requested={vi.fn()}/>);expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Call from clinic number'));const ring=await screen.findByText('Ring clinic phone first');
  expect((ring as HTMLButtonElement).disabled).toBe(true);fireEvent.click(screen.getByRole('checkbox'));expect(post).toHaveBeenCalledTimes(1);
  fireEvent.click(ring);expect((await screen.findByRole('alert')).textContent).toMatch(/not confirmed/);
  expect(post.mock.calls[1][1]).toEqual({...scope,id:expect.any(String),contactHash:'hash',confirmed:true});
});
it('keeps the exact promise visible until the doctor explicitly confirms a disposition and it is saved',async()=>{
  const item={noteId:'n1',patientId:'p1',version:4,key:'key',patientName:'Synthetic',quote:'We will call on Friday.'};
  post.mockResolvedValueOnce({data:{items:[item],scanned:1,next:null}}).mockResolvedValueOnce({data:null,error:{status:409}}).mockResolvedValueOnce({data:{saved:true}});
  const open=vi.fn();render(<PromiseSweep onOpenNote={open}/>);fireEvent.click(screen.getByText('Untracked promises in signed notes'));fireEvent.click(screen.getByText('Check signed notes'));
  await screen.findByText(item.quote);fireEvent.click(screen.getByText('Open the note'));expect(open).toHaveBeenCalledWith('n1');
  fireEvent.change(screen.getByLabelText('Review decision'),{target:{value:'elsewhere'}});expect(post).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('Confirm review decision'));await screen.findByRole('alert');expect(screen.getByText(item.quote)).toBeTruthy();
  fireEvent.click(screen.getByText('Confirm review decision'));await waitFor(()=>expect(screen.queryByText(item.quote)).toBeNull());
});
it('keeps the free-text question local, shows an intact clinic passage, and never implies provincial agreement',async()=>{
  post.mockResolvedValueOnce({data:[{id:'clinic',name:'Synthetic clinic'}]}).mockResolvedValueOnce({data:{next:null,sources:[{
    id:'row',name:'Referral criteria',version:1,body:'Attach the referral report unless already attached.',revision:'rev A',published:'2025-01-01',reviewBy:'2030-01-01',url:'https://example.invalid',
  }]}});
  render(<ClinicProtocolLookup ontario/>);await screen.findByText('Synthetic clinic');fireEvent.change(screen.getByLabelText('General protocol question'),{target:{value:'What referral report is required?'}});
  fireEvent.click(screen.getByText('Find protocol passages'));fireEvent.click(await screen.findByText(/Referral criteria · rev A/));
  expect(screen.getByRole('blockquote').textContent).toBe('Attach the referral report unless already attached.');
  expect(screen.getByText(/No applicable provincial answer confirmed/)).toBeTruthy();expect(post.mock.calls[1][1]).toEqual({practiceId:'clinic',after:undefined});
});
