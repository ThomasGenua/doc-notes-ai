import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useAuth} from '@/hooks/useAuth';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useUnsavedWork} from '@/hooks/useUnsavedWork';
import {unsavedWork} from '@/lib/unsavedWork';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
import {RefillReview} from './RefillReview';
type State='needs_action'|'waiting_patient'|'resolved';
interface Row{id:string;patient_id:string;subject:string;first_name:string;last_name:string;unread:number;state:State;last_activity:string;follow_up_on:string|null;follow_up_due:boolean;waiting_too_long:boolean}
type Cursor={at:string;id:string};
interface Message{id:string;sender_type:string;subject:string;content:string;is_read:boolean;created_at:string}
interface Detail{id:string;patient:{first_name:string;last_name:string;date_of_birth:string|null};patientIdentityHash:string;state:State;version:number;threadHash:string;draft:string;outcome:string;accounts:Array<{id:string;email:string}>;accountsHash:string;replyTo:string|null;messages:Message[];older:{at:string;id:string}|null}
export function PatientConversationInbox(){const {user}=useAuth();return user?<ConversationQueue key={user.id}/>:null;}
function ConversationQueue(){
  const ui=useUiTranslation(),client=useWorkflowClient('conversation-queue'),[state,setState]=useState('needs_action'),[queue,setQueue]=useState<{items:Row[];nextCursor:Cursor|null}|null>(null),[selected,setSelected]=useState<Row|null>(null),[query,setQuery]=useState(''),[dueOnly,setDueOnly]=useState(false),[waitingOnly,setWaitingOnly]=useState(false);
  async function load(cursor?:Cursor){setQueue(null);const result=await client.run<{items:Row[];nextCursor:Cursor|null}>('conversations/list',{state,query,dueOnly,waitingOnly,...(cursor?{cursor}:{})});if(result)setQueue(result);}
  return <details className="rounded border p-4 space-y-3"><summary>{ui('Patient conversation inbox')}</summary>
    <p>{ui('Reading is not resolution. New patient replies return the conversation to your action queue.')}</p>
    <fieldset disabled={client.busy} className="flex flex-wrap gap-3">
      <label>{ui('Search conversations')}<input className="border bg-background p-2" value={query} maxLength={100} onChange={e=>{setQuery(e.target.value);setQueue(null);}}/></label>
      <label><input type="checkbox" checked={dueOnly} onChange={e=>{setDueOnly(e.target.checked);setQueue(null);}}/>{ui('Follow-up due')}</label>
      <label><input type="checkbox" checked={waitingOnly} onChange={e=>{setWaitingOnly(e.target.checked);setQueue(null);}}/>{ui('Waiting over seven days')}</label>
    </fieldset><p>{ui('Newest activity first. Search covers patient names, subjects and message text.')}</p>
    <label>{ui('Conversation status')}<select className="border p-2 bg-background" value={state} onChange={e=>{setState(e.target.value);setQueue(null);}}>{(['needs_action','waiting_patient','resolved'] as const).map(value=><option key={value} value={value}>{ui(value==='needs_action'?'Needs action':value==='resolved'?'Resolved':'Waiting for patient')}</option>)}<option value="all">{ui('All')}</option></select></label>
    <Button variant="outline" disabled={client.busy} onClick={()=>void load()}>{ui('Refresh conversations')}</Button>
    {queue&&<><ul>{queue.items.map(row=><li className="border rounded p-2" key={row.id}><span translate="no">{row.first_name} {row.last_name} · {row.subject}</span> · {ui(row.state==='needs_action'?'Needs action':row.state==='resolved'?'Resolved':'Waiting for patient')} · {ui('Unread')}: {row.unread} · {row.last_activity&&new Date(row.last_activity).toLocaleString()}{' '}{row.follow_up_on&&<span>{ui('Follow-up due')}: {row.follow_up_on}</span>}{row.follow_up_due&&<span> · {ui('Due')}</span>}{row.waiting_too_long&&<span> · {ui('Waiting over seven days')}</span>}{' '}<Button variant="outline" onClick={()=>void unsavedWork.request(()=>setSelected(row))}>{ui('Open conversation')}</Button></li>)}</ul>{!queue.items.length&&<p>{ui('No conversations on this page.')}</p>}{queue.nextCursor&&<Button disabled={client.busy} onClick={()=>void load(queue.nextCursor!)}>{ui('Next page')}</Button>}</>}
    {client.error&&<p role="alert" lang="en">{client.error}</p>}
    {selected&&<ConversationEditor key={selected.id} row={selected} onChanged={()=>void load()}/>}
  </details>;
}
export function ConversationEditor({row,onChanged}:{row:Pick<Row,'id'|'patient_id'>;onChanged:()=>void}){
  const ui=useUiTranslation(),client=useWorkflowClient(row.id),[data,setData]=useState<Detail|null>(null),[draft,setDraft]=useState(''),[state,setState]=useState<State>('needs_action'),[outcome,setOutcome]=useState(''),[confirmed,setConfirmed]=useState(false),[dirty,setDirty]=useState(false),[notice,setNotice]=useState('');
  const dirtyRef=useRef(false),abandoned=useRef(false),pending=useRef<Promise<boolean>|null>(null),retry=useRef({signature:'',id:''});
  const [followUp,setFollowUp]=useState('');
  async function load(before?:Detail['older']){const result=await client.run<Detail & {draftState:State;draftFollowUpOn:string|null}>('conversations/read',{id:row.id,patientId:row.patient_id,...(before?{before}:{})});if(result&&!abandoned.current){setData(result);setDraft(result.draft);setState(result.draftState??result.state);setOutcome(result.outcome);setFollowUp(result.draftFollowUpOn??'');setConfirmed(false);dirtyRef.current=false;setDirty(false);}}
  function changed(){dirtyRef.current=true;setDirty(true);setConfirmed(false);setNotice('');}
  async function write(action:'save'|'send'|'status'){
    if(!data||abandoned.current)return false;
    const body={id:row.id,patientId:row.patient_id,version:data.version,threadHash:data.threadHash,patientIdentityHash:data.patientIdentityHash,accountsHash:data.accountsHash,draft,state,outcome,followUpOn:followUp||null,confirmed};
    const signature=JSON.stringify({action,body});if(retry.current.signature!==signature)retry.current={signature,id:crypto.randomUUID()};
    const result=await client.run(`conversations/${action}`,{...body,mutationId:retry.current.id});if(!result||abandoned.current)return false;
    await load();onChanged();setNotice(action==='save'?ui('Reply draft saved; nothing was sent.'):action==='send'?ui('Reply sent to the patient portal.'):ui('Conversation status recorded.'));return true;
  }
  function persist(action:'save'|'send'|'status'){if(pending.current)return pending.current;pending.current=write(action).finally(()=>{pending.current=null;});return pending.current;}
  useUnsavedWork(`conversation:${row.id}`,{dirty:()=>(dirtyRef.current||!!pending.current)&&!abandoned.current,save:()=>persist('save'),discard:async()=>{await pending.current;dirtyRef.current=false;setDirty(false);},abandon:()=>{abandoned.current=true;client.invalidate();}});
  useEffect(()=>{void load();/* editor is keyed to the thread */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);
  return <section className="border rounded p-3 space-y-3" aria-label={ui('Conversation workspace')}>
    {data&&<><h3 translate="no">{data.patient.first_name} {data.patient.last_name} · {data.patient.date_of_birth??ui('Date of birth not recorded')}</h3>
      <p>{ui(data.state==='needs_action'?'Needs action':data.state==='resolved'?'Resolved':'Waiting for patient')}</p><ul className="space-y-2">{data.messages.map(m=><li key={m.id} className="border rounded p-2"><p>{ui(m.sender_type==='patient'?'Patient':'Clinician')} · {new Date(m.created_at).toLocaleString()} · {m.is_read?ui('Read'):ui('Unread')}</p><strong translate="no">{m.subject}</strong><p className="whitespace-pre-wrap" translate="no">{m.content}</p></li>)}</ul>
      {data.messages.filter(m=>m.sender_type==='patient'&&m.id===row.id&&/^Refill Request:/i.test(m.subject)).map(m=><RefillReview key={m.id} kind="portal" patientId={row.patient_id} sourceId={m.id}/>)}
      <Button variant="outline" disabled={client.busy||dirty||!data.messages.some(m=>m.sender_type==='patient'&&!m.is_read)} onClick={async()=>{const messages=data.messages.filter(m=>m.sender_type==='patient'&&!m.is_read).map(m=>m.id);if(await client.run('conversations/mark-read',{id:row.id,patientId:row.patient_id,messages})){await load();onChanged();}}}>{ui('Mark displayed patient messages read')}</Button>
      {data.older&&<Button variant="outline" disabled={dirty||client.busy} onClick={()=>void load(data.older)}>{ui('Older messages')}</Button>}
      <fieldset disabled={client.busy} className="space-y-2">
        <label className="block">{ui('Reply draft')}<textarea className="border p-2 w-full bg-background" value={draft} maxLength={3000} rows={5} onChange={e=>{setDraft(e.target.value);changed();}}/></label>
        <p>{ui('Portal recipients')}</p><ul>{data.accounts.map(a=><li key={a.id} translate="no">{a.email}</li>)}</ul>
        <label className="block">{ui('Conversation status')}<select aria-label={ui('Conversation status')} className="border p-2 bg-background" value={state} onChange={e=>{setState(e.target.value as State);changed();}}>{(['needs_action','waiting_patient','resolved'] as const).map(value=><option key={value} value={value}>{ui(value==='needs_action'?'Needs action':value==='resolved'?'Resolved':'Waiting for patient')}</option>)}</select></label>
        <label className="block">{ui('Disposition or next action')}<textarea className="border p-2 w-full bg-background" maxLength={2000} value={outcome} onChange={e=>{setOutcome(e.target.value);changed();}}/></label>
        <label className="block">{ui('Follow-up due date')}<input type="date" className="border bg-background p-2" value={followUp} onChange={e=>{setFollowUp(e.target.value);changed();}}/></label>
        <p>{ui('A saved draft does not activate its follow-up date. Record the status or send the reviewed reply to apply it.')}</p>
        <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{ui('I verified the patient, recipients, wording and intended action.')}</label>
        <Button variant="outline" disabled={!dirty} onClick={()=>void persist('save')}>{ui('Save reply draft')}</Button>{' '}
        <Button disabled={!confirmed||!draft.trim()||!data.replyTo||!data.accounts.length} onClick={()=>void persist('send')}>{ui('Send reviewed reply')}</Button>{' '}
        <Button variant="outline" disabled={!confirmed||(state==='resolved'&&outcome.trim().length<5)} onClick={()=>void persist('status')}>{ui('Record conversation status')}</Button>
      </fieldset></>}
    {notice&&<p role="status">{notice}</p>}{client.error&&<p role="alert" lang="en">{client.error}</p>}
    <Button disabled={client.busy} variant="outline" onClick={()=>{if(!dirty||window.confirm(ui('Reload and discard these unsaved changes?')))void load();}}>{ui('Reload conversation')}</Button>
  </section>;
}
