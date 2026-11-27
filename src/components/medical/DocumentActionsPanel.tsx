import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useUnsavedWork} from '@/hooks/useUnsavedWork';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
import {MedicationComparisonPanel} from './MedicationComparisonPanel';
import {DocumentMessageRelease} from './DocumentMessageRelease';
import {DocumentActionPackage} from './DocumentActionPackage';
import {RefillReview} from './RefillReview';
import {unsavedWork} from '@/lib/unsavedWork';
interface Action {id:string;kind:'task'|'message';title:string;text:string;quote:string;dueDate:string|null;decision:'pending'|'approve'|'reject'}
interface Review {id:string;source_hash:string;actions:Action[];state:string;version:number}
interface Prepared {source:{content:string;label:string};sourceHash:string;patient:{first_name:string;last_name:string;date_of_birth:string|null};draft:Review|null;history:Review[];duplicates:Array<{id:string;file_name:string}>}
export function DocumentActionsPanel({patientId,documentId}:{patientId:string;documentId:string}) {
  const ui=useUiTranslation(),client=useWorkflowClient(`${patientId}:${documentId}:actions`);
  const [data,setData]=useState<Prepared|null>(null),[reviewId,setReviewId]=useState<string>(()=>crypto.randomUUID()),[version,setVersion]=useState(0),[actions,setActions]=useState<Action[]>([]);
  const [dirty,setDirtyState]=useState(false),[patientConfirmed,setPatientConfirmed]=useState(false),[confirmed,setConfirmed]=useState(false),[notice,setNotice]=useState('');
  const [message,setMessage]=useState<{reviewId:string;actionId:string}|null>(null);
  const medicationSection=useRef<HTMLDetailsElement>(null);
  const dirtyRef=useRef(false),saving=useRef<Promise<boolean>|null>(null);
  const setDirty=(value:boolean)=>{dirtyRef.current=value;setDirtyState(value);};
  const abandoned=useRef(false),retry=useRef<{signature:string;id:string}|null>(null);
  const mutation=(body:unknown)=>{const signature=JSON.stringify(body);if(retry.current?.signature!==signature)retry.current={signature,id:crypto.randomUUID()};return retry.current.id;};
  async function load(){const result=await client.run<Prepared>('document-actions/prepare',{patientId,documentId});if(result&&!abandoned.current){setData(result);setActions(result.draft?.actions ?? []);setVersion(result.draft?.version ?? 0);setReviewId(result.draft?.id ?? crypto.randomUUID());setPatientConfirmed(false);setConfirmed(false);setDirty(false);}}
  function persist(action:'save'|'apply'|'dismiss'){
    if(saving.current)return saving.current;
    saving.current=persistOnce(action).finally(()=>{saving.current=null;});return saving.current;
  }
  async function persistOnce(action:'save'|'apply'|'dismiss'){
    if(!data||abandoned.current)return false;
    const body={id:reviewId,patientId,documentId,version,sourceHash:data.draft?.source_hash ?? data.sourceHash,actions,patientConfirmed,confirmed};
    const result=await client.run<{item:Review}>(`document-actions/${action}`,{...body,mutationId:mutation({action,...body})});
    if(!result||abandoned.current)return false;
    setVersion(result.item.version);setDirty(false);setConfirmed(false);
    if(action==='save')setData({...data,draft:result.item});else await load();
    setNotice(action==='apply'?'Review recorded. Approved tasks were created; message drafts remain unsent.':action==='dismiss'?'Draft dismissed; no actions were created.':'Document action draft saved.');
    return true;
  }
  useUnsavedWork(`document-actions:${patientId}:${documentId}`,{dirty:()=>dirtyRef.current&&!abandoned.current,save:()=>persist('save'),discard:async()=>{await saving.current;setDirty(false);},abandon:()=>{abandoned.current=true;client.invalidate();}});
  useEffect(()=>{void load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[patientId,documentId]);
  const edit=(index:number,change:Partial<Action>)=>{setActions(rows=>rows.map((row,i)=>i===index?{...row,...change,decision:change.decision ?? 'pending'}:row));setDirty(true);setConfirmed(false);setNotice('');};
  const stale=Boolean(data?.draft&&data.draft.source_hash!==data.sourceHash);
  return <section className="rounded border p-3 space-y-3" aria-label={ui('Document action review')}>
    <h3 className="font-medium">{ui('Document action review')}</h3>
    <p className="text-sm">{ui('Review proposed follow-up tasks and patient-message drafts. Nothing is sent, prescribed or marked completed. Chart medication changes have a separate approval below.')}</p>
    {data&&<>
      <p translate="no">{data.patient.first_name} {data.patient.last_name} · {data.patient.date_of_birth ?? ui('Date of birth not recorded')}</p>
      <details><summary>{ui('Reviewed source text')}</summary><pre className="max-h-80 overflow-auto whitespace-pre-wrap text-sm" translate="no">{data.source.content}</pre></details>
      <RefillReview patientId={patientId} sourceId={documentId} kind="document"/>
      <DocumentActionPackage key={`${patientId}:${documentId}:${data.sourceHash}:${data.history.length}`} patientId={patientId} documentId={documentId} onMessage={(reviewId,actionId)=>void unsavedWork.request(()=>setMessage({reviewId,actionId}))} onMedications={()=>{if(medicationSection.current){medicationSection.current.open=true;medicationSection.current.scrollIntoView({block:'center'});}}}/>
      {!!data.duplicates.length&&<div role="status"><p>{ui('Possible duplicate documents with identical reviewed pages on this chart. Check existing actions before continuing.')}</p><ul>{data.duplicates.map(row=><li key={row.id}>{row.file_name}</li>)}</ul></div>}
      {stale&&<p role="alert">{ui('This saved draft uses an older source. Dismiss it and review the current document before creating actions.')}</p>}
      <fieldset disabled={client.busy||stale} className="space-y-3">
        <Button variant="outline" disabled={actions.length>0} onClick={async()=>{const result=await client.run<{actions:Action[]}>('document-actions/suggest',{patientId,documentId,sourceHash:data.sourceHash});if(result){setActions(result.actions);setDirty(true);setConfirmed(false);setNotice(result.actions.length?'':'No supported actions were proposed. Manual review remains available.');}}}>{ui('Suggest documented actions')}</Button>
        {actions.map((item,index)=><fieldset className="rounded border p-3 space-y-2" key={item.id}>
          <legend>{ui('Proposed action {number}',{number:index+1})}</legend>
          <label className="block">{ui('Action type')}<select className="block border bg-background p-2" value={item.kind} onChange={e=>edit(index,{kind:e.target.value as Action['kind'],dueDate:null})}><option value="task">{ui('Follow-up task')}</option><option value="message">{ui('Unsent patient-message draft')}</option></select></label>
          <label className="block">{ui('Title')}<input className="block w-full border bg-background p-2" maxLength={200} value={item.title} onChange={e=>edit(index,{title:e.target.value})}/></label>
          <label className="block">{ui('Clinician-reviewed wording')}<textarea aria-label={ui('Clinician-reviewed wording')} className="block w-full border bg-background p-2" rows={3} maxLength={3000} value={item.text} onChange={e=>edit(index,{text:e.target.value})}/></label>
          <label className="block">{ui('Exact supporting passage from the reviewed document')}<textarea aria-label={ui('Exact supporting passage from the reviewed document')} className="block w-full border bg-background p-2" rows={2} maxLength={2500} value={item.quote} onChange={e=>edit(index,{quote:e.target.value})}/></label>
          {item.kind==='task'&&<label className="block">{ui('Action due date (blank means undated)')}<input type="date" className="block border bg-background p-2" value={item.dueDate ?? ''} onChange={e=>edit(index,{dueDate:e.target.value||null})}/></label>}
          <label className="block">{ui('Review decision')}<select className="block border bg-background p-2" value={item.decision} onChange={e=>edit(index,{decision:e.target.value as Action['decision']})}><option value="pending">{ui('Not reviewed')}</option><option value="approve">{ui('Approve this action')}</option><option value="reject">{ui('Reject this action')}</option></select></label>
          <Button variant="outline" onClick={()=>{setActions(actions.filter((_,i)=>i!==index));setDirty(true);setConfirmed(false);}}>{ui('Remove proposal')}</Button>
        </fieldset>)}
        <Button variant="outline" disabled={actions.length>=20} onClick={()=>{setActions([...actions,{id:crypto.randomUUID(),kind:'task',title:'',text:'',quote:'',dueDate:null,decision:'pending'}]);setDirty(true);setConfirmed(false);}}>{ui('Add clinician-entered action')}</Button>
        <label className="flex gap-2"><input type="checkbox" checked={patientConfirmed} onChange={e=>setPatientConfirmed(e.target.checked)}/>{ui('I checked the original document identifiers against this patient. An uncertain match must be resolved before continuing.')}</label>
        <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{ui('I reviewed every decision and due date. Create only approved tasks and retain approved messages as unsent drafts.')}</label>
        <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={!dirty} onClick={()=>void persist('save')}>{ui('Save action draft')}</Button><Button disabled={!patientConfirmed||!confirmed||!actions.length||actions.some(item=>item.decision==='pending')} onClick={()=>void persist('apply')}>{ui('Record reviewed actions')}</Button></div>
      </fieldset>
      {data.draft&&<Button variant="outline" disabled={client.busy} onClick={()=>{if(window.confirm(ui('Dismiss this draft without creating actions?')))void persist('dismiss');}}>{ui('Dismiss saved action draft')}</Button>}
      {!!data.history.length&&<details><summary>{ui('Previous document action reviews (latest 20)')}</summary>{data.history.map(row=><article className="border rounded p-2 space-y-1" key={row.id}><p>{ui(row.state==='applied'?'Review recorded':'Draft dismissed')} · v{row.version}</p>{row.actions.map(item=><div key={item.id}><p>{ui(item.kind==='task'?'Follow-up task':'Patient-message draft')} · {ui(item.decision==='approve'?'Approved':item.decision==='reject'?'Rejected':'Not reviewed')}</p><strong translate="no">{item.title}</strong><p className="whitespace-pre-wrap" translate="no">{item.text}</p></div>)}</article>)}</details>}
      <details ref={medicationSection}><summary>{ui('Review chart medication changes separately')}</summary><MedicationComparisonPanel key={`${patientId}:${documentId}`} patientId={patientId} documentId={documentId} documentLabel={data.source.label}/></details>
      <details><summary>{ui('Approved message drafts and delivery')}</summary>{data.history.filter(row=>row.state==='applied').flatMap(row=>row.actions.filter(item=>item.kind==='message'&&item.decision==='approve').map(item=><Button key={`${row.id}:${item.id}`} variant="outline" disabled={Boolean(message)} onClick={()=>setMessage({reviewId:row.id,actionId:item.id})}>{ui('Review message for portal')} · {item.title}</Button>))}</details>
      {message&&<><Button variant="outline" onClick={()=>void unsavedWork.request(()=>setMessage(null))}>{ui('Close message review')}</Button><DocumentMessageRelease key={`${message.reviewId}:${message.actionId}`} patientId={patientId} reviewId={message.reviewId} actionId={message.actionId}/></>}
    </>}
    {notice&&<p role="status">{ui(notice)}</p>}
    {client.error&&<p role="alert">{ui(client.error)}</p>}
    <Button variant="outline" disabled={client.busy} onClick={()=>{if(!dirty||window.confirm(ui('Reload and discard these unsaved changes?')))void load();}}>{ui('Reload action review')}</Button>
  </section>;
}
