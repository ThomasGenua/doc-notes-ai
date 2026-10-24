import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useUnsavedWork} from '@/hooks/useUnsavedWork';
import {TaskLifecycleControls,type LifecycleTask} from './TaskLifecycleControls';
import {ResultCommunication} from './ResultCommunication';
interface Detail{source:{hash:string};sourceCurrent:boolean;sourceStamp:string|null;linkedTaskId:string|null;responseDraft:{body:string;version:number;source_hash:string}|null}
export function ResultNextActions({id,patientId,showLinkedTask=true}:{id:string;patientId:string;showLinkedTask?:boolean}){
  const ui=useUiTranslation(),client=useWorkflowClient(`result-actions:${id}`),[data,setData]=useState<Detail|null>(null),[draft,setDraft]=useState(''),[dirty,setDirty]=useState(false),[title,setTitle]=useState(''),[instructions,setInstructions]=useState(''),[due,setDue]=useState(''),[confirmed,setConfirmed]=useState(false),[task,setTask]=useState<(LifecycleTask&{source_current:boolean})|null>(null),[notice,setNotice]=useState('');
  const dirtyRef=useRef(false),taskDirty=useRef(false),abandoned=useRef(false),pending=useRef<Promise<boolean>|null>(null),retry=useRef({signature:'',id:''});
  function mutation(body:unknown){const signature=JSON.stringify(body);if(signature!==retry.current.signature)retry.current={signature,id:crypto.randomUUID()};return retry.current.id;}
  async function load(){const result=await client.run<Detail>('results/read',{id,patientId});if(!result||abandoned.current)return;setData(result);setDraft(result.responseDraft?.body??'');setDirty(false);dirtyRef.current=false;setConfirmed(false);if(result.linkedTaskId){const value=await client.run<{task:LifecycleTask&{source_current:boolean}}>('inbox/read-task',{id:result.linkedTaskId});if(value)setTask(value.task);}}
  async function write(){if(!data||abandoned.current)return false;const body={id,patientId,version:data.responseDraft?.version??0,sourceHash:data.source.hash,body:draft};const result=await client.run('results/save-response',{...body,mutationId:mutation(body)});if(!result||abandoned.current)return false;await load();setNotice(ui('Response draft saved. Nothing was sent or marked communicated.'));return true;}
  function save(){if(pending.current)return pending.current;pending.current=write().finally(()=>{pending.current=null;});return pending.current;}
  useUnsavedWork(`result-response:${id}`,{dirty:()=>!abandoned.current&&(dirtyRef.current||taskDirty.current||!!pending.current),save:async()=>{if(taskDirty.current){client.setError('Save or discard the linked-task instructions explicitly before leaving.');return false;}return save();},discard:async()=>{await pending.current;dirtyRef.current=false;taskDirty.current=false;setDirty(false);},abandon:()=>{abandoned.current=true;client.invalidate();}});
  useEffect(()=>{void load();
  // Keyed to tracked result; refresh is explicit so concurrent changes cannot erase wording.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);
  function changeTask(){taskDirty.current=true;setConfirmed(false);}
  return <section className="border rounded p-3 space-y-3" aria-label={ui('Result next actions')}>
    {data&&<><fieldset disabled={client.busy} className="space-y-2"><legend>{ui('Patient response draft')}</legend>
      <p>{ui('Saving does not send this draft. Use the separate reviewed-delivery controls below.')}</p>
      {(!data.sourceCurrent||(data.responseDraft&&data.responseDraft.source_hash!==data.source.hash))&&<p role="alert">{ui('The response draft needs review against the current report.')}</p>}
      <label className="block">{ui('Patient response draft')}<textarea className="w-full border bg-background p-2" rows={4} maxLength={3000} value={draft} onChange={e=>{setDraft(e.target.value);dirtyRef.current=true;setDirty(true);}}/></label>
      <Button disabled={!dirty||!data.sourceCurrent} onClick={()=>void save()}>{ui('Save response draft')}</Button>
    </fieldset>
    <ResultCommunication id={id} patientId={patientId} disabled={dirty||client.busy}/>
    {showLinkedTask&&(task?<><fieldset disabled={dirty||client.busy}><TaskLifecycleControls task={task} allowedActions={task.source_current?undefined:['cancel']} onChanged={()=>void load()}/></fieldset>{!task.source_current&&<p role="alert">{ui('Review and refresh the changed source before progressing this task.')}</p>}</>:!data.linkedTaskId&&data.sourceStamp&&<fieldset disabled={client.busy} className="space-y-2"><legend>{ui('Create a linked follow-up task')}</legend>
      <label className="block">{ui('Task title')}<input className="w-full border bg-background p-2" maxLength={180} value={title} onChange={e=>{setTitle(e.target.value);changeTask();}}/></label>
      <label className="block">{ui('Task instructions')}<textarea className="w-full border bg-background p-2" maxLength={3000} value={instructions} onChange={e=>{setInstructions(e.target.value);changeTask();}}/></label>
      <label className="block">{ui('Due date')}<input className="border bg-background p-2" type="date" value={due} onChange={e=>{setDue(e.target.value);changeTask();}}/></label>
      <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{ui('I reviewed the current source and these task instructions. Creating or refreshing a task does not complete the source workflow or share it with staff.')}</label>
      <Button disabled={!confirmed||!title.trim()||dirty} onClick={async()=>{const body={patientId,kind:'result',sourceId:id,sourceStamp:data.sourceStamp,title,instructions,dueDate:due||null,confirmed:true};const result=await client.run('inbox/link-task',{...body,id:mutation(body)});if(result){taskDirty.current=false;setTitle('');setInstructions('');setDue('');await load();}}}>{ui('Save linked task')}</Button>
    </fieldset>)}</>}
    <Button variant="outline" disabled={client.busy} onClick={()=>{if((!dirty&&!taskDirty.current)||window.confirm(ui('Reload and discard these unsaved changes?'))){taskDirty.current=false;setTitle('');setInstructions('');setDue('');void load();}}}>{ui('Reload')}</Button>
    {notice&&<p role="status">{notice}</p>}{client.error&&<p role="alert" lang="en">{client.error}</p>}
  </section>;
}
