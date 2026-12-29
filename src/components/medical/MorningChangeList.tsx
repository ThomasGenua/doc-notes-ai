import {PreVisitBrief} from './PreVisitBrief';
import {useCallback,useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {apiPost} from '@/lib/api/client';
import type {MorningCursor,MorningFact,MorningPage,MorningVisit} from '@/lib/api/database.types';
import {clinicDayRange,clinicToday,formatClinicTime} from '@/lib/clinicTime';
import {useUiTranslation} from '@/hooks/useUiTranslation';

const base='/clinical/connected/morning-list/';
const labels:Record<string,string>={reviewed:'Reviewed document',requested:'Follow-up not booked',rebook:'Follow-up needs rebooking',
  prescribed:'New prescription record',dose:'Dose or frequency change',task:'Overdue task',referral:'Missing referral report',abnormal:'Abnormal result',
  booked:'Follow-up booked',overdue:'Expected result overdue',awaiting:'Awaiting expected result'};
export function MorningChangeList({onOpenPatient}:{onOpenPatient?:(id:string)=>void}){
  const [open,setOpen]=useState(false);
  const ui=useUiTranslation(), [page,setPage]=useState<MorningPage|null>(null),[status,setStatus]=useState<'loading'|'ready'|'stale'|'failed'>('loading');
  const [source,setSource]=useState<{appointment:string;id:string;phase:'loading'|'ready'|'failed';text?:string}|null>(null);
  const epoch=useRef(0),detailEpoch=useRef(0),deadline=useRef(0);
  const invalidate=useCallback(()=>{epoch.current++;detailEpoch.current++;setSource(null);setPage(null);setStatus('stale');},[]);
  const load=useCallback(async(after?:MorningCursor)=>{
    const token=++epoch.current;detailEpoch.current++;setSource(null);setPage(null);setStatus('loading');
    const start=Date.now();
    try{const r=await apiPost<MorningPage>(base+'list',after?{after}:{});
      if(epoch.current!==token)return;
      if(r.error||!r.data||!Array.isArray(r.data.items))throw Error();
      deadline.current=Math.min(start+60_000,clinicDayRange(clinicToday()).end.getTime());
      if(document.hidden||Date.now()>=deadline.current){invalidate();return;}
      setPage(r.data);setStatus('ready');
    }catch{if(epoch.current===token)setStatus('failed');}
  },[invalidate]);
  // The same counters as everywhere else in this file, held for the cleanup: leaving bumps both, so a late answer is dropped.
  useEffect(()=>{const requests=epoch,details=detailEpoch;void load();return()=>{requests.current++;details.current++;};},[load]);
  useEffect(()=>{
    const check=()=>{if(document.hidden||Date.now()>=deadline.current)invalidate();};
    const visibility=()=>{if(document.hidden)invalidate();else if(page)check();};
    const timer=page?window.setTimeout(invalidate,Math.max(0,deadline.current-Date.now())):undefined;
    document.addEventListener('visibilitychange',visibility);if(page)window.addEventListener('focus',check);
    return()=>{window.clearTimeout(timer);document.removeEventListener('visibilitychange',visibility);window.removeEventListener('focus',check);};
  },[page,invalidate]);
  async function read(v:MorningVisit,f:MorningFact){
    if(!v.patientId||Date.now()>=deadline.current){invalidate();return;}
    const token=++detailEpoch.current;setSource({appointment:v.appointmentId,id:f.id,phase:'loading'});
    try{const r=await apiPost<{appointmentId:string;patientId:string;id:string;hash:string;text:string}>(base+'source',{
      appointmentId:v.appointmentId,patientId:v.patientId,kind:f.kind,id:f.id,hash:f.hash});
      if(token!==detailEpoch.current)return;
      if(Date.now()>=deadline.current){invalidate();return;}
      if(r.error||r.data?.appointmentId!==v.appointmentId||r.data.patientId!==v.patientId||r.data.id!==f.id||r.data.hash!==f.hash)throw Error();
      setSource({appointment:v.appointmentId,id:f.id,phase:'ready',text:r.data.text});
    }catch{if(token===detailEpoch.current)setSource({appointment:v.appointmentId,id:f.id,phase:'failed'});}
  }
  const withChanges=page?.items.filter(v=>v.facts.length).length;
  return <section className="rounded-lg border bg-card p-4 space-y-2">
    <Button type="button" variant="outline" aria-expanded={open} onClick={()=>{
      if(open)invalidate();
      else if(status!=='loading' && (!page||Date.now()>=deadline.current))void load();
      setOpen(!open);
    }}>{ui('Morning list: what changed?')}</Button>
    {!open&&page&&<span className="ml-2 text-xs">{ui('Visits with updates')} · {withChanges} / {page.items.length}{page.next?' +':''}</span>}
    {open&&<div className="space-y-3"><p>{ui('Your appointments today. Shows the latest new reviewed document, the next booking request and the earliest outstanding test. GPTDoc records only.')}</p>
    <p className="text-xs">{ui('Also shows the latest new or changed prescription since the prior visit and one open abnormal result, overdue task and missing referral report per chart.')}</p>
    {status==='loading'?<p role="status">{ui('Loading…')}</p>:<Button type="button" variant="outline" onClick={()=>void load()}>{ui('Refresh morning list')}</Button>}
    {status==='stale'&&<p role="status">{ui('Snapshot expired. Refresh before relying on it.')}</p>}
    {status==='failed'&&<p role="alert">{ui('Schedule information unavailable. No conclusion can be drawn.')}</p>}
    {page&&<><p className="text-xs">{ui('Checked at')} {formatClinicTime(new Date(page.checkedAt),'yyyy-MM-dd HH:mm zzz')}</p>
      {!page.items.length&&<p>{ui('No appointments on this page.')}</p>}
      <ol className="divide-y">{page.items.map(v=><li key={v.appointmentId} className="py-2">
        <div className="flex flex-wrap gap-2 items-baseline"><strong>{formatClinicTime(new Date(v.scheduledAt),'HH:mm')}{v.name&&<> · <span translate="no">{v.name}</span></>}</strong>
          {v.status==='unlinked'?ui('No linked chart'):v.status==='withheld'?ui('Chart details unavailable'):v.status==='no-prior'?ui('No prior completed visit for comparison'):
            v.comparison&&<small>{ui('Since')} {formatClinicTime(new Date(v.comparison),'yyyy-MM-dd')}</small>}
          {v.facts.map(f=><Button type="button" key={f.kind} variant="link" size="sm" className="h-auto whitespace-normal text-left" onClick={()=>void read(v,f)}>
            {ui(labels[f.state]??'Open current source')}: {f.kind!=='booking'&&<span translate="no">{f.label} · </span>}
            {f.kind==='booking'&&!f.bookedFor&&ui('window ends')+' '}{f.bookedFor?formatClinicTime(new Date(f.bookedFor),'yyyy-MM-dd HH:mm'):
              (f.kind==='document'||f.kind==='prescription')?formatClinicTime(new Date(f.date),'yyyy-MM-dd'):f.date}
          </Button>)}
          {!v.facts.length&&v.patientId&&<span>{ui('No matching items in these GPTDoc records.')}</span>}
          {v.patientId&&onOpenPatient&&<Button type="button" size="sm" variant="outline" onClick={()=>onOpenPatient(v.patientId!)}>{ui('Open chart')}</Button>}
        </div>
        {v.patientId&&status==='ready'&&<PreVisitBrief key={page.checkedAt+v.patientId} appointmentId={v.appointmentId} patientId={v.patientId}/>}
        {source?.appointment===v.appointmentId&&<div className="rounded border p-2">
          {source.phase==='loading'?<p role="status">{ui('Loading…')}</p>:source.phase==='failed'?<p role="alert">{ui('Current source unavailable or changed. Refresh the list.')}</p>:<pre className="whitespace-pre-wrap max-h-52 overflow-auto" translate="no">{source.text}</pre>}
          <Button type="button" size="sm" variant="ghost" onClick={()=>{detailEpoch.current++;setSource(null);}}>{ui('Close')}</Button>
        </div>}
      </li>)}</ol>
      {page.next&&<Button type="button" variant="outline" onClick={()=>void load(page.next!)}>{ui('Next appointments')}</Button>}
    </>}
  </div>}
  </section>;
}
