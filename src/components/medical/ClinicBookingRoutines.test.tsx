// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {ClinicBookingRoutines} from './ClinicBookingRoutines';
const {post}=vi.hoisted(()=>({post:vi.fn()}));vi.mock('@/lib/api/client',()=>({apiPost:post}));
afterEach(()=>{cleanup();post.mockReset();});
it('runs only on demand, retries the same run, groups the current doctor’s changes and never books',async()=>{
  const def={id:'r',name:'Friday sweep',window:'next_week',filter:'no_next',version:1,canEdit:false,lastRun:null};
  const item={id:'req',noteId:'note',patientName:'Synthetic Example',owner:'Front Desk',ownerId:'staff',nextDay:'2026-11-27',due:'2026-12-04'};
  let runs=0;
  post.mockImplementation(async(path:string,body:{runId?:string})=>{
    if(path.endsWith('practices'))return {data:[{id:'p',name:'Practice'}]};
    if(path.endsWith('list'))return {data:{items:[def]}};
    if(!path.endsWith('run'))throw Error('unexpected write');
    if(++runs===1)return {error:{message:'offline'}};
    return {data:{runId:body.runId,first:runs===2,left:runs===2?0:1,items:[{...item,change:runs===2?'new':'same'}]}};
  });
  const open=vi.fn();render(<ClinicBookingRoutines onOpenNote={open}/>);expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Saved follow-up routines'));await screen.findByText('Friday sweep');
  expect(screen.queryByText('Edit routine')).toBeNull();expect(runs).toBe(0);
  fireEvent.click(screen.getByText('Run routine'));await screen.findByRole('alert');fireEvent.click(screen.getByText('Run routine'));
  await screen.findByText('Front Desk');const calls=post.mock.calls.filter(([path])=>path.endsWith('/run'));
  expect(calls[0][1]).toEqual(calls[1][1]);fireEvent.click(screen.getByText('Open the note'));expect(open).toHaveBeenCalledWith('note');
  fireEvent.click(screen.getByText('Run routine'));await screen.findByText('Compared with your last run.');
  expect(screen.queryByText('Synthetic Example')).toBeNull();fireEvent.click(screen.getByLabelText('Show changes only'));await screen.findByText('Synthetic Example');
  await waitFor(()=>expect(post.mock.calls.at(-1)?.[1].previousId).toBe(calls[0][1].runId));
});
