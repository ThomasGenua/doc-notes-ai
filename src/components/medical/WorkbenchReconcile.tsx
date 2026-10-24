import {useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
interface Plan {version:number;previewHash:string;changes:{id:string;kind:string;status:string}[];affectedRowIds:string[];clearedDraftIds:string[]}
export function WorkbenchReconcile({patientId,id,identityHash,onDone}:{patientId:string;id:string;identityHash:string;onDone:()=>void}){
  const ui=useUiTranslation(),client=useWorkflowClient(`reconcile:${id}`),retry=useRef({signature:'',id:''});
  const [plan,setPlan]=useState<Plan|null>(null),[reason,setReason]=useState(''),[confirmed,setConfirmed]=useState(false);
  const scope={patientId,id,patientIdentityHash:identityHash};
  return <section className="space-y-2 rounded border p-3"><h4>{ui('Reconcile changed sources')}</h4>
    <p>{ui('Changed rows are removed; all free-text drafts, questions and approvals are cleared. If a source is unavailable, all copied rows and the title are cleared too. History is preserved with unavailable content withheld.')}</p>
    <Button variant="outline" disabled={client.busy} onClick={async()=>{setPlan(null);setConfirmed(false);const result=await client.run<Plan>('workbench-reconcile/preview',scope);if(result)setPlan(result);}}>{ui('Preview reconciliation')}</Button>
    {plan&&<><ul>{plan.changes.map(c=><li key={c.id} translate="no">{c.kind} · {c.id} · {c.status}</li>)}</ul>
      <p>{ui('Affected rows')}: {plan.affectedRowIds.length} · {ui('Linked drafts')}: {plan.clearedDraftIds.length}</p>
      <label>{ui('Reason')}<textarea className="block w-full border bg-background p-2" maxLength={1000} disabled={client.busy} value={reason} onChange={e=>{setReason(e.target.value);setConfirmed(false);}}/></label>
      <label className="block"><input type="checkbox" disabled={client.busy} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{ui('I reviewed this exact saved version and patient identity. Continue?')}</label>
      <Button disabled={!confirmed||reason.trim().length<5||client.busy||!plan.changes.length} onClick={async()=>{const body={...scope,version:plan.version,previewHash:plan.previewHash,reason,confirmed:true};const signature=JSON.stringify(body);if(retry.current.signature!==signature)retry.current={signature,id:crypto.randomUUID()};if(await client.run('workbench-reconcile/apply',{...body,mutationId:retry.current.id})){setPlan(null);onDone();}}}>{ui('Apply reconciliation')}</Button>
    </>}{client.error&&<p role="alert" lang="en">{client.error}</p>}
  </section>;
}
