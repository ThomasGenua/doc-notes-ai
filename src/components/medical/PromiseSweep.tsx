import {useEffect,useRef,useState} from 'react';
import {useAuth} from '@/hooks/useAuth';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {apiPost} from '@/lib/api/client';
import type {PromiseCandidate,PromiseDisposition} from '@/lib/api/database.types';
import {clinicTodayDate} from '@/lib/followUpDates';
import {Button} from '@/components/ui/button';
type Page={items:PromiseCandidate[];scanned:number;next:string|null};
const base='/clinical/connected/promise-sweep/';
export function PromiseSweep({onOpenNote}:{onOpenNote:(id:string)=>void}){
  const {user}=useAuth();
  return user?<Sweep key={user.id} onOpenNote={onOpenNote}/>:null;
}
function Sweep({onOpenNote}:{onOpenNote:(id:string)=>void}){
  const ui=useUiTranslation(),[day,setDay]=useState(clinicTodayDate),[page,setPage]=useState<Page|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(false),epoch=useRef(0);
  useEffect(()=>()=>{epoch.current++;},[]);
  async function scan(after?:string){
    const n=++epoch.current;setBusy(true);setError(false);if(!after)setPage(null);
    try{
      const r=await apiPost<Page>(base+'list',{day,after});
      if(epoch.current!==n)return;
      if(r.error||!r.data){setError(true);return;}
      const data=r.data;
      setPage(old=>after&&old?{...data,scanned:old.scanned+data.scanned,items:[...old.items,...data.items]}:data);
    }catch{if(epoch.current===n)setError(true);}finally{if(epoch.current===n)setBusy(false);}
  }
  return <details className="space-y-2 rounded border p-3"><summary>{ui('Untracked promises in signed notes')}</summary>
    <p>{ui('Checks explicit English clinic promises only. Work outside GPTDoc and wording not recognized here may be missing.')}</p>
    <label>{ui('Date signed')} <input type="date" value={day} onChange={e=>{epoch.current++;setPage(null);setBusy(false);setError(false);setDay(e.target.value);}}/></label>{' '}
    <Button type="button" disabled={!day||busy} onClick={()=>void scan()}>{ui('Check signed notes')}</Button>
    {busy&&<p role="status">{ui('Loading…')}</p>}{error&&<p role="alert">{ui('Review unavailable. Refresh before relying on this list.')}</p>}
    {page&&<><p role="status">{ui('Signed notes checked')}: {page.scanned} · {ui('Possible untracked promises')}: {page.items.length}</p>
      {page.items.map(c=><PromiseRow key={c.noteId+c.version+c.key} c={c} onOpenNote={onOpenNote} done={()=>setPage(old=>old&&({...old,items:old.items.filter(x=>x!==c)}))}/>)}
      {page.next&&<Button type="button" disabled={busy} onClick={()=>void scan(page.next!)}>{ui('Check more signed notes')}</Button>}</>}
  </details>;
}
function PromiseRow({c,onOpenNote,done}:{c:PromiseCandidate;onOpenNote:(id:string)=>void;done:()=>void}){
  const ui=useUiTranslation(),[choice,setChoice]=useState<PromiseDisposition|''>(''),[target,setTarget]=useState('');
  const [options,setOptions]=useState<{id:string;title:string;status:string}[]>([]),[more,setMore]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(false);
  const alive=useRef(false),lock=useRef(false);useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  const scope={patientId:c.patientId,noteId:c.noteId,version:c.version,key:c.key};
  async function select(value:PromiseDisposition|''){
    setChoice(value);setTarget('');setError(false);setOptions([]);if(value!=='link')return;setBusy(true);
    try{const r=await apiPost<{tasks:typeof options;more:boolean}>(base+'options',scope);if(alive.current){setOptions(r.data?.tasks??[]);setMore(!!r.data?.more);setError(!!r.error);}}
    catch{if(alive.current)setError(true);}finally{if(alive.current)setBusy(false);}
  }
  async function save(){
    if(!choice||lock.current)return;lock.current=true;setBusy(true);
    try{const r=await apiPost<{saved:boolean}>(base+'resolve',{...scope,decision:choice,taskId:choice==='link'?target:null,confirmed:true});
      if(alive.current){if(r.error||!r.data?.saved)setError(true);else done();}}
    catch{if(alive.current)setError(true);}finally{lock.current=false;if(alive.current)setBusy(false);}
  }
  return <fieldset disabled={busy} className="space-y-2 border p-2"><legend translate="no">{c.patientName}</legend>
    <blockquote translate="no">{c.quote}</blockquote><p>{ui('No matching task confirmed in GPTDoc.')}</p>
    <Button type="button" variant="outline" onClick={()=>onOpenNote(c.noteId)}>{ui('Open the note')}</Button>{' '}
    <label>{ui('Review decision')} <select value={choice} onChange={e=>void select(e.target.value as typeof choice)}>
      <option value="">{ui('Choose an action')}</option><option value="create">{ui('Create a follow-up task assigned to me')}</option>
      <option value="link">{ui('Link an existing task')}</option><option value="elsewhere">{ui('Handled elsewhere')}</option>
      <option value="dismiss">{ui('Not a clinic promise')}</option></select></label>
    {choice==='link'&&<label>{ui('Task on this chart')} <select value={target} onChange={e=>setTarget(e.target.value)}>
      <option value="">{ui('Choose a task')}</option>{options.map(t=><option key={t.id} value={t.id}>{t.title} · {t.status}</option>)}</select>
      {more&&ui('Showing the newest 50 tasks.')}</label>}
    <Button type="button" disabled={!choice||(choice==='link'&&!target)} onClick={()=>void save()}>{ui('Confirm review decision')}</Button>
    {error&&<p role="alert">{ui('Review unavailable. Refresh before relying on this list.')}</p>}
  </fieldset>;
}
