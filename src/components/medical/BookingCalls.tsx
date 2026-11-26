import {useEffect,useRef,useState} from 'react';
import {apiPost} from '@/lib/api/client';
import type {BookingCallback,BookingCallOutcome,BookingProgress} from '@/lib/api/database.types';
import {CLINIC_TIME_ZONE,clinicAppointmentTime,formatClinicTime} from '@/lib/clinicTime';
import {clinicTodayDate} from '@/lib/followUpDates';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {Button} from '@/components/ui/button';
import {ClinicDial} from './ClinicDial';
import type {ClinicDialAttempt} from '@/lib/api/database.types';

const outcomes={no_answer:'No answer',voicemail:'Left voicemail',callback_requested:'Callback requested',declined:'Patient declined booking'} as const;
type Desk={practiceId:string;clinicianId:string;refresh:()=>void};
type Page={items:BookingCallback[];before:number|null;members?:{id:string;name:string}[];self?:string;dialAttempts?:ClinicDialAttempt[]};
const localTime=(d:Date)=>formatClinicTime(d,"yyyy-MM-dd'T'HH:mm");

function CallLine({call,current}:{call:BookingCallback;current:boolean}){
  const ui=useUiTranslation();
  return <p><span translate="no">{call.actorName} · {formatClinicTime(new Date(call.calledAt),'yyyy-MM-dd HH:mm')}</span>
    {' · '}{ui(outcomes[call.outcome])}{call.nextDay&&<> · {ui(current?'Next attempt':'Previous plan')}: <span translate="no">{call.nextDay} · {call.ownerName}</span></>}</p>;
}

export function BookingCalls({id,revision,state,lastCallback,desk}:{id:string;revision:number;state:BookingProgress;lastCallback:BookingCallback|null;desk?:Desk}){
  const ui=useUiTranslation(),[open,setOpen]=useState(false);
  const active=state==='requested'||state==='rebook';
  return <div className="space-y-1">
    {lastCallback&&<CallLine call={lastCallback} current={active&&revision===lastCallback.bookingRevision}/>}
    <Button type="button" size="sm" variant="outline" aria-expanded={open} onClick={()=>setOpen(!open)}>{ui('Callback history')}</Button>
    {open&&<CallHistory key={id+':'+revision} id={id} revision={revision} active={active} desk={desk}/>}
  </div>;
}

function CallHistory({id,revision,active,desk}:{id:string;revision:number;active:boolean;desk?:Desk}){
  const ui=useUiTranslation(),[page,setPage]=useState<Page|null>(null),[outcome,setOutcome]=useState<BookingCallOutcome|''>('');
  const [called,setCalled]=useState(()=>localTime(new Date())),[day,setDay]=useState(''),[owner,setOwner]=useState('');
  const [busy,setBusy]=useState(false),[failed,setFailed]=useState(false),[saved,setSaved]=useState(false);
  const epoch=useRef(0),lock=useRef(false),retry=useRef({key:'',id:''});
  const scope=desk?{requestId:id,practiceId:desk.practiceId,clinicianId:desk.clinicianId}:{requestId:id};
  async function load(before?:number){
    const n=++epoch.current;setBusy(true);setFailed(false);
    const r=await apiPost<Page>(desk?'/front-desk/followups/history':'/clinical/connected/visit-booking/history',{...scope,before});
    if(n!==epoch.current)return;
    setBusy(false);
    if(r.error||!r.data){setPage(null);setFailed(true);return;}
    const data=r.data;setPage(old=>({...data,dialAttempts:before?old?.dialAttempts:data.dialAttempts,items:before?[...(old?.items??[]),...data.items]:data.items}));
    if(!before)setOwner(data.self??'');
  }
  useEffect(()=>{void load();return()=>{epoch.current+=1;}; // parent keys by identity, scope and booking revision
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);
  async function save(){
    if(!desk||!page||!outcome||lock.current)return;
    let calledAt:string;
    try{const [d,t]=called.split('T');calledAt=clinicAppointmentTime(new Date(d+'T12:00:00'),t).toISOString();}catch{setFailed(true);return;}
    const body={...scope,bookingRevision:revision,sequence:page.items[0]?.sequence??0,calledAt,outcome,
      ownerId:outcome==='declined'?null:owner,nextDay:outcome==='declined'?null:day,confirmed:true};
    const key=JSON.stringify(body);if(retry.current.key!==key)retry.current={key,id:crypto.randomUUID()};
    const n=++epoch.current;lock.current=true;setBusy(true);setFailed(false);setSaved(false);
    try{const r=await apiPost('/front-desk/followups/callback',{...body,mutationId:retry.current.id});
      if(n!==epoch.current)return;
      if(r.error||!r.data){setFailed(true);if([401,402,403,404,409].includes(r.error?.status??0))setPage(null);return;}
      setOutcome('');setDay('');setSaved(true);desk.refresh();await load();
    }finally{lock.current=false;if(n===epoch.current)setBusy(false);}
  }
  return <fieldset className="space-y-2 rounded border p-2" disabled={busy}><legend>{ui('Call attempts')}</legend>
    {busy&&<p role="status">{ui('Loading…')}</p>}
    {failed&&<p role="alert">{ui('Call details not confirmed. Check the dates and refresh before retrying.')}</p>}
    {saved&&<p role="status">{ui('Call recorded. Booking status unchanged.')}</p>}
    <Button type="button" variant="outline" onClick={()=>void load()}>{ui('Refresh history')}</Button>
    {page&&<>{!page.items.length&&<p>{ui('No calls recorded.')}</p>}
      {page.items.map((call,i)=><CallLine key={call.sequence} call={call} current={active&&i===0&&revision===call.bookingRevision}/>)}
      {page.before&&<Button type="button" onClick={()=>void load(page.before!)}>{ui('Earlier calls')}</Button>}
      {!!page.dialAttempts?.length&&<div><p>{ui('Recent dial attempts — not proof of contact')}</p>{page.dialAttempts.map(a=><p key={a.requestedAt}>{formatClinicTime(new Date(a.requestedAt),'yyyy-MM-dd HH:mm')} · {ui(a.state==='bridge_requested'?'Connection requested':a.state==='desk_requested'?'Clinic phone requested':'Initiation not confirmed')}</p>)}</div>}
      {active&&desk&&!(page.items[0]?.bookingRevision===revision&&page.items[0]?.outcome==='declined')&&<ClinicDial key={desk.practiceId+desk.clinicianId+id+revision} scope={{requestId:id,revision,practiceId:desk.practiceId,clinicianId:desk.clinicianId}}
        requested={at=>{setCalled(localTime(new Date(at)));void load();}}/>}
      {active&&desk&&<><label>{ui('Call time')} ({CLINIC_TIME_ZONE}) <input type="datetime-local" value={called} onChange={e=>setCalled(e.target.value)}/></label>
        <label>{ui('Call outcome')} <select value={outcome} onChange={e=>{setOutcome(e.target.value as BookingCallOutcome);setSaved(false);}}>
          <option value="">{ui('Choose an outcome')}</option>{(Object.keys(outcomes) as BookingCallOutcome[]).map(k=><option key={k} value={k}>{ui(outcomes[k])}</option>)}</select></label>
        {outcome&&outcome!=='declined'&&<><label>{ui('Next attempt')} <input type="date" min={clinicTodayDate()} value={day} onChange={e=>setDay(e.target.value)}/></label>
          <label>{ui('Responsible staff member')} <select value={owner} onChange={e=>setOwner(e.target.value)}>{page.members?.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label></>}
        <Button type="button" disabled={!called||!outcome||(outcome!=='declined'&&(!owner||day<clinicTodayDate()))} onClick={()=>void save()}>{ui('Record my call')}</Button></>}
    </>}
  </fieldset>;
}
