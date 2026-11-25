import {lazy,Suspense,useRef,useState,useEffect} from 'react';
import {apiPost} from '@/lib/api/client';
import type {ExpectedNoteContext} from '@/lib/api/database.types';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {unsavedWork} from '@/lib/unsavedWork';
const Editor=lazy(()=>import('./ExpectedResultsPanel').then(m=>({default:m.ExpectedEditor})));
export function ChartExpectedTest({patientId,noteId,onChanged}:{patientId:string;noteId?:string;onChanged?:()=>void}){
  const ui=useUiTranslation(),[ctx,setCtx]=useState<ExpectedNoteContext|null>(null),[id,setId]=useState(''),[existing,setExisting]=useState(false);
  const [busy,setBusy]=useState(false),[failed,setFailed]=useState(false),seq=useRef(0);
  useEffect(()=>()=>{++seq.current;},[]);
  async function load(open:boolean){const n=++seq.current;setBusy(true);setFailed(false);
    const r=await apiPost<ExpectedNoteContext>('/clinical/connected/expected-results/context',{patientId,noteId});
    if(n!==seq.current)return;setBusy(false);if(r.error||!r.data||r.data.patient.id!==patientId){setFailed(true);setCtx(null);setId('');return;}
    setCtx(r.data);if(open&&!r.data.items.length){setExisting(false);setId(crypto.randomUUID());}}
  function select(value?:string){void unsavedWork.request(()=>{setExisting(!!value);setId(value??crypto.randomUUID());});}
  return <div className="space-y-2"><Button type="button" variant="outline" disabled={busy} onClick={()=>void load(!ctx)}>{ui(ctx?'Refresh tracked tests':'Track a test I ordered')}</Button>
    {busy&&<p role="status">{ui('Loading…')}</p>}{failed&&<p role="alert">{ui('Could not confirm the current chart.')}</p>}
    {ctx&&<><p translate="no">{ctx.patient.first_name} {ctx.patient.last_name} · {ctx.patient.date_of_birth}</p>
      {ctx.items.map(row=><div key={row.id}><span translate="no">{row.title} · {row.expectedOn}</span>{' '}
        <Button type="button" variant="outline" onClick={()=>select(row.id)}>{ui('Open expected result')}</Button></div>)}
      {(ctx.items.length>0||existing)&&<Button type="button" variant="outline" onClick={()=>select()}>{ui('Register another requested test')}</Button>}
      {id&&<Suspense fallback={<p>{ui('Loading…')}</p>}><Editor key={id} selection={{id,patientId,...(!existing?{patient:ctx.patient}:{}),...(noteId?{noteId}:{})}}
        onChanged={()=>{onChanged?.();void load(false);}}/></Suspense>}</>}
  </div>;
}
