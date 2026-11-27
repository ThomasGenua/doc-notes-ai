import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {apiPost} from '@/lib/api/client';
import type {ClinicDialAttempt,ClinicDialPreview,ResultDialScope} from '@/lib/api/database.types';
export type DialScope={practiceId:string;clinicianId:string;requestId:string;revision:number};
export function ClinicDial({scope,requested,result=false}:{scope:DialScope|ResultDialScope;requested:(at:string)=>void;result?:boolean}){
  const ui=useUiTranslation(),[p,setP]=useState<ClinicDialPreview|null>(null),[checked,check]=useState(false);
  const [state,setState]=useState<'idle'|'busy'|'error'|'submitted'|'uncertain'>('idle');
  const alive=useRef(false),lock=useRef(false),attempt=useRef('');useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  async function preview(){
    if(lock.current)return;lock.current=true;setState('busy');setP(null);check(false);
    try{const r=await apiPost<ClinicDialPreview>(result?'/clinical/connected/result-dial/preview':'/front-desk/followups/dial-preview',scope);
      if(alive.current){setP(r.data??null);setState(r.error||!r.data?'error':'idle');}}
    catch{if(alive.current)setState('error');}finally{lock.current=false;}
  }
  async function call(){
    if(lock.current||!p?.enabled||!checked)return;lock.current=true;setState('busy');attempt.current||=crypto.randomUUID();
    try{const r=await apiPost<ClinicDialAttempt>(result?'/clinical/connected/result-dial/start':'/front-desk/followups/dial-start',{...scope,...(result?{attemptId:attempt.current}:{id:attempt.current}),contactHash:p.contactHash,confirmed:true});
      if(!alive.current)return;
      if(r.data?.requestedAt)requested(r.data.requestedAt);
      setState(r.error||!r.data||!['desk_requested','bridge_requested'].includes(r.data.state)?'uncertain':'submitted');
    }catch{if(alive.current)setState('uncertain');}finally{lock.current=false;}
  }
  return <div className="space-y-1 border p-2">
    {!p&&<Button type="button" variant="outline" disabled={state==='busy'} onClick={()=>void preview()}>{ui('Call from clinic number')}</Button>}
    {state==='error'&&<p role="alert">{ui('Callback details could not be verified. Check contact instructions and permission before calling.')}</p>}
    {p&&!p.enabled&&<p>{ui('Integrated calling is disabled for this clinic. Use the usual clinic phone.')}</p>}
    {p?.enabled&&(state==='idle'||state==='busy')&&<><p><span translate="no">{p.name}</span> · {ui('Date of birth')}: {p.birthDate} · {p.number} · {ui('Clinic caller ID')}: {p.from}</p>
      <label><input type="checkbox" checked={checked} disabled={state==='busy'} onChange={e=>check(e.target.checked)}/> {ui('I verified the patient, preferred number and permission to call.')}</label>
      <Button type="button" disabled={!checked||state==='busy'} onClick={()=>void call()}>{ui('Ring clinic phone first')}</Button></>}
    {state==='submitted'&&<p role="status">{ui('Answer the clinic phone and press 1 to connect. Record the actual outcome separately.')}</p>}
    {state==='uncertain'&&<p role="alert">{ui('Call not confirmed. Check the clinic phone and attempt history before another call.')}</p>}
  </div>;
}
