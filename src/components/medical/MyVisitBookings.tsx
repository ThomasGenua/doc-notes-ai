import {useEffect,useRef,useState} from 'react';
import {apiPost} from '@/lib/api/client';
import type {VisitBookingStatus} from '@/lib/api/database.types';
import {formatClinicTime} from '@/lib/clinicTime';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {BookingCalls} from './BookingCalls';
import {BookingAttendance} from './BookingAttendance';
type Cursor={day:string;id:string};
type Row=VisitBookingStatus&{patientName:string;noteId:string};
export function MyVisitBookings({onOpenNote}:{onOpenNote?:(id:string)=>void}){
  const ui=useUiTranslation(),[open,setOpen]=useState(false),[booked,setBooked]=useState(false),[rows,setRows]=useState<Row[]>([]),[next,setNext]=useState<Cursor|null>(null);
  const [busy,setBusy]=useState(false),[failed,setFailed]=useState(false),[refresh,setRefresh]=useState(0),seq=useRef(0);
  useEffect(()=>{if(!open)return;setRows([]);setNext(null);void load();return()=>{seq.current+=1;};
  // Each filter/refresh starts a fresh first page; only the current epoch can append.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[open,booked,refresh]);
  async function load(cursor?:Cursor){const n=++seq.current;setBusy(true);setFailed(false);
    const r=await apiPost<{items:Row[];next:Cursor|null}>('/clinical/connected/visit-booking/mine',{booked,cursor});
    if(n!==seq.current)return;setBusy(false);setFailed(!!r.error);setRows(old=>r.error?[]:cursor?[...old,...(r.data?.items??[])]:r.data?.items??[]);setNext(r.data?.next??null);}
  return <section className="space-y-2"><Button type="button" variant="outline" aria-expanded={open} onClick={()=>setOpen(!open)}>{ui('My follow-up bookings')}</Button>
    {open&&<><label><input type="checkbox" checked={booked} onChange={e=>setBooked(e.target.checked)}/> {ui('Show booked appointments')}</label>{' '}
      <Button type="button" variant="outline" disabled={busy} onClick={()=>setRefresh(r=>r+1)}>{ui('Refresh booking status')}</Button>
      {busy&&<p role="status">{ui('Loading…')}</p>}{failed&&<p role="alert">{ui('Could not confirm the request. Refresh before retrying.')}</p>}
      {!busy&&!failed&&!rows.length&&<p>{ui('No requests in this view.')}</p>}
      {rows.map(r=><div key={r.id}><span translate="no">{r.patientName}</span> · {r.fromDay} – {r.throughDay} · {ui(r.state==='booked'?'Appointment booked':r.state==='rebook'?'Needs rebooking':'Awaiting booking')}
        {r.state==='booked'&&r.scheduledAt&&' · '+formatClinicTime(new Date(r.scheduledAt),'yyyy-MM-dd HH:mm')}{' '}
        {onOpenNote&&<Button type="button" variant="outline" onClick={()=>onOpenNote(r.noteId)}>{ui('Open the note')}</Button>}
        <BookingAttendance row={r}/>
        <BookingCalls {...r}/></div>)}
      {next&&<Button type="button" disabled={busy} onClick={()=>void load(next)}>{ui('Next page')}</Button>}</>}
  </section>;
}
