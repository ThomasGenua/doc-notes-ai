import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useUnsavedWork} from '@/hooks/useUnsavedWork';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
interface Prepared{document:{id:string;patient_id:string;file_name:string;page_numbers:number[]};patient:{first_name:string;last_name:string;date_of_birth:string|null};patientIdentityHash:string;impactHash:string;impact:{tasks:Array<{id:string;title:string}>;messages:Array<{id:string}>;briefs:Array<{id:string}>;expectedResults:Array<{id:string;title:string}>;careCases?:Array<{id:string}>;results?:Array<{id:string}>}}
export function FilingCorrection({documentId,onWithdrawn}:{documentId:string;onWithdrawn:()=>void}){
  const ui=useUiTranslation(),client=useWorkflowClient(`correction:${documentId}`),[data,setData]=useState<Prepared|null>(null),[reason,setReason]=useState(''),[confirmed,setConfirmed]=useState(false),[impactReviewed,setImpactReviewed]=useState(false),[done,setDone]=useState(false);
  const abandoned=useRef(false),retry=useRef({signature:'',id:''});
  useUnsavedWork(`correction:${documentId}`,{dirty:()=>!done&&!abandoned.current&&(!!reason||client.busy),save:async()=>{client.setError('Confirm or discard the correction explicitly before leaving.');return false;},discard:async()=>{setReason('');setConfirmed(false);setImpactReviewed(false);},abandon:()=>{abandoned.current=true;client.invalidate();}});
  async function load(){const result=await client.run<Prepared>('filing-corrections/prepare',{documentId});if(result){setData(result);setConfirmed(false);setImpactReviewed(false);}}
  useEffect(()=>{void load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[documentId]);
  async function withdraw(){if(!data)return;const body={documentId,patientId:data.document.patient_id,patientIdentityHash:data.patientIdentityHash,impactHash:data.impactHash,reason,confirmed,impactReviewed};const signature=JSON.stringify(body);if(retry.current.signature!==signature)retry.current={signature,id:crypto.randomUUID()};
    if(await client.run('filing-corrections/withdraw',{...body,mutationId:retry.current.id})&&!abandoned.current){setDone(true);onWithdrawn();}}
  return <section className="border border-destructive rounded p-3 space-y-2" aria-label={ui('Correct a document filing')}>
    <h4>{ui('Correct a document filing')}</h4><p>{ui('Withdraw the incorrect chart copy, retain restricted history, then verify and file again from the original intake. Nothing is moved automatically.')}</p>
    <p>{ui('Previously downloaded or externally copied material cannot be recalled. Review disclosures and any derived notes or forms separately.')}</p>
    {data&&!done&&<fieldset disabled={client.busy} className="space-y-2"><p translate="no">{data.patient.first_name} {data.patient.last_name} · {data.patient.date_of_birth} · {data.document.file_name}</p>
      <p>{ui('Linked tasks')}: {data.impact.tasks.length} · {ui('Portal messages')}: {data.impact.messages.length} · {ui('Pre-visit briefs')}: {data.impact.briefs.length}</p>
      <ul>{data.impact.tasks.map(task=><li key={task.id} translate="no">{task.title}</li>)}</ul>
      <p>{ui('Expected results to reopen')}: {data.impact.expectedResults.length}</p>
      <p>{ui('Clinical workspaces')}: {data.impact.careCases?.length ?? 0}</p>
      <p>{ui('Results')}: {data.impact.results?.length ?? 0}</p>
      <ul>{data.impact.expectedResults.map(result=><li key={result.id} translate="no">{result.title}</li>)}</ul>
      <label className="block">{ui('Correction reason')}<textarea className="border p-2 bg-background w-full" maxLength={2000} value={reason} onChange={e=>{setReason(e.target.value);setConfirmed(false);setImpactReviewed(false);}}/></label>
      <p>{ui('Do not put another patient’s identifying details in the correction reason.')}</p>
      <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{ui('I verified this is an incorrect filing on the displayed chart.')}</label>
      <label className="flex gap-2"><input type="checkbox" checked={impactReviewed} onChange={e=>setImpactReviewed(e.target.checked)}/>{ui('I reviewed the affected work and will reconcile downstream disclosures and records.')}</label>
      <Button variant="destructive" disabled={!confirmed||!impactReviewed||reason.trim().length<5} onClick={()=>void withdraw()}>{ui('Withdraw incorrect filing')}</Button>
    </fieldset>}
    {done&&<p role="status">{ui('Copy withdrawn. Reopen the original intake to verify and file the correct pages.')}</p>}{client.error&&<p role="alert" lang="en">{client.error}</p>}
    {!done&&<Button variant="outline" disabled={client.busy} onClick={()=>void load()}>{ui('Reload correction impact')}</Button>}
  </section>;
}
