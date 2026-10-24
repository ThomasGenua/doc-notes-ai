import { useRef,useState } from 'react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { TeamHandoffPanel } from './TeamHandoffPanel';
import { coverageLabel } from '@/lib/continuityLabels';
interface Request {physician_id:string;owner_name:string;practice_name:string;starts_on:string;ends_on:string;version:number;response:string;enabled:boolean;expired:boolean}
export interface CoverageItem {kind:'task'|'result'|'referral';id:string;title:string;state:string;patient_id:string|null;due_date:string|null;handoff_id:string|null;assigned_to_backup:boolean;task_id:string|null;linked_task_id:string|null;link_id:string|null;source_stamp:string|null;source_changed:boolean;letter_id:string|null;overdue:boolean;first_name?:string;last_name?:string}
interface Checklist {coverage:{accepted:boolean;response:string;practice_id:string;backup_id:string;version:number}|null;items:CoverageItem[];nextCursor:{kind:CoverageItem['kind'];id:string}|null}
export function CoverageRequests({owner,onReviewSource}:{owner:string;onReviewSource?:(item:CoverageItem)=>void}){
  const ui=useUiTranslation(),client=useWorkflowClient(owner),retry=useRef<{key:string;id:string}|null>(null);
  const [requests,setRequests]=useState<Request[]>([]),[next,setNext]=useState<string|null>(null),[list,setList]=useState<Checklist|null>(null),[task,setTask]=useState<Checklist['items'][number]|null>(null);
  const [overdueOnly,setOverdueOnly]=useState(false);
  async function load(cursor?:string){const data=await client.run<{items:Request[]}>('coverage/list',{...(cursor?{cursor}:{})});if(data){setRequests(data.items.slice(0,20));setNext(data.items.length>20?data.items[19].physician_id:null);}}
  async function checklist(cursor?:Checklist['nextCursor']){const data=await client.run<Checklist>('coverage/checklist',{overdueOnly,...(cursor?{cursor}:{})});if(data){setList(data);setTask(null);}}
  return <details className="border rounded p-3 space-y-2"><summary>{ui('Coverage requests and checklist')}</summary>
    <p>{ui('Accepting coverage does not transfer charts, tasks or clinical responsibility. Each handoff must be assigned explicitly.')}</p>
    <Button disabled={client.busy} variant="outline" onClick={()=>void load()}>{ui('Requests assigned to me')}</Button>
    {requests.map(row=><article key={row.physician_id} className="border rounded p-2 space-y-2"><p translate="no">{row.owner_name} · {row.practice_name}</p><p>{row.starts_on} — {row.ends_on}</p><p>{coverageLabel(row.response,ui)}</p>
      {row.enabled&&!row.expired&&row.response==='requested'&&(['accepted','declined'] as const).map(decision=><Button key={decision} disabled={client.busy} variant="outline" onClick={async()=>{
        if(!window.confirm(ui('Confirm your response to this coverage request?')))return;
        const body={ownerId:row.physician_id,version:row.version,decision,confirmed:true},key=JSON.stringify(body);
        if(retry.current?.key!==key)retry.current={key,id:crypto.randomUUID()};
        if(await client.run('coverage/respond',{...body,mutationId:retry.current.id}))await load();
      }}>{ui(decision==='accepted'?'Accept coverage':'Decline coverage')}</Button>)}
    </article>)}
    {next&&<Button disabled={client.busy} variant="outline" onClick={()=>void load(next)}>{ui('Next page')}</Button>}
    <Button disabled={client.busy} variant="outline" onClick={()=>void checklist()}>{ui('My outstanding-work checklist')}</Button>
    <label><input type="checkbox" checked={overdueOnly} onChange={e=>{setOverdueOnly(e.target.checked);setList(null);setTask(null);}}/> {ui('Overdue only')}</label>
    {list&&<section className="space-y-2"><p>{ui(list.coverage?.accepted?'Coverage accepted; review every handoff below.':'No current accepted coverage. Work remains your responsibility.')}</p>
      <p>{ui('Open tracked results, referrals and tasks in this app. External records and untracked results are not included. A linked task appears once; completing it does not close its source.')}</p>
      {!list.items.length&&<p>{ui('No matching work on this page.')}</p>}
      {list.items.map(row=><article className="border rounded p-2" key={`${row.kind}:${row.id}`}><h4 translate="no">{row.title}</h4><p translate="no">{row.first_name} {row.last_name}</p>
        <p>{ui({task:'Tasks',result:'Results',referral:'Referrals'}[row.kind])}{row.due_date&&` · ${row.due_date}`}</p>
        <p>{ui(row.assigned_to_backup&&list.coverage?.accepted?'Assigned to backup — completion still pending':'Not covered by the accepted backup')}</p>
        {row.overdue&&<p role="status">{ui('Overdue — review the source and arrange follow-up explicitly. No notification has been sent.')}</p>}
        {row.kind!=='task'&&<Button disabled={client.busy} variant="outline" onClick={()=>onReviewSource?.(row)}>{ui('Review source and linked task')}</Button>}
        {row.source_changed&&<p>{ui('Review and refresh the changed source before progressing this task.')}</p>}
        {row.task_id&&<Button disabled={client.busy||!list.coverage?.accepted||row.source_changed} variant="outline" onClick={()=>setTask(row)}>{ui('Review and assign this handoff')}</Button>}
        {!row.task_id&&<p>{ui(row.linked_task_id?'The linked task is closed. Review the unresolved source in the clinic inbox.':'Review this source and create a linked task before assigning a handoff.')}</p>}
      </article>)}
      {list.nextCursor&&<Button variant="outline" disabled={client.busy} onClick={()=>void checklist(list.nextCursor!)}>{ui('Next page')}</Button>}
      {task?.task_id&&list.coverage?.accepted&&<TeamHandoffPanel key={task.task_id} initialTaskId={task.task_id} initialHandoffId={task.handoff_id??undefined} coverage={{practiceId:list.coverage.practice_id,assigneeId:list.coverage.backup_id,version:list.coverage.version}}/>}
    </section>}{client.error&&<p role="alert">{client.error}</p>}
  </details>;
}
