import {useCallback,useEffect,useRef,useState} from 'react';
import {useAuth} from '@/hooks/useAuth';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {apiPost} from '@/lib/api/client';
import type {ClinicProtocolSource} from '@/lib/api/database.types';
import {rankPassages} from '@/lib/clinicProtocolLookup';
import {guidanceTopics} from '@/lib/canadianGuidanceCatalog';
import {useGuidanceRegister} from '@/hooks/useGuidanceRegister';
import {lookupGuidance,type GuidanceResult} from '@/lib/canadianGuidance';
import {clinicTodayDate} from '@/lib/followUpDates';
import {GuidanceAnswer} from './GuidanceAnswer';
import {Button} from '@/components/ui/button';
type Clinic={id:string;name:string};
export function ClinicProtocolLookup({ontario=false}:{ontario?:boolean}){
  const {user}=useAuth();return user?<Lookup key={user.id} ontario={ontario}/>:null;
}
function Lookup({ontario}:{ontario:boolean}){
  const ui=useUiTranslation(),[clinics,setClinics]=useState<Clinic[]>([]),[clinic,setClinic]=useState(''),[question,setQuestion]=useState('');
  const [rows,setRows]=useState<ClinicProtocolSource[]>([]),[searched,setSearched]=useState(''),[selected,setSelected]=useState('');
  const [error,setError]=useState(false),[busy,setBusy]=useState(false),epoch=useRef(0),[reload,setReload]=useState(0);
  const [next,setNext]=useState<string|null>(null),lease=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const invalidate=useCallback(()=>{epoch.current++;clearTimeout(lease.current);},[]);
  const reset=useCallback(()=>{
    invalidate();setRows([]);setSearched('');setSelected('');setNext(null);setBusy(false);setError(false);
  },[invalidate]);
  useEffect(()=>{let live=true;void apiPost<Clinic[]>('/clinical/connected/guidance-demand/practices',{}).then(r=>{
    if(live){setClinics(r.data??[]);setError(!!r.error);if(r.data?.length===1)setClinic(r.data[0].id);}
  }).catch(()=>{if(live)setError(true);});return()=>{live=false;};},[reload]);
  useEffect(()=>{const hide=()=>{if(document.hidden)reset();};window.addEventListener('blur',reset);window.addEventListener('offline',reset);
    document.addEventListener('visibilitychange',hide);return()=>{invalidate();window.removeEventListener('blur',reset);window.removeEventListener('offline',reset);document.removeEventListener('visibilitychange',hide);};},[invalidate,reset]);
  async function lookup(after?:string){
    if(!clinic||!question.trim())return;
    if(!after)reset();const n=++epoch.current;setBusy(true);setError(false);
    try{
      const r=await apiPost<{sources:ClinicProtocolSource[];next:string|null}>('/clinical/connected/workbench-library/clinic-protocols',{practiceId:clinic,after});
      if(n!==epoch.current)return;if(!r.data||r.error){reset();setError(true);return;}
      setRows(old=>after?[...old,...r.data!.sources]:r.data!.sources);setSearched(question.trim());setNext(r.data.next);
      // Short lease; never extend old pages merely by appending another page.
      if(!after)lease.current=setTimeout(reset,60000);
    }catch{if(n===epoch.current){reset();setError(true);}}finally{if(n===epoch.current)setBusy(false);}
  }
  const matches=rankPassages(searched,rows),item=matches.find(x=>x.source.id===selected);
  return <div className="space-y-2"><p>{ui('Search current approved clinic protocols. Keep questions general; wording stays in this tab.')}</p>
    <label>{ui('Clinic')} <select value={clinic} onChange={e=>{reset();setClinic(e.target.value);}}><option value="">{ui('Select a clinic')}</option>{clinics.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
    <label>{ui('General protocol question')} <input maxLength={240} value={question} onChange={e=>{reset();setQuestion(e.target.value);}}/></label>
    <Button type="button" disabled={!clinic||!question.trim()||busy} onClick={()=>void lookup()}>{ui('Find protocol passages')}</Button>
    {busy&&<p role="status">{ui('Loading…')}</p>}{error&&<p role="alert">{ui('Protocols unavailable. No answer confirmed.')} <Button type="button" onClick={()=>{reset();setReload(n=>n+1);}}>{ui('Refresh')}</Button></p>}
    {searched&&!matches.length&&<p>{ui('No matching approved passage in the protocols checked.')}</p>}
    {matches.map(x=><Button type="button" variant="outline" key={x.source.id} onClick={()=>setSelected(x.source.id)}>{x.source.name} · {x.source.revision}</Button>)}
    {next&&<Button type="button" disabled={busy} onClick={()=>void lookup(next)}>{ui('Check more clinic protocols')}</Button>}
    {item&&<article key={item.source.id}><h4>{item.source.name}</h4><p>{ui('Clinic protocol passage — verify scope before use.')}</p>
      <blockquote translate="no" className="whitespace-pre-wrap">{item.text}</blockquote>
      <p><span translate="no">{item.source.province} · {item.source.owner} · {item.source.revision} · {item.source.published}</span> · {ui('Review by')}: {item.source.reviewBy}</p>
      <details><summary>{ui('Read the whole clinic protocol')}</summary><pre className="whitespace-pre-wrap" translate="no">{item.source.body}</pre></details>
      {/^https:\/\//.test(item.source.url)&&<a href={item.source.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{ui('Open original source')}</a>}
      {ontario && <ProvincialComparison/>}</article>}
  </div>;
}
function ProvincialComparison(){
  const ui=useUiTranslation(),register=useGuidanceRegister(true),[id,choose]=useState('');
  const [snapshot,set]=useState<{id:string;reg:typeof register;value:GuidanceResult;day:string}|null>(null),[difference,mark]=useState('');
  const topics=guidanceTopics.filter(t=>!t.withdrawn&&t.findings.some(f=>f.jurisdiction==='Ontario'));
  useEffect(()=>{let live=true;set(null);mark('');const t=guidanceTopics.find(x=>x.id===id);
    if(t&&register){const day=clinicTodayDate();void lookupGuidance(t.question,day,{releases:register.releases}).then(value=>{if(live)set({id,reg:register,value,day});});}
    return()=>{live=false;};},[id,register]);
  const result=register&&snapshot?.reg===register&&snapshot.id===id&&snapshot.day===clinicTodayDate()&&Date.now()<register.deadline?snapshot.value:null;
  return <section><label>{ui('Compare with an Ontario source if applicable')} <select value={id} onChange={e=>choose(e.target.value)}><option value="">{ui('Choose a source question')}</option>
    {topics.map(t=><option key={t.id} value={t.id}>{t.question}</option>)}</select></label>
    {result?.kind==='reviewed'?<><GuidanceAnswer result={result}/><label>{ui('My comparison for this session')} <select value={difference} onChange={e=>mark(e.target.value)}>
      <option value="">{ui('Not assessed')}</option><option value="different">{ui('Requirements differ')}</option>
      <option value="same">{ui('No difference identified by me')}</option><option value="unknown">{ui('Cannot determine')}</option></select></label></>:
      <p>{ui('No applicable provincial answer confirmed. Do not infer agreement.')}</p>}</section>;
}
