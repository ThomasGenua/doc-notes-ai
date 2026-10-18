import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useUnsavedWork} from '@/hooks/useUnsavedWork';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
interface Release {message_id:string;subject:string;content:string;sent_at:string;read_at:string|null;replied_at:string|null}
interface Prepared {patient:{first_name:string;last_name:string;date_of_birth:string|null};patientIdentityHash:string;portalAccountIds:string[];portalAccounts:Array<{id:string;email:string}>;portalAccessHash:string;draft:{title:string;text:string};composer:{subject:string;content:string;version:number}|null;sourceHash:string;sourceCurrent:boolean;release:Release|null}
export function DocumentMessageRelease({patientId,reviewId,actionId}:{patientId:string;reviewId:string;actionId:string}){
  const ui=useUiTranslation(),client=useWorkflowClient(`${patientId}:${reviewId}:${actionId}:message`);
  const [data,setData]=useState<Prepared|null>(null),[subject,setSubject]=useState(''),[content,setContent]=useState(''),[version,setVersion]=useState(0),[recipient,setRecipient]=useState(false),[confirmed,setConfirmed]=useState(false),[dirty,setDirty]=useState(false),[notice,setNotice]=useState('');
  const dirtyRef=useRef(false),abandoned=useRef(false),pending=useRef<Promise<boolean>|null>(null),retry=useRef<{signature:string;id:string}|null>(null);
  function changed(){dirtyRef.current=true;setDirty(true);setConfirmed(false);setNotice('');}
  async function load(){const result=await client.run<Prepared>('document-messages/prepare',{patientId,reviewId,actionId});if(result&&!abandoned.current){setData(result);setSubject(result.composer?.subject??result.draft.title);setContent(result.composer?.content??result.draft.text);setVersion(result.composer?.version??0);setRecipient(false);setConfirmed(false);dirtyRef.current=false;setDirty(false);}}
  async function write(action:'save'|'send'){
    if(!data||abandoned.current)return false;
    const body={patientId,reviewId,actionId,version,sourceHash:data.sourceHash,patientIdentityHash:data.patientIdentityHash,portalAccountIds:data.portalAccountIds,portalAccessHash:data.portalAccessHash,subject,content,recipientConfirmed:recipient,contentConfirmed:confirmed};
    const signature=JSON.stringify({action,body});if(retry.current?.signature!==signature)retry.current={signature,id:crypto.randomUUID()};
    const result=await client.run<{version?:number;release?:Release}>(`document-messages/${action}`,{...body,mutationId:retry.current.id});
    if(!result||abandoned.current)return false;dirtyRef.current=false;setDirty(false);setConfirmed(false);
    if(result.release)setData({...data,release:result.release});else setVersion(result.version!);
    setNotice(action==='save'?ui('Message draft saved; nothing was sent.'):ui('Message sent to the patient portal. Clinical follow-up remains open.'));return true;
  }
  function persist(action:'save'|'send'){if(pending.current)return pending.current;pending.current=write(action).finally(()=>{pending.current=null;});return pending.current;}
  useUnsavedWork(`message-release:${reviewId}:${actionId}`,{dirty:()=>(dirtyRef.current||!!pending.current)&&!abandoned.current,save:()=>persist('save'),discard:async()=>{await pending.current;dirtyRef.current=false;setDirty(false);},abandon:()=>{abandoned.current=true;client.invalidate();}});
  useEffect(()=>{void load();/* mounted with a source-specific key */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[patientId,reviewId,actionId]);
  return <section className="border rounded p-3 space-y-3" aria-label={ui('Patient message release')}>
    <h4>{ui('Patient message release')}</h4>
    {data&&<>
      <p translate="no">{data.patient.first_name} {data.patient.last_name} · {data.patient.date_of_birth??ui('Date of birth not recorded')}</p>
      {data.release?<div className="space-y-2">
        <p>{ui('Sent to portal')} · {new Date(data.release.sent_at).toLocaleString()}</p>
        <p>{data.release.read_at?`${ui('Opened by recipient')} · ${new Date(data.release.read_at).toLocaleString()}`:ui('No read receipt recorded')}</p>
        <p>{data.release.replied_at?`${ui('Patient replied')} · ${new Date(data.release.replied_at).toLocaleString()}`:ui('No linked reply recorded')}</p>
        <strong translate="no">{data.release.subject}</strong><p className="whitespace-pre-wrap" translate="no">{data.release.content}</p>
        <p>{ui('A read receipt does not establish understanding or complete clinical follow-up. Check the portal inbox for replies.')}</p>
      </div>:<>
        {!data.sourceCurrent&&<p role="alert">{ui('Source changed or unavailable. Sending is blocked; review the current document.')}</p>}
        {!data.portalAccountIds.length&&<p role="alert">{ui('No active patient portal account. Save the draft; nothing can be sent.')}</p>}
        <p>{ui('This message will be visible to the active portal accounts linked to this patient. No email, SMS or attachment is sent.')}</p>
        <ul>{data.portalAccounts.map(account=><li key={account.id} translate="no">{account.email}</li>)}</ul>
        <fieldset disabled={client.busy} className="space-y-2">
          <label className="block">{ui('Message subject')}<input className="block border p-2 w-full bg-background" maxLength={200} value={subject} onChange={e=>{setSubject(e.target.value);changed();}}/></label>
          <label className="block">{ui('Message wording')}<textarea aria-label={ui('Message wording')} className="block border p-2 w-full bg-background" rows={5} maxLength={3000} value={content} onChange={e=>{setContent(e.target.value);changed();}}/></label>
          <label className="flex gap-2"><input type="checkbox" checked={recipient} onChange={e=>setRecipient(e.target.checked)}/>{ui('I confirmed the patient and intended portal recipients.')}</label>
          <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{ui('I reviewed the final wording and authorize sending this message.')}</label>
          <Button variant="outline" disabled={!dirty||!subject.trim()||!content.trim()} onClick={()=>void persist('save')}>{ui('Save message draft')}</Button>{' '}
          <Button disabled={!recipient||!confirmed||!data.sourceCurrent||!data.portalAccountIds.length||!subject.trim()||!content.trim()} onClick={()=>void persist('send')}>{ui('Send reviewed message')}</Button>
        </fieldset>
      </>}
    </>}
    {notice&&<p role="status">{notice}</p>}{client.error&&<p role="alert">{ui('The operation could not be confirmed. Your input has been kept for retry.')} <span lang="en">{client.error}</span></p>}
    <Button variant="outline" disabled={client.busy} onClick={()=>{if(!dirty||window.confirm(ui('Reload and discard these unsaved changes?')))void load();}}>{ui('Refresh message status')}</Button>
  </section>;
}
