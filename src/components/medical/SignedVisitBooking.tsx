import {useCallback,useEffect,useRef,useState} from 'react';
import {api,apiPost,type FrontDeskClinicianPractice} from '@/lib/api/client';
import type {VisitBookingStatus} from '@/lib/api/database.types';
import {addCalendarDays,clinicTodayDate} from '@/lib/followUpDates';
import {formatClinicTime} from '@/lib/clinicTime';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {Button} from '@/components/ui/button';
import {BookingCalls} from './BookingCalls';
import {BookingAttendance} from './BookingAttendance';

const base='/clinical/connected/visit-booking/';
const labels={requested:'Awaiting booking',booked:'Appointment booked',rebook:'Needs rebooking',withdrawn:'Request withdrawn'} as const;
export function SignedVisitBooking({noteId,patientId}:{noteId:string;patientId:string}){
  const ui=useUiTranslation(),[open,setOpen]=useState(false),[rows,setRows]=useState<VisitBookingStatus[]>([]),[practices,setPractices]=useState<FrontDeskClinicianPractice[]>([]);
  const [practice,setPractice]=useState(''),[from,setFrom]=useState(''),[through,setThrough]=useState(''),[ready,setReady]=useState(false),[busy,setBusy]=useState(false),[failed,setFailed]=useState(false);
  const seq=useRef(0),writing=useRef(false),requestId=useRef<string|null>(null);
  const [visitDay,setVisitDay]=useState('');
  const load=useCallback(async()=>{if(writing.current)return;const token=++seq.current;
    const [r,p]=await Promise.all([apiPost<{items:VisitBookingStatus[];visitDay:string}>(base+'list',{noteId,patientId}),api.frontDesk.clinicianAccess()]);
    if(token!==seq.current)return;
    setFailed(!!r.error||!!p.error);setReady(!r.error&&!p.error);setVisitDay(r.data?.visitDay??'');setRows(r.data?.items??[]);const allowed=p.data?.practices.filter(v=>v.allowed&&v.staffSeats>0)??[];
    setPractices(allowed);setPractice(s=>allowed.some(v=>v.id===s)?s:allowed[0]?.id??'');
  },[noteId,patientId]);
  useEffect(()=>{if(!open)return;void load();const focus=()=>{if(!document.hidden)void load();};window.addEventListener('focus',focus);
    return()=>{seq.current+=1;window.removeEventListener('focus',focus);};},[open,load]);
  async function mutate(id?:string){if(writing.current)return;writing.current=true;const token=++seq.current;setBusy(true);setFailed(false);
    const common={noteId,patientId,confirmed:true};
    try{const r=await apiPost<{items:VisitBookingStatus[]}>(base+(id?'withdraw':'send'),id?{...common,id}:{...common,id:requestId.current??=crypto.randomUUID(),practiceId:practice,fromDay:from,throughDay:through});
      if(token===seq.current){if(r.error||!r.data){setFailed(true);}else{setRows(r.data.items);requestId.current=null;}}}
    finally{writing.current=false;if(token===seq.current)setBusy(false);}}
  if(!open)return <Button type="button" variant="outline" onClick={()=>setOpen(true)}>{ui('Front desk follow-up')}</Button>;
  const active=rows.find(v=>v.state!=='withdrawn');
  return <fieldset disabled={busy} className="space-y-2 rounded border p-3"><legend>{ui('Front desk follow-up')}</legend>
    <p>{ui('Only scheduling details are shared. A booking does not complete clinical follow-up.')}</p>
    {failed&&<p role="alert">{ui('Could not confirm the request. Refresh before retrying.')}</p>}
    {!ready&&!failed&&<p role="status">{ui('Loading…')}</p>}
    <Button type="button" variant="outline" onClick={()=>void load()}>{ui('Refresh booking status')}</Button>
    {rows.map(r=><div key={r.id}><strong>{ui(labels[r.state])}</strong> · {r.fromDay} – {r.throughDay}
      {r.scheduledAt&&r.state==='booked'&&<p>{formatClinicTime(new Date(r.scheduledAt),'yyyy-MM-dd HH:mm')}
        {(formatClinicTime(new Date(r.scheduledAt),'yyyy-MM-dd')<r.fromDay||formatClinicTime(new Date(r.scheduledAt),'yyyy-MM-dd')>r.throughDay)&&' · '+ui('Outside requested window')}</p>}
      <BookingAttendance row={r} editor={{noteId,patientId,refresh:()=>void load()}}/>
      <BookingCalls {...r}/></div>)}
    {active&&<Button type="button" variant="outline" onClick={()=>{if(window.confirm(ui('Withdraw this request? The appointment is not cancelled.')))void mutate(active.id);}}>{ui('Withdraw booking request')}</Button>}
    {ready&&!active&&(practices.length?<><label>{ui('Clinic')}<select value={practice} onChange={e=>setPractice(e.target.value)}>{practices.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <Button type="button" variant="outline" disabled={!visitDay} onClick={()=>{const day=addCalendarDays(visitDay,14);setFrom(day);setThrough(day);}}>{ui('Two weeks from encounter')}</Button>
      <label>{ui('Earliest date')}<input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label>{' '}
      <label>{ui('Latest date')}<input type="date" value={through} min={from} onChange={e=>setThrough(e.target.value)}/></label>
      <Button type="button" disabled={!practice||!from||through<from||through<clinicTodayDate()} onClick={()=>void mutate()}>{ui('Confirm and send to front desk')}</Button></>:
      <p>{ui('An active staff seat and your schedule-sharing permission are needed.')}</p>)}
  </fieldset>;
}
