import {useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
import {TaskLifecycleControls,type LifecycleTask} from './TaskLifecycleControls';
interface Package {checkedAt:string;sourceHash:string;truncated:boolean;tasks:Array<LifecycleTask&{source_current:boolean}>;messages:Array<{review_id:string;action_id:string;title:string;source_current:boolean;composer_saved:boolean;sent_at:string|null;read_at:string|null;replied_at:string|null}>;medication:{source_current:boolean;change_count:number;created_at:string}|null;draft:{count:number;source_current:boolean}|null}
export function DocumentActionPackage({patientId,documentId,onMessage,onMedications}:{patientId:string;documentId:string;onMessage:(reviewId:string,actionId:string)=>void;onMedications:()=>void}){
  const ui=useUiTranslation(),client=useWorkflowClient(`document-package:${patientId}:${documentId}`),[packet,setPacket]=useState<Package|null>(null);
  async function load(){setPacket(null);const data=await client.run<Package>('document-actions/package',{patientId,documentId});if(data)setPacket(data);}
  return <section className="rounded border p-3 space-y-3"><h4>{ui('Document action package')}</h4>
    <p>{ui('Source-linked tasks, medication reviews and message receipts in one place. A completed review is not proof that care or communication occurred.')}</p>
    <Button variant="outline" disabled={client.busy} onClick={()=>void load()}>{ui('Refresh action package')}</Button>
    {packet&&<><p>{ui('Status checked at {time}; refresh after changes.',{time:new Date(packet.checkedAt).toLocaleString()})}</p>
      {packet.truncated&&<p role="alert">{ui('Only the latest 100 items per category are shown. This is not a complete record.')}</p>}
      {packet.draft&&<p>{ui('Saved action draft awaiting review')} · {packet.draft.count} · {!packet.draft.source_current&&ui('Source changed')}</p>}
      <div className="space-y-2"><h5>{ui('Follow-up tasks')}</h5>{!packet.tasks.length&&<p>{ui('No linked follow-up tasks.')}</p>}{packet.tasks.map(task=><article key={task.id} className="rounded border p-2"><strong translate="no">{task.title}</strong><p>{task.status} · {task.due_date??'—'}</p>{!task.source_current&&<p role="alert">{ui('Source changed — review the current document before acting.')}</p>}<TaskLifecycleControls task={task} onChanged={()=>void load()} {...(!task.source_current?{allowedActions:['cancel'] as const}:{})}/></article>)}</div>
      <div className="space-y-2"><h5>{ui('Approved message drafts and delivery')}</h5>{!packet.messages.length&&<p>{ui('No approved patient-message drafts.')}</p>}{packet.messages.map(m=><article className="rounded border p-2" key={`${m.review_id}:${m.action_id}`}><strong translate="no">{m.title}</strong><p>{m.replied_at?ui('Reply recorded'):m.read_at?ui('Opening acknowledged'):m.sent_at?ui('Released to portal'):m.composer_saved?ui('Saved message draft'):ui('Unsent patient-message draft')}</p>{!m.source_current&&<p>{ui('Source changed')}</p>}<Button variant="outline" onClick={()=>onMessage(m.review_id,m.action_id)}>{ui('Review message for portal')}</Button></article>)}</div>
      <p>{packet.medication?ui(packet.medication.source_current?'Medication changes recorded against this source.':'A previous medication review used an older source.'):ui('No medication changes recorded. This does not mean no review is needed.')}</p>
      <Button variant="outline" onClick={onMedications}>{ui('Review chart medication changes separately')}</Button>
      <p>{ui('Portal release or opening does not prove reading, understanding or clinical follow-through.')}</p>
    </>}{client.error&&<p role="alert" lang="en">{client.error}</p>}
  </section>;
}
