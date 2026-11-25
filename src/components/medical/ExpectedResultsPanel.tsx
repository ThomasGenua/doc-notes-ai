import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useAuth} from '@/hooks/useAuth';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useUnsavedWork} from '@/hooks/useUnsavedWork';
import {unsavedWork} from '@/lib/unsavedWork';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
import {formatClinicTime} from '@/lib/clinicTime';
import {ReportCatalog,type ReportOption} from './ReportCatalog';
import {ResultFollowthroughPanel} from './ResultFollowthroughPanel';
import {ChartExpectedTest} from './ChartExpectedTest';
const clinicToday=()=>formatClinicTime(new Date(),'yyyy-MM-dd');
interface Patient{id:string;first_name:string;last_name:string;date_of_birth:string|null;identityHash:string}
interface Row{id:string;patient_id:string;title:string;requested_on:string;expected_on:string;state:string;plan:string;version:number;first_name?:string;last_name?:string;overdue?:boolean}
interface Detail{item:Row;patient:Patient;patientIdentityHash:string;history:Array<{id:string;details:{action:string;plan:string;contact:string};created_at:string}>;historyLimited:boolean;sources:Array<{id:string;kind:'lab'|'document';label:string}>;sourcesLimited:boolean}
export function ExpectedResultsPanel({patientId}:{patientId?:string}){const {user}=useAuth();return user?<ExpectedQueue key={`${user.id}:${patientId??'all'}`} patientId={patientId}/>:null;}
function ExpectedQueue({patientId}:{patientId?:string}){
  const ui=useUiTranslation(),client=useWorkflowClient(`expected:${patientId??'all'}`),[queue,setQueue]=useState<{items:Row[];nextCursor:{day:string;id:string}|null}|null>(null),[state,setState]=useState('awaiting'),[overdue,setOverdue]=useState(false),[query,setQuery]=useState(''),[patients,setPatients]=useState<Patient[]>([]),[limited,setLimited]=useState(false),[selected,setSelected]=useState<{id:string;patientId:string;patient?:Patient}|null>(null);
  async function load(cursor?:{day:string;id:string}){const result=await client.run<{items:Row[];nextCursor:{day:string;id:string}|null}>('expected-results/list',{patientId,state,overdueOnly:overdue,...(cursor?{cursor}:{})});if(result)setQueue(result);}
  return <section className="space-y-3" aria-label={ui('Expected results register')}>
    <p>{ui('Track tests already requested. A matched report is not clinical review or patient communication.')}</p>
    <select aria-label={ui('Expected result status')} className="border p-2 bg-background" value={state} onChange={e=>{setState(e.target.value);setQueue(null);}}><option value="awaiting">{ui('Awaiting result')}</option><option value="matched">{ui('Report matched')}</option><option value="cancelled">{ui('Cancelled')}</option></select>{' '}
    <label><input type="checkbox" checked={overdue} onChange={e=>{setOverdue(e.target.checked);setQueue(null);}}/>{ui('Overdue only')}</label>{' '}
    <Button disabled={client.busy} variant="outline" onClick={()=>void load()}>{ui('Refresh expected results')}</Button>
    {queue&&<><ul>{queue.items.map(row=><li key={row.id} className="border rounded p-2"><span translate="no">{row.first_name} {row.last_name} · {row.title} · {row.expected_on}</span> {row.overdue&&ui('Overdue')}{' '}<Button variant="outline" onClick={()=>void unsavedWork.request(()=>setSelected({id:row.id,patientId:row.patient_id}))}>{ui('Open expected result')}</Button></li>)}</ul>{!queue.items.length&&<p>{ui('No expected results on this page.')}</p>}{queue.nextCursor&&<Button onClick={()=>void load(queue.nextCursor!)}>{ui('Next page')}</Button>}</>}
    {patientId?<ChartExpectedTest key={patientId} patientId={patientId} onChanged={()=>void load()}/>:<details><summary>{ui('Register a requested test')}</summary><label>{ui('Search patient name or ISO birth date')}<input className="border p-2 bg-background" value={query} maxLength={100} onChange={e=>{setQuery(e.target.value);setPatients([]);}}/></label>{' '}
      <Button disabled={client.busy||query.trim().length<2} onClick={async()=>{const result=await client.run<{items:Patient[];limited:boolean}>('expected-results/patients',{query});if(result){setPatients(result.items.filter(p=>!patientId||p.id===patientId));setLimited(result.limited);}}}>{ui('Find patient candidates')}</Button>
      {limited&&<p>{ui('More matches exist. Refine the search before selecting a patient.')}</p>}
      {patients.map(p=><Button key={p.id} variant="outline" onClick={()=>void unsavedWork.request(()=>setSelected({id:crypto.randomUUID(),patientId:p.id,patient:p}))}><span translate="no">{p.first_name} {p.last_name} · {p.date_of_birth}</span></Button>)}
    </details>}
    {client.error&&<p role="alert" lang="en">{client.error}</p>}{selected&&<ExpectedEditor key={selected.id} selection={selected} onChanged={()=>void load()}/>}
  </section>;
}
export function ExpectedEditor({selection,onChanged}:{selection:{id:string;patientId:string;patient?:Patient;noteId?:string};onChanged:()=>void}){
  const ui=useUiTranslation(),client=useWorkflowClient(selection.id),[detail,setDetail]=useState<Detail|null>(null),[title,setTitle]=useState(''),[requested,setRequested]=useState(clinicToday()),[expected,setExpected]=useState(clinicToday()),[plan,setPlan]=useState(''),[contact,setContact]=useState(''),[selectedReport,setSelectedReport]=useState<ReportOption|null>(null),[source,setSource]=useState<{hash:string;text:string}|null>(null),[confirmed,setConfirmed]=useState(false),[dirty,setDirty]=useState(false),[notice,setNotice]=useState('');
  const [bridge,setBridge]=useState<{source:{hash:string;content:string};kind:'lab'|'document';sourceId:string;existingId:string|null}|null>(null),[tracked,setTracked]=useState<string|null>(null),[bridgeConfirmed,setBridgeConfirmed]=useState(false),startId=useRef(crypto.randomUUID());
  const dirtyRef=useRef(false),abandoned=useRef(false),pending=useRef<Promise<boolean>|null>(null),retry=useRef({signature:'',id:''});
  const patient=detail?.patient??selection.patient,identity=detail?.patientIdentityHash??selection.patient?.identityHash;
  const [ordered,setOrdered]=useState(false);
  function change(){dirtyRef.current=true;setDirty(true);setConfirmed(false);setOrdered(false);setNotice('');}
  async function load(){const result=await client.run<Detail>('expected-results/read',{id:selection.id,patientId:selection.patientId});if(result&&!abandoned.current){setDetail(result);setTitle(result.item.title);setRequested(result.item.requested_on);setExpected(result.item.expected_on);setPlan(result.item.plan);setContact('');setSelectedReport(null);setSource(null);setBridge(null);setTracked(null);setBridgeConfirmed(false);setConfirmed(false);dirtyRef.current=false;setDirty(false);}}
  async function write(action:string){if(!identity||abandoned.current)return false;
    const body={id:selection.id,patientId:selection.patientId,patientIdentityHash:identity,version:detail?.item.version??0,title,requestedOn:requested,expectedOn:expected,plan,contact,confirmed,...(action==='match'&&selectedReport&&source?{kind:selectedReport.kind,sourceId:selectedReport.id,sourceHash:source.hash}:{})};
    if(action==='create'&&selection.noteId&&!ordered)return false;
    const sourced={...body,...(action==='create'&&selection.noteId?{noteOrder:{noteId:selection.noteId,alreadyOrdered:ordered}}:{})};
    const signature=JSON.stringify({action,body:sourced});if(retry.current.signature!==signature)retry.current={signature,id:crypto.randomUUID()};
    const result=await client.run(`expected-results/${action}`,{...sourced,mutationId:retry.current.id});if(!result||abandoned.current)return false;await load();onChanged();setNotice(ui('Expected result updated. No order, message or clinical completion was recorded.'));return true;
  }
  function persist(action:string){if(pending.current)return pending.current;pending.current=write(action).finally(()=>{pending.current=null;});return pending.current;}
  // Saving an expectation is itself a clinical action: navigation may not attest for the clinician.
  useUnsavedWork(`expected:${selection.id}`,{dirty:()=>(dirtyRef.current||!!pending.current)&&!abandoned.current,save:async()=>{client.setError('Use the explicit confirmation and save controls before leaving.');return false;},discard:async()=>{await pending.current;dirtyRef.current=false;setDirty(false);},abandon:()=>{abandoned.current=true;client.invalidate();}});
  useEffect(()=>{if(!selection.patient)void load();else if(selection.noteId){setRequested('');setExpected('');}
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);
  const awaiting=!detail||detail.item.state==='awaiting';
  return <section className="border rounded p-3 space-y-3" aria-label={ui('Expected result workspace')}>
    {patient&&<p translate="no">{patient.first_name} {patient.last_name} · {patient.date_of_birth??ui('Date of birth not recorded')}</p>}
    <fieldset disabled={client.busy||!!tracked} className="space-y-2">
      <label className="block">{ui('Requested test')}<input className="border p-2 bg-background w-full" maxLength={200} value={title} onChange={e=>{setTitle(e.target.value);change();}}/></label>
      <label className="block">{ui('Request date')}<input className="border p-2 bg-background" type="date" value={requested} onChange={e=>{setRequested(e.target.value);change();}}/></label>
      <label className="block">{ui('Expected return date')}<input className="border p-2 bg-background" type="date" value={expected} onChange={e=>{setExpected(e.target.value);change();}}/></label>
      <label className="block">{ui('Follow-up plan or reason')}<textarea className="border p-2 bg-background w-full" maxLength={3000} value={plan} onChange={e=>{setPlan(e.target.value);change();}}/></label>
      {detail&&awaiting&&<><label className="block">{ui('Contact attempt and outcome')}<textarea className="border p-2 bg-background w-full" maxLength={2000} value={contact} onChange={e=>{setContact(e.target.value);change();}}/></label>
        <ReportCatalog key={`${selection.patientId}:${detail.item.version}`} patientId={selection.patientId} disabled={client.busy} onChange={report=>{setSelectedReport(report);setSource(null);setConfirmed(false);}}/>
        <Button variant="outline" disabled={!selectedReport} onClick={async()=>{const result=await client.run<{hash:string;text:string}>('expected-results/source',{patientId:selection.patientId,kind:selectedReport!.kind,sourceId:selectedReport!.id});if(result){setSource(result);setConfirmed(false);}}}>{ui('Review matching report')}</Button>{source&&<pre className="whitespace-pre-wrap max-h-60 overflow-auto" translate="no">{source.text}</pre>}
      </>}
      <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{ui('I verified the patient, dates and intended action.')}</label>
      {selection.noteId&&!detail&&<label className="block"><input type="checkbox" checked={ordered} onChange={e=>setOrdered(e.target.checked)}/> {ui('I already ordered this test. It was not merely considered.')}</label>}
      <Button disabled={!confirmed||!title.trim()||!requested||!expected||!awaiting||(!detail&&!!selection.noteId&&!ordered)} onClick={()=>void persist(detail?'update':'create')}>{ui('Save expected result')}</Button>{' '}
      {detail&&awaiting&&<><Button variant="outline" disabled={!confirmed||contact.trim().length<5} onClick={()=>void persist('contact')}>{ui('Record contact attempt')}</Button>{' '}<Button disabled={!confirmed||!source} onClick={()=>void persist('match')}>{ui('Match reviewed report')}</Button>{' '}<Button variant="outline" disabled={!confirmed||plan.trim().length<5} onClick={()=>void persist('cancel')}>{ui('Cancel expectation')}</Button></>}
      {detail&&!awaiting&&<Button disabled={!confirmed||plan.trim().length<5} onClick={()=>void persist('reopen')}>{ui('Reopen expectation')}</Button>}
    </fieldset>
    {detail?.item.state==='matched'&&<section className="border rounded p-3 space-y-2">
      <Button disabled={client.busy||dirty||!!tracked} variant="outline" onClick={async()=>{setBridge(null);setTracked(null);setBridgeConfirmed(false);const result=await client.run<NonNullable<typeof bridge>>('expected-results/prepare',{id:selection.id,patientId:selection.patientId,version:detail.item.version});if(result)setBridge(result);}}>{ui('Continue matched report review')}</Button>
      {bridge&&<><pre className="whitespace-pre-wrap max-h-60 overflow-auto" translate="no">{bridge.source.content}</pre><p>{ui('Opening or matching a report does not mark it reviewed or communicated.')}</p>
        {bridge.existingId?<Button onClick={()=>setTracked(bridge.existingId)}>{ui('Open existing result workflow')}</Button>:<><label className="flex gap-2"><input type="checkbox" checked={bridgeConfirmed} onChange={e=>setBridgeConfirmed(e.target.checked)}/>{ui('This source belongs to this patient and I want to track its follow-up.')}</label><Button disabled={!bridgeConfirmed||client.busy} onClick={async()=>{const body={id:startId.current,patientId:selection.patientId,version:0,kind:bridge.kind,sourceId:bridge.sourceId,sourceHash:bridge.source.hash,expectedId:selection.id,expectedVersion:detail.item.version,confirmed:true};const signature=JSON.stringify(body);if(retry.current.signature!==signature)retry.current={signature,id:crypto.randomUUID()};const result=await client.run<{item:{id:string}}>('results/start',{...body,mutationId:retry.current.id});if(result){setTracked(result.item.id);setBridge({...bridge,existingId:result.item.id});setBridgeConfirmed(false);onChanged();}}}>{ui('Add result to worklist')}</Button></>}
      </>}{tracked&&<><Button variant="outline" onClick={()=>void unsavedWork.request(()=>setTracked(null))}>{ui('Close action')}</Button><ResultFollowthroughPanel key={tracked} patientId={selection.patientId} initialId={tracked}/></>}</section>}
    {detail&&<details><summary>{ui('Expected result history')}</summary>{detail.historyLimited&&<p>{ui('Latest 100 events shown; complete history is retained for export.')}</p>}<ul>{detail.history.map(h=><li key={h.id}><time>{new Date(h.created_at).toLocaleString()}</time><p translate="no">{h.details.action} · {h.details.plan} · {h.details.contact}</p></li>)}</ul></details>}
    {notice&&<p role="status">{notice}</p>}{client.error&&<p role="alert" lang="en">{client.error}</p>}
    {detail&&<Button variant="outline" disabled={client.busy} onClick={()=>{if(tracked){void unsavedWork.request(()=>void load());return;}if(!dirty||window.confirm(ui('Reload and discard these unsaved changes?')))void load();}}>{ui('Reload')}</Button>}
  </section>;
}
