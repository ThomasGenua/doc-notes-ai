import { useRef,useState } from 'react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { TeamHandoffPanel } from './TeamHandoffPanel';
import { coverageLabel } from '@/lib/continuityLabels';
interface Request {physician_id:string;owner_name:string;practice_name:string;starts_on:string;ends_on:string;version:number;response:string;enabled:boolean;expired:boolean}
interface Checklist {coverage:{accepted:boolean;response:string;practice_id:string;backup_id:string;version:number}|null;items:Array<{id:string;title:string;due_date:string|null;handoff_id:string|null;assigned_to_backup:boolean}>;nextCursor:string|null}
export function CoverageRequests({owner}:{owner:string}){
  const ui=useUiTranslation(),client=useWorkflowClient(owner),retry=useRef<{key:string;id:string}|null>(null);
  const [requests,setRequests]=useState<Request[]>([]),[next,setNext]=useState<string|null>(null),[list,setList]=useState<Checklist|null>(null),[task,setTask]=useState<Checklist['items'][number]|null>(null);
  async function load(cursor?:string){const data=await client.run<{items:Request[]}>('coverage/list',{...(cursor?{cursor}:{})});if(data){setRequests(data.items.slice(0,20));setNext(data.items.length>20?data.items[19].physician_id:null);}}
  async function checklist(cursor?:string){const data=await client.run<Checklist>('coverage/checklist',{...(cursor?{cursor}:{})});if(data){setList(data);setTask(null);}}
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
    {list&&<section className="space-y-2"><p>{ui(list.coverage?.accepted?'Coverage accepted; review every handoff below.':'No current accepted coverage. Work remains your responsibility.')}</p>
      <p>{ui('This checklist covers open tasks in this app, not all external results or referrals. Review the clinic inbox as well.')}</p>
      {list.items.map(row=><article className="border rounded p-2" key={row.id}><h4 translate="no">{row.title}</h4><p>{row.due_date} · {ui(row.assigned_to_backup&&list.coverage?.accepted?'Assigned to backup — completion still pending':'Not covered by the accepted backup')}</p>
        <Button disabled={client.busy||!list.coverage?.accepted} variant="outline" onClick={()=>setTask(row)}>{ui('Review and assign this handoff')}</Button></article>)}
      {list.nextCursor&&<Button variant="outline" disabled={client.busy} onClick={()=>void checklist(list.nextCursor!)}>{ui('Next page')}</Button>}
      {task&&list.coverage?.accepted&&<TeamHandoffPanel key={task.id} initialTaskId={task.id} initialHandoffId={task.handoff_id??undefined} coverage={{practiceId:list.coverage.practice_id,assigneeId:list.coverage.backup_id,version:list.coverage.version}}/>}
    </section>}{client.error&&<p role="alert">{client.error}</p>}
  </details>;
}
