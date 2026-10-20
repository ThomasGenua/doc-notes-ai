import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useUnsavedWork} from '@/hooks/useUnsavedWork';
import {useAuth} from '@/hooks/useAuth';
import {unsavedWork} from '@/lib/unsavedWork';
type Check={state:'open'|'done'|'not_required';outcome:string};
interface Detail{patient:{first_name:string;last_name:string;date_of_birth:string|null};patientIdentityHash:string;correction:{reason:string;created_at:string;impact:Record<string,Array<{id:string;title?:string}>>};keys:string[];work:{state:'open'|'resolved';due_on:string|null;notes:string;checks:Record<string,Check>;version:number};history:Array<{id:string;created_at:string;details:{state:string;notes:string;checks:Record<string,Check>}}> ;older:{at:string;id:string}|null}
interface Row{id:string;patient_id:string;first_name:string;last_name:string;state:string;due_on:string|null}
const labels:Record<string,string>={tasks:'Tasks',messages:'Patient messages',briefs:'Visit briefs',expectedResults:'Expected results register',careCases:'Clinical workspaces',results:'Results',external_copies:'External copies',disclosure:'Disclosure review',correct_filing:'Correct filing'};
export function CorrectionResolutionPanel(){const {user}=useAuth();return user?<CorrectionQueue key={user.id}/>:null;}
function CorrectionQueue(){
  const ui=useUiTranslation(),client=useWorkflowClient('corrections'),[state,setState]=useState('open'),[page,setPage]=useState<{items:Row[];nextCursor:string|null}|null>(null),[selected,setSelected]=useState<Row|null>(null);
  async function load(cursor?:string){setPage(null);const result=await client.run<NonNullable<typeof page>>('filing-resolution/list',{state,...(cursor?{cursor}:{})});if(result)setPage(result);}
  return <details className="rounded border p-4 space-y-3"><summary>{ui('Correction resolution')}</summary>
    <label>{ui('Status')}<select className="border bg-background p-2" value={state} disabled={client.busy} onChange={e=>{setState(e.target.value);setPage(null);}}><option value="open">{ui('Open')}</option><option value="resolved">{ui('Resolved')}</option></select></label>{' '}<Button disabled={client.busy} variant="outline" onClick={()=>void load()}>{ui('Refresh corrections')}</Button>
    {page&&<ul>{page.items.map(r=><li key={r.id} className="border p-2"><span translate="no">{r.first_name} {r.last_name} · {r.due_on}</span>{' '}<Button variant="outline" onClick={()=>void unsavedWork.request(()=>setSelected(r))}>{ui('Open correction')}</Button></li>)}</ul>}{page&&!page.items.length&&<p>{ui('No corrections on this page.')}</p>}{page?.nextCursor&&<Button disabled={client.busy} onClick={()=>void load(page.nextCursor!)}>{ui('Next page')}</Button>}
    {selected&&<CorrectionEditor key={selected.id} id={selected.id} patientId={selected.patient_id} onChanged={()=>void load()}/>}{client.error&&<p role="alert" lang="en">{client.error}</p>}
  </details>;
}
export function CorrectionEditor({id,patientId,onChanged}:{id:string;patientId:string;onChanged:()=>void}){
  const ui=useUiTranslation(),client=useWorkflowClient(`correction:${id}`),[data,setData]=useState<Detail|null>(null),[checks,setChecks]=useState<Record<string,Check>>({}),[notes,setNotes]=useState(''),[due,setDue]=useState(''),[state,setState]=useState<'open'|'resolved'>('open'),[confirmed,setConfirmed]=useState(false),[dirty,setDirty]=useState(false),[notice,setNotice]=useState('');
  const dirtyRef=useRef(false),abandoned=useRef(false),pending=useRef<Promise<boolean>|null>(null),retry=useRef({signature:'',id:''});
  function changed(){setDirty(true);dirtyRef.current=true;setConfirmed(false);setNotice('');}
  async function load(before?:Detail['older']){const result=await client.run<Detail>('filing-resolution/read',{id,patientId,...(before?{before}:{})});if(result&&!abandoned.current){setData(result);setChecks(result.work.checks);setNotes(result.work.notes);setDue(result.work.due_on??'');setState(result.work.state);setConfirmed(false);setDirty(false);dirtyRef.current=false;}}
  async function write(){if(!data||abandoned.current)return false;const body={id,patientId,patientIdentityHash:data.patientIdentityHash,version:data.work.version,state,dueOn:due||null,notes,checks,confirmed};const signature=JSON.stringify(body);if(signature!==retry.current.signature)retry.current={signature,id:crypto.randomUUID()};const result=await client.run('filing-resolution/save',{...body,mutationId:retry.current.id});if(!result||abandoned.current)return false;await load();onChanged();setNotice(ui('Reconciliation recorded. Linked work and external copies were not changed.'));return true;}
  function save(){if(pending.current)return pending.current;pending.current=write().finally(()=>{pending.current=null;});return pending.current;}
  useUnsavedWork(`correction-resolution:${id}`,{dirty:()=>!abandoned.current&&(dirtyRef.current||!!pending.current),save:async()=>{client.setError('Use the explicit confirmation and save controls before leaving.');return false;},discard:async()=>{await pending.current;dirtyRef.current=false;setDirty(false);},abandon:()=>{abandoned.current=true;client.invalidate();}});
  useEffect(()=>{void load();
  // Keyed to the correction.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);
  return <section className="rounded border p-3 space-y-3" aria-label={ui('Correction resolution workspace')}>
    <p>{ui('Restricted reconciliation record. Record actual outcomes; do not copy another patient’s information here. External exports cannot be recalled automatically.')}</p>
    {data&&<><p translate="no">{data.patient.first_name} {data.patient.last_name} · {data.patient.date_of_birth}</p><p translate="no">{data.correction.reason}</p><time>{new Date(data.correction.created_at).toLocaleString()}</time>
      <fieldset disabled={client.busy} className="space-y-3">
        {data.keys.map(key=>{const [kind,recordId]=key.split(':'),value=checks[key]??{state:'open',outcome:''},title=data.correction.impact[kind]?.find(r=>r.id===recordId)?.title;return <fieldset key={key} className="border p-2 space-y-2"><legend>{ui(labels[kind])}{recordId&&<span translate="no"> · {title??recordId}</span>}</legend>
          <label>{ui('Reconciliation status')}<select className="border bg-background p-2" value={value.state} onChange={e=>{setChecks({...checks,[key]:{...value,state:e.target.value as Check['state']}});changed();}}><option value="open">{ui('Open')}</option><option value="done">{ui('Done')}</option><option value="not_required">{ui('Not required')}</option></select></label>
          <label className="block">{ui('Actual outcome or reason')}<textarea className="border bg-background p-2 w-full" maxLength={1000} value={value.outcome} onChange={e=>{setChecks({...checks,[key]:{...value,outcome:e.target.value}});changed();}}/></label>
        </fieldset>;})}
        <label className="block">{ui('Overall reconciliation outcome')}<textarea className="border bg-background p-2 w-full" maxLength={3000} value={notes} onChange={e=>{setNotes(e.target.value);changed();}}/></label>
        <label>{ui('Due date')}<input type="date" className="border bg-background p-2" value={due} onChange={e=>{setDue(e.target.value);changed();}}/></label>
        <label>{ui('Status')}<select className="border bg-background p-2" value={state} onChange={e=>{setState(e.target.value as typeof state);changed();}}><option value="open">{ui('Open')}</option><option value="resolved">{ui('Resolved')}</option></select></label>
        <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{ui('I verified the patient and the reconciliation outcomes actually performed.')}</label>
        <Button disabled={!dirty||!confirmed} onClick={()=>void save()}>{ui('Save reconciliation')}</Button>
      </fieldset>
      <details><summary>{ui('Reconciliation history')}</summary>{data.history.map(event=><article key={event.id} className="border p-2"><time>{new Date(event.created_at).toLocaleString()}</time><p translate="no">{event.details.state} · {event.details.notes}</p>{Object.entries(event.details.checks).map(([key,value])=><p key={key} translate="no">{key} · {value.state} · {value.outcome}</p>)}</article>)}{data.older&&<Button disabled={dirty||client.busy} onClick={()=>void load(data.older)}>{ui('Older history')}</Button>}</details>
    </>}
    <Button variant="outline" disabled={client.busy} onClick={()=>{if(!dirty||window.confirm(ui('Reload and discard these unsaved changes?')))void load();}}>{ui('Reload')}</Button>{notice&&<p role="status">{notice}</p>}{client.error&&<p role="alert" lang="en">{client.error}</p>}
  </section>;
}
