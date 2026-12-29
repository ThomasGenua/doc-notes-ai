// @vitest-environment jsdom
import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {MorningChangeList} from './MorningChangeList';
const {post}=vi.hoisted(()=>({post:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiPost:post}));
afterEach(()=>{cleanup();post.mockReset();vi.useRealTimers();});
const stamp='2026-11-27T15:00:00Z';
const visit={appointmentId:'v',patientId:'p',name:'Synthetic visit',scheduledAt:stamp,comparison:null,status:'no-prior',
  facts:[{kind:'expected',label:'Synthetic test',state:'overdue',date:'2026-11-26',id:'e',hash:'h'}]};
const page={day:'2026-11-27',checkedAt:stamp,items:[visit],next:null};
it('prefetches only the roster, shows a missing comparison, and does not display the wrong source',async()=>{
  post.mockResolvedValueOnce({data:page}).mockResolvedValueOnce({data:{appointmentId:'other',patientId:'p',id:'e',hash:'h',text:'not this chart'}});
  render(<MorningChangeList/>);expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith('/clinical/connected/morning-list/list',{});fireEvent.click(screen.getByText('Morning list: what changed?'));
  await screen.findByText(/No prior completed visit/);fireEvent.click(screen.getByRole('button',{name:/Expected result overdue/}));
  await screen.findByText(/Current source unavailable/);expect(screen.queryByText('not this chart')).toBeNull();
});
it('clears an expired snapshot, including an open source',async()=>{
  vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date(stamp));
  post.mockResolvedValueOnce({data:page}).mockResolvedValueOnce({data:{appointmentId:'v',patientId:'p',id:'e',hash:'h',text:'synthetic source'}});
  render(<MorningChangeList/>);fireEvent.click(screen.getByText('Morning list: what changed?'));
  fireEvent.click(await screen.findByRole('button',{name:/Expected result overdue/}));await screen.findByText('synthetic source');
  vi.setSystemTime(new Date(new Date(stamp).getTime()+61_000));act(()=>window.dispatchEvent(new Event('focus')));
  expect(screen.queryByText('synthetic source')).toBeNull();expect(screen.queryByText('Synthetic visit')).toBeNull();expect(screen.getByText(/Snapshot expired/)).toBeTruthy();
});
