import {useEffect,useRef,useState} from 'react';
import {apiPost} from '@/lib/api/client';
import type {CoverageWorksheetSnapshot} from '@/lib/api/database.types';
import type {PriorRx} from '@/lib/coveragePaperwork';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
export type ResumedWorksheet={version:number;draft:CoverageWorksheetSnapshot;current:PriorRx[];changed:boolean};
const base='/clinical/connected/coverage-paperwork/draft-';
export function ChartWorksheetDraft({patientId,din,snapshot,onResume}:{patientId:string;din:string;snapshot:CoverageWorksheetSnapshot;onResume:(r:ResumedWorksheet)=>void}){
  const ui=useUiTranslation(),[version,setVersion]=useState(0),[seen,setSeen]=useState(false),[remote,setRemote]=useState(0);
  const [busy,setBusy]=useState(false),[failure,setFailure]=useState(false),[saved,setSaved]=useState('');
  const seq=useRef(0),lock=useRef(false),retry=useRef({key:'',id:''}),current=useRef(snapshot);
  current.current=snapshot;
  useEffect(()=>()=>{++seq.current;},[]);
  async function run(action:'status'|'load'|'save'){
    if(lock.current)return;
    if(action==='load'&&!window.confirm(ui('Resume the saved worksheet? This replaces the worksheet currently on screen.')))return;
    const n=++seq.current,start=JSON.stringify(snapshot);lock.current=true;setBusy(true);setFailure(false);
    try{
      const scope={patientId,din};
      if(action==='status'){const r=await apiPost<{version:number}>(base+'status',scope);if(!r.data||r.error)throw Error();if(n===seq.current){setRemote(r.data.version);setSeen(true);}return;}
      if(action==='load'){const r=await apiPost<ResumedWorksheet>(base+'load',scope);if(!r.data||r.error)throw Error();
        if(n===seq.current){if(start!==JSON.stringify(current.current))throw Error();setVersion(r.data.version);setRemote(r.data.version);setSaved('');onResume(r.data);}return;}
      const key=JSON.stringify([scope,version,snapshot]);if(retry.current.key!==key)retry.current={key,id:crypto.randomUUID()};
      const r=await apiPost<{version:number}>(base+'save',{...scope,version,mutationId:retry.current.id,draft:snapshot,confirmed:true});
      if(!r.data||r.error)throw Error();if(n===seq.current){setSeen(true);setVersion(r.data.version);setRemote(r.data.version);setSaved(start);}
    }catch{if(n===seq.current)setFailure(true);}finally{lock.current=false;if(n===seq.current)setBusy(false);}
  }
  return <fieldset disabled={busy} className="space-y-2 rounded border p-2"><legend>{ui('Chart worksheet draft')}</legend>
    {!seen||failure?<Button type="button" variant="outline" onClick={()=>void run('status')}>{ui('Check for a saved worksheet')}</Button>:null}
    {seen&&remote>0&&<Button type="button" variant="outline" onClick={()=>void run('load')}>{ui('Resume saved worksheet')}</Button>}
    {(!seen||remote===version)&&<Button type="button" onClick={()=>void run('save')}>{ui('Save draft to this chart')}</Button>}
    {saved===JSON.stringify(snapshot)&&<p role="status">{ui('Draft saved to this chart. Not submitted.')}</p>}
    {saved&&saved!==JSON.stringify(snapshot)&&<p role="status">{ui('Unsaved changes')}</p>}
    {failure&&<p role="alert">{ui('Draft not confirmed. Check for another saved version or changed chart sources.')}</p>}
    {busy&&<p role="status">{ui('Loading…')}</p>}
  </fieldset>;
}
