// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import type {VisitBookingStatus} from '@/lib/api/database.types';
import {BookingAttendance} from './BookingAttendance';
const {post}=vi.hoisted(()=>({post:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiPost:post}));
const row:VisitBookingStatus={id:'request',revision:2,state:'booked',appointmentStatus:'scheduled',scheduledAt:'2026-11-25T15:00:00Z',fromDay:'2026-11-25',throughDay:'2026-11-25',lastCallback:null,issueReview:null};
afterEach(()=>{cleanup();post.mockReset();});
it.each([['checked-in','Checked in'],['completed','Visit marked completed'],['no-show','No-show'],['cancelled','Cancelled'],['legacy','Appointment status unavailable']])(
  'shows the recorded %s status without implying clinical completion or writing anything',(status,label)=>{
    render(<BookingAttendance row={{...row,appointmentStatus:status,state:status==='no-show'||status==='cancelled'?'rebook':'booked'}}/>);
    expect(screen.getByText(label)).toBeTruthy();expect(screen.getByText(/No clinician confirmation recorded/)).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();expect(post).not.toHaveBeenCalled();
  });
it('requires a separate clinician attestation for the current appointment and fails closed on a conflict',async()=>{
  post.mockResolvedValue({error:{status:409}});const refresh=vi.fn();
  render(<BookingAttendance row={{...row,appointmentStatus:'completed'}} editor={{patientId:'p',noteId:'n',refresh}}/>);
  const button=screen.getByRole('button',{name:'Record clinical confirmation'}) as HTMLButtonElement;
  expect(button.disabled).toBe(true);fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(button);
  await screen.findByRole('alert');expect(button.disabled).toBe(true);
  expect(post).toHaveBeenCalledWith('/clinical/connected/visit-booking/review-issue',{id:'request',patientId:'p',noteId:'n',revision:2,sequence:0,addressed:true,confirmed:true});
  expect(screen.queryByText(/Clinician confirmed the issue was addressed/)).toBeNull();
});
it('withdraws a confirmation only after explicit review and refreshes the actual record',async()=>{
  post.mockResolvedValue({data:{recorded:true},error:null});const refresh=vi.fn();
  render(<BookingAttendance row={{...row,appointmentStatus:'completed',issueReview:{addressed:true,sequence:1,recordedAt:'2026-11-25T16:10:00Z'}}} editor={{patientId:'p',noteId:'n',refresh}}/>);
  const button=screen.getByRole('button',{name:'Withdraw clinical confirmation'}) as HTMLButtonElement;
  expect(button.disabled).toBe(true);fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(button);
  await waitFor(()=>expect(refresh).toHaveBeenCalledTimes(1));
  expect(post).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({sequence:1,addressed:false}));
});
