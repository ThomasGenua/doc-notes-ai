import {useCallback,useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {apiPost} from '@/lib/api/client';
import type {BookingRoutineResult,ClinicBookingRoutine,RoutineFilter,RoutineWindow} from '@/lib/api/database.types';

const base='/clinical/connected/booking-routines/';
const windows:Record<RoutineWindow,string>={next_week:'Next calendar week',next_seven:'Next seven days',overdue:'Overdue'};
const filters:Record<RoutineFilter,string>={no_next:'Missing next contact',due_calls:'Callback due now',outstanding:'All outstanding requests',declined:'Declined — clinician review only'};
const errors={load:'Could not load routines.',save:'Routine not saved. Refresh and check the name and version.',
  broad:'Narrow the routine: more than 300 requests match.',stale:'Routine changed or unavailable. Refresh before running again.',
  retry:'Run not confirmed. Retry to check the same run.'};
type Draft=Pick<ClinicBookingRoutine,'id'|'version'|'name'|'window'|'filter'>;
const blank=():Draft=>({id:crypto.randomUUID(),version:0,name:'',window:'next_week',filter:'no_next'});
type Props={onOpenNote?:(id:string)=>void};

export function ClinicBookingRoutines({onOpenNote}:Props){
  const ui=useUiTranslation(),[open,setOpen]=useState(false);
  return <section className="space-y-3 rounded-lg border bg-card p-4">
    <Button variant="outline" type="button" aria-expanded={open} onClick={()=>setOpen(v=>!v)}>{ui('Saved follow-up routines')}</Button>
    {open&&<RoutineClinicPicker onOpenNote={onOpenNote}/>}
  </section>;
}
function RoutineClinicPicker({onOpenNote}:Props){
  const ui=useUiTranslation(),[clinics,setClinics]=useState<{id:string;name:string}[]|null>(null),[clinic,setClinic]=useState(''),[error,setError]=useState(false),[attempt,setAttempt]=useState(0);
  useEffect(()=>{let active=true;setError(false);setClinics(null);setClinic('');
    void apiPost<{id:string;name:string}[]>('/clinical/connected/guidance-demand/practices',{}).then(r=>{
      if(!active)return;if(r.error||!r.data){setError(true);return;}setClinics(r.data);if(r.data.length===1)setClinic(r.data[0].id);
    });return()=>{active=false;};},[attempt]);
  return <div className="space-y-2"><p>{ui('The clinic shares routine settings. Only your own eligible booking requests appear. Running a routine contacts nobody.')}</p>
    {error?<Button type="button" onClick={()=>setAttempt(v=>v+1)}>{ui('Retry')}</Button>:!clinics?<p role="status">{ui('Loading…')}</p>:clinics.length?
      <label>{ui('Clinic')} <select value={clinic} onChange={e=>setClinic(e.target.value)}><option value="">{ui('Choose a clinic')}</option>
        {clinics.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>:<p>{ui('No eligible clinic.')}</p>}
    {clinic&&<RoutineWorkspace key={clinic} practiceId={clinic} onOpenNote={onOpenNote}/>}
  </div>;
}

function RoutineWorkspace({practiceId,onOpenNote}:Props&{practiceId:string}){
  const ui=useUiTranslation(),[routines,setRoutines]=useState<ClinicBookingRoutine[]>([]),[edit,setEdit]=useState<Draft|null>(null);
  const [selected,select]=useState(''),[result,setResult]=useState<BookingRoutineResult|null>(null),[changesOnly,only]=useState(true);
  const [busy,setBusy]=useState(false),[error,setError]=useState<keyof typeof errors|''>(''),[mustRefresh,requireRefresh]=useState(false),[confirmed,confirm]=useState(false);
  const mounted=useRef(false),lock=useRef(false),token=useRef<{key:string;id:string}|null>(null);
  const load=useCallback(async()=>{
    setBusy(true);setError('');setResult(null);
    const r=await apiPost<{items:ClinicBookingRoutine[]}>(base+'list',{practiceId});
    if(!mounted.current)return;
    if(r.error||!r.data){setRoutines([]);select('');requireRefresh(true);setError('load');}
    else {const items=r.data.items;setRoutines(items);select(s=>items.some(t=>t.id===s)?s:items[0]?.id??'');requireRefresh(false);token.current=null;setEdit(null);confirm(false);}
    setBusy(false);
  },[practiceId]);
  useEffect(()=>{mounted.current=true;void load();return()=>{mounted.current=false;};},[load]);
  const current=routines.find(r=>r.id===selected);
  async function mutate(remove=false){
    if(!edit||!confirmed||lock.current||(!remove&&!edit.name.trim()))return;
    lock.current=true;setBusy(true);setError('');setResult(null);
    try{
      const r=await apiPost(base+(remove?'archive':'save'),remove?{practiceId,id:edit.id,version:edit.version,confirmed:true}:{...edit,name:edit.name.trim(),practiceId,confirmed:true});
      if(!mounted.current)return;
      if(r.error){setError('save');requireRefresh(true);return;}
      if(!remove)select(edit.id);await load();
    }finally{lock.current=false;if(mounted.current)setBusy(false);}
  }
  async function run(){
    if(!current||lock.current||mustRefresh)return;
    const {id,version,lastRun}=current,key=JSON.stringify([id,version,lastRun]);
    if(token.current?.key!==key)token.current={key,id:crypto.randomUUID()};
    lock.current=true;setBusy(true);setError('');setResult(null);
    try{
      const r=await apiPost<BookingRoutineResult>(base+'run',{practiceId,id,version,previousId:lastRun,runId:token.current.id});
      if(!mounted.current)return;
      if(r.error||!r.data){
        const refresh=!!r.error?.status&&r.error.status>=400&&r.error.status<500;
        if(refresh){token.current=null;requireRefresh(true);}
        setError(r.error?.message==='More than 300 matching requests. Narrow this routine; no comparison was saved.'?'broad':refresh?'stale':'retry');return;
      }
      const data=r.data;setResult(data);only(!data.first);token.current=null;
      setRoutines(all=>all.map(item=>item.id===id?{...item,lastRun:data.runId}:item));
    }finally{lock.current=false;if(mounted.current)setBusy(false);}
  }
  const begin=(d:Draft)=>{setEdit(d);confirm(false);setResult(null);setError('');};
  const groups=new Map<string,{name:string;items:BookingRoutineResult['items']}>();
  for(const item of result?.items??[]){
    if(changesOnly&&item.change==='same')continue;
    const key=item.ownerId??'unassigned';
    if(!groups.has(key))groups.set(key,{name:item.owner??ui('Unassigned'),items:[]});groups.get(key)!.items.push(item);
  }
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-2"><Button type="button" variant="outline" disabled={busy} onClick={()=>void load()}>{ui('Refresh')}</Button>
      <Button type="button" variant="outline" disabled={busy||mustRefresh} onClick={()=>begin(blank())}>{ui('New routine')}</Button></div>
    {busy&&<p role="status">{ui('Loading…')}</p>}{error&&<p role="alert">{ui(errors[error])}</p>}
    {!!routines.length&&<label>{ui('Saved routine')} <select disabled={busy} value={selected} onChange={e=>{select(e.target.value);setResult(null);setEdit(null);setError('');token.current=null;}}>
      {routines.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label>}
    {current&&!edit&&<div className="space-x-2"><p>{ui(windows[current.window])} · {ui(filters[current.filter])}</p>
      <Button type="button" disabled={busy||mustRefresh} onClick={()=>void run()}>{ui('Run routine')}</Button>
      {current.canEdit&&<Button type="button" variant="outline" disabled={busy||mustRefresh} onClick={()=>begin({id:current.id,version:current.version,name:current.name,window:current.window,filter:current.filter})}>{ui('Edit routine')}</Button>}</div>}
    {edit&&<form className="space-y-2" onSubmit={e=>{e.preventDefault();void mutate();}}>
      <label className="block">{ui('Routine name')} <input required maxLength={72} value={edit.name} onChange={e=>setEdit({...edit,name:e.target.value})}/></label>
      <label className="block">{ui('Booking due window')} <select value={edit.window} onChange={e=>setEdit({...edit,window:e.target.value as RoutineWindow})}>
        {(Object.keys(windows) as RoutineWindow[]).map(k=><option key={k} value={k}>{ui(windows[k])}</option>)}</select></label>
      <label className="block">{ui('Callback filter')} <select value={edit.filter} onChange={e=>setEdit({...edit,filter:e.target.value as RoutineFilter})}>
        {(Object.keys(filters) as RoutineFilter[]).map(k=><option key={k} value={k}>{ui(filters[k])}</option>)}</select></label>
      <label className="block"><input type="checkbox" checked={confirmed} onChange={e=>confirm(e.target.checked)}/> {ui('Share these settings only; the routine name contains no patient details.')}</label>
      <div className="flex gap-2"><Button type="submit" disabled={busy||mustRefresh||!confirmed||!edit.name.trim()}>{ui('Save')}</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={()=>setEdit(null)}>{ui('Cancel')}</Button>
        {edit.version>0&&<Button type="button" variant="outline" disabled={!confirmed||busy||mustRefresh} onClick={()=>{if(window.confirm(ui('Archive this routine for the clinic?')))void mutate(true);}}>{ui('Archive')}</Button>}</div>
    </form>}
    {result&&<div className="space-y-2" aria-live="polite"><p>{ui(result.first?'First run for these settings.':'Compared with your last run.')}</p>
      <p>{ui('No longer matches (not proof of booking)')}: {result.left}</p>
      <label><input type="checkbox" checked={changesOnly} onChange={e=>only(e.target.checked)}/> {ui('Show changes only')}</label>
      {!groups.size&&<p>{ui('No requests in this view.')}</p>}
      {[...groups].map(([key,group])=><section key={key}><h4 className="font-semibold">{group.name}</h4><ul>{group.items.map(item=><li key={item.id} className="border-t py-1">
        <span translate="no">{item.patientName}</span> · {ui('Due')}: {item.due} · {ui('Next attempt')}: {item.nextDay??'—'} · {ui(item.change==='new'?'New match':item.change==='changed'?'Changed':'Unchanged')}
        {onOpenNote&&<Button type="button" size="sm" variant="link" onClick={()=>onOpenNote(item.noteId)}>{ui('Open the note')}</Button>}</li>)}</ul></section>)}
    </div>}
  </div>;
}
