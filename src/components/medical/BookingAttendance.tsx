import {useEffect,useRef,useState} from 'react';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {apiPost} from '@/lib/api/client';
import type {VisitBookingStatus} from '@/lib/api/database.types';
import {isAppointmentStatus,type AppointmentStatus} from '@/lib/appointmentStatus';
import {formatClinicTime} from '@/lib/clinicTime';
import {Button} from '@/components/ui/button';

const labels:Record<AppointmentStatus,string>={
  scheduled:'Scheduled',confirmed:'Confirmed','checked-in':'Checked in','in-room':'In room',
  'with-provider':'With provider',checkout:'Checkout',completed:'Visit marked completed',cancelled:'Cancelled','no-show':'No-show',
};
type Editor={patientId:string;noteId:string;refresh:()=>void};
export function BookingAttendance({row,editor}:{row:VisitBookingStatus;editor?:Editor}){
  const ui=useUiTranslation();
  if(!row.revision)return null;
  const status=row.appointmentStatus;
  const review=row.issueReview;
  return <div className="space-y-1 rounded border-l-2 p-2">
    <p>{ui('Linked appointment')}: <strong>{ui(status&&isAppointmentStatus(status)?labels[status]:'Appointment status unavailable')}</strong></p>
    {row.state==='rebook'&&row.scheduledAt&&<p>{ui('Previous appointment time')}: <time dateTime={row.scheduledAt}>{formatClinicTime(new Date(row.scheduledAt),'yyyy-MM-dd HH:mm')}</time></p>}
    <p>{ui('Clinical follow-up')}: {ui(review===undefined?'Review status unavailable':review?.addressed?'Clinician confirmed the issue was addressed':review?'Confirmation withdrawn':'No clinician confirmation recorded')}
      {review&&<> · <time dateTime={review.recordedAt}>{formatClinicTime(new Date(review.recordedAt),'yyyy-MM-dd HH:mm')}</time></>}</p>
    {!editor&&row.state==='booked'&&status==='completed'&&<p className="text-sm">{ui('Open the signed note to review the clinical follow-up.')}</p>}
    {editor&&row.state==='booked'&&status==='completed'&&review!==undefined&&
      <IssueConfirmation key={[row.id,row.revision,review?.sequence??0].join(':')} row={row} editor={editor}/>}
  </div>;
}

function IssueConfirmation({row,editor}:{row:VisitBookingStatus;editor:Editor}){
  const ui=useUiTranslation(),[armed,setArmed]=useState(false),[busy,setBusy]=useState(false),[failed,setFailed]=useState(false);
  const lock=useRef(false),alive=useRef(false);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  const addressed=!row.issueReview?.addressed;
  async function save(){
    if(!armed||lock.current||failed)return;
    lock.current=true;setBusy(true);
    try{
      const r=await apiPost<{recorded:boolean}>('/clinical/connected/visit-booking/review-issue',{
        id:row.id,patientId:editor.patientId,noteId:editor.noteId,revision:row.revision,
        sequence:row.issueReview?.sequence??0,addressed,confirmed:true,
      });
      if(!alive.current)return;
      if(r.error||!r.data?.recorded){setFailed(true);return;}
      setArmed(false);editor.refresh();
    }catch{if(alive.current)setFailed(true);}
    finally{lock.current=false;if(alive.current)setBusy(false);}
  }
  return <fieldset className="space-y-1" disabled={busy}><legend className="sr-only">{ui('Clinical follow-up')}</legend>
    <label className="block"><input type="checkbox" checked={armed} disabled={failed} onChange={e=>setArmed(e.target.checked)}/>{' '}
      {ui(addressed?'I reviewed this visit and confirm the follow-up issue was addressed.':'I am withdrawing my previous clinical confirmation.')}</label>
    <Button type="button" variant="outline" size="sm" disabled={!armed||failed} onClick={()=>void save()}>{ui(addressed?'Record clinical confirmation':'Withdraw clinical confirmation')}</Button>
    {failed&&<p role="alert">{ui('Review not confirmed. Refresh before retrying.')} <Button type="button" variant="outline" onClick={()=>{setFailed(false);setArmed(false);editor.refresh();}}>{ui('Refresh')}</Button></p>}
  </fieldset>;
}
