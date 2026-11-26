import {useCallback,useEffect,useRef,useState} from 'react';
import {apiPost,type FrontDeskVisit} from '@/lib/api/client';
import type {DeskBookingRequest} from '@/lib/api/database.types';
import {clinicAppointmentTime} from '@/lib/clinicTime';
import {clinicTodayDate} from '@/lib/followUpDates';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {BookingCalls} from './BookingCalls';

type Cursor={day:string;id:string};
function Queue({practiceId,clinicianId,refresh,onBooked}:{practiceId:string;clinicianId:string;refresh:number;onBooked:()=>void}){
  const ui=useUiTranslation(),[items,setItems]=useState<DeskBookingRequest[]>([]),[next,setNext]=useState<Cursor|null>(null);
  const [selected,setSelected]=useState<DeskBookingRequest|null>(null),[day,setDay]=useState(''),[time,setTime]=useState(''),[minutes,setMinutes]=useState(15);
  const [busy,setBusy]=useState(false),[failed,setFailed]=useState(false),[sent,setSent]=useState(false),seq=useRef(0),attempt=useRef({key:'',id:''}),saving=useRef(false);
  const load=useCallback(async(cursor?:Cursor)=>{const n=++seq.current;setFailed(false);setBusy(true);setSelected(null);
    const r=await apiPost<{items:DeskBookingRequest[];next:Cursor|null}>('/front-desk/followups',{practiceId,clinicianId,cursor});
    if(n!==seq.current)return;setBusy(false);setFailed(!!r.error);setItems(old=>r.error?[]:cursor?[...old,...(r.data?.items??[])]:r.data?.items??[]);setNext(r.data?.next??null);
  },[practiceId,clinicianId]);
  useEffect(()=>{void load();return()=>{seq.current+=1;};},[load,refresh]);
  async function book(){if(!selected||saving.current)return;let scheduledAt:string;try{scheduledAt=clinicAppointmentTime(new Date(day+'T12:00:00'),time).toISOString();}catch{setFailed(true);return;}
    const b={practiceId,clinicianId,patientId:selected.patientId,scheduledAt,durationMinutes:minutes,appointmentType:'follow-up'};
    const key=JSON.stringify([b,selected.id,selected.revision]);if(attempt.current.key!==key)attempt.current={key,id:crypto.randomUUID()};
    saving.current=true;const n=++seq.current;setBusy(true);setFailed(false);
    try{const r=await apiPost<{visit:FrontDeskVisit}>('/front-desk/visits',{...b,followup:{id:selected.id,revision:selected.revision,mutationId:attempt.current.id}});
      if(n!==seq.current)return;if(r.error||!r.data){
        if([401,402,403,404].includes(r.error?.status??0)){setSelected(null);setItems([]);setNext(null);}
        setFailed(true);return;
      }setSelected(null);setSent(true);onBooked();
    }finally{saving.current=false;if(n===seq.current)setBusy(false);}}
  return <fieldset disabled={busy} className="space-y-2"><Button type="button" variant="outline" onClick={()=>void load()}>{ui('Refresh booking status')}</Button>
    {busy&&<p role="status">{ui('Loading…')}</p>}{failed&&<p role="alert">{ui('Could not confirm the request. Refresh before retrying.')}</p>}
    {sent&&<p role="status">{ui('Appointment booked')}</p>}{!busy&&!failed&&!items.length&&<p>{ui('No booking requests waiting.')}</p>}
    {items.map(r=><div key={r.id}><span translate="no">{r.patientName}</span> · {r.fromDay} – {r.throughDay} · {ui(r.state==='rebook'?'Needs rebooking':'Awaiting booking')}{' '}
      <Button type="button" variant="outline" onClick={()=>{setSelected(r);setDay(r.fromDay<clinicTodayDate()?clinicTodayDate():r.fromDay);setTime('');setSent(false);}}>{ui('Book this request')}</Button>
      <BookingCalls {...r} desk={{practiceId,clinicianId,refresh:()=>void load()}}/></div>)}
    {next&&<Button type="button" onClick={()=>void load(next)}>{ui('Next page')}</Button>}
    {selected&&<div className="space-y-2 rounded border p-2"><strong translate="no">{selected.patientName}</strong>{' '}
      <label>{ui('Date')}<input type="date" min={selected.fromDay} max={selected.throughDay} value={day} onChange={e=>setDay(e.target.value)}/></label>{' '}
      <label>{ui('Time')}<input type="time" value={time} onChange={e=>setTime(e.target.value)}/></label>{' '}
      <label>{ui('Duration (minutes)')}<input type="number" min={5} max={240} step={5} value={minutes} onChange={e=>setMinutes(Number(e.target.value))}/></label>
      <Button type="button" disabled={!time||day<selected.fromDay||day>selected.throughDay||minutes<5||minutes>240||minutes%5!==0} onClick={()=>void book()}>{ui('Confirm appointment')}</Button></div>}
  </fieldset>;
}
export function DeskFollowupQueue({practiceId,clinicians,refresh,onBooked}:{practiceId:string;clinicians:{id:string;name:string}[];refresh:number;onBooked:()=>void}){
  const ui=useUiTranslation(),[open,setOpen]=useState(false),[id,setId]=useState(clinicians[0]?.id??'');
  return <section className="space-y-2"><Button type="button" variant="outline" aria-expanded={open} onClick={()=>setOpen(!open)}>{ui('Follow-up booking requests')}</Button>
    {open&&<><label>{ui('Clinician')}<select value={id} onChange={e=>setId(e.target.value)}>{clinicians.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      {clinicians.some(c=>c.id===id)&&<Queue key={practiceId+id} practiceId={practiceId} clinicianId={id} refresh={refresh} onBooked={onBooked}/>}</>}</section>;
}
