// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {CoverageRequests,type CoverageItem} from './CoverageRequests';
const post=vi.hoisted(()=>vi.fn());
vi.mock('@/lib/api/client',()=>({apiPost:post}));
vi.mock('./TeamHandoffPanel',()=>({TeamHandoffPanel:({initialTaskId}:{initialTaskId:string})=><p>Sharing reviewed task {initialTaskId}</p>}));
const coverage={accepted:true,response:'accepted',practice_id:'practice',backup_id:'backup',version:3};
const result:CoverageItem={kind:'result',id:'result',patient_id:'patient',title:'Synthetic result',state:'received',due_date:'2000-01-01',handoff_id:null,assigned_to_backup:false,task_id:null,linked_task_id:null,link_id:null,source_stamp:'stamp',source_changed:false,letter_id:null,overdue:true};
beforeEach(()=>post.mockReset());afterEach(cleanup);
it('opens source review without automatically creating or sharing a task',async()=>{
  const review=vi.fn();render(<CoverageRequests owner="owner" onReviewSource={review}/>);expect(post).not.toHaveBeenCalled();
  post.mockResolvedValueOnce({data:{coverage,items:[result],nextCursor:null}});
  fireEvent.click(screen.getByRole('button',{name:'My outstanding-work checklist'}));await screen.findByText(result.title);
  expect(screen.queryByRole('button',{name:'Review and assign this handoff'})).toBeNull();
  expect(screen.getByText(/No notification has been sent/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Review source and linked task'}));expect(review).toHaveBeenCalledWith(result);expect(post).toHaveBeenCalledTimes(1);
});
it('allows only current linked work to be explicitly assigned under accepted coverage',async()=>{
  render(<CoverageRequests owner="owner"/>);
  post.mockResolvedValueOnce({data:{coverage,items:[{...result,task_id:'task',linked_task_id:'task',source_changed:true}],nextCursor:null}});
  fireEvent.click(screen.getByRole('button',{name:'My outstanding-work checklist'}));
  expect((await screen.findByRole('button',{name:'Review and assign this handoff'}) as HTMLButtonElement).disabled).toBe(true);
  post.mockResolvedValueOnce({data:{coverage,items:[{...result,task_id:'task',linked_task_id:'task'}],nextCursor:null}});
  fireEvent.click(screen.getByRole('button',{name:'My outstanding-work checklist'}));
  await waitFor(()=>expect((screen.getByRole('button',{name:'Review and assign this handoff'}) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button',{name:'Review and assign this handoff'}));await screen.findByText('Sharing reviewed task task');
});
it('sends composite cursors and resets the page when filtering overdue work',async()=>{
  render(<CoverageRequests owner="owner"/>);const cursor={kind:'result',id:'result'};
  post.mockResolvedValue({data:{coverage:null,items:[result],nextCursor:cursor}});
  fireEvent.click(screen.getByRole('button',{name:'My outstanding-work checklist'}));
  fireEvent.click(await screen.findByRole('button',{name:'Next page'}));
  await waitFor(()=>expect(post).toHaveBeenCalledWith('/clinical/connected/coverage/checklist',{overdueOnly:false,cursor}));
  fireEvent.click(screen.getByRole('checkbox',{name:'Overdue only'}));expect(screen.queryByText(result.title)).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'My outstanding-work checklist'}));
  await waitFor(()=>expect(post).toHaveBeenLastCalledWith('/clinical/connected/coverage/checklist',{overdueOnly:true}));
});
