import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
import {useUnsavedWork} from '@/hooks/useUnsavedWork';
const reasons={declined:'Referral declined',missing_information:'Missing information',wrong_specialty:'Wrong specialty',patient_unreachable:'Patient not reached',other:'Other referral issue'};
type Reason=keyof typeof reasons;
interface Exception {reason:Reason;next_action:string;due_date:string;state:string;version:number;replacement_referral_id:string|null}
interface Detail {referral:{stamp:string;status:string;acknowledged_at?:string|null};item:Exception|null;events:Array<{version:number;created_at:string;snapshot:{reason:Reason;nextAction:string;dueDate:string;state:string;replacementReferralId:string|null}}>;
  letters:Array<{id:string;title:string;recipient:string}>}
export function ReferralExceptionPanel({patientId,referralId,onUpdated}:{patientId:string;referralId:string;onUpdated?:()=>void}) {
  const ui=useUiTranslation(),client=useWorkflowClient(`${patientId}:${referralId}:exceptions`);
  const [data,setData]=useState<Detail|null>(null),[reason,setReason]=useState<Reason>('missing_information'),[next,setNext]=useState(''),[due,setDue]=useState(''),[letter,setLetter]=useState(''),[confirmed,setConfirmed]=useState(false),[dirty,setDirtyState]=useState(false);
  const dirtyRef=useRef(false),saving=useRef<Promise<boolean>|null>(null);
  const setDirty=(value:boolean)=>{dirtyRef.current=value;setDirtyState(value);};
  const retry=useRef<{signature:string;id:string}|null>(null),abandoned=useRef(false);
  const mutation=(body:unknown)=>{const signature=JSON.stringify(body);if(retry.current?.signature!==signature)retry.current={signature,id:crypto.randomUUID()};return retry.current.id;};
  async function load(){const result=await client.run<Detail>('referral-exceptions/read',{patientId,referralId});if(result&&!abandoned.current){setData(result);setReason(result.item?.reason ?? 'missing_information');setNext(result.item?.next_action ?? '');setDue(result.item?.due_date ?? '');setLetter('');setConfirmed(false);setDirty(false);}}
  function save(action='save'){
    if(saving.current)return saving.current;
    saving.current=saveOnce(action).finally(()=>{saving.current=null;});return saving.current;
  }
  async function saveOnce(action:string){
    if(!data||!confirmed||!next.trim()||!due||abandoned.current)return false;
    const payload={patientId,referralId,version:data.item?.version ?? 0,sourceStamp:data.referral.stamp,reason,nextAction:next,dueDate:due,confirmed:true,...(action==='reroute'?{replacementLetterId:letter}:{})};
    const result=await client.run(`referral-exceptions/${action}`,{...payload,mutationId:mutation({action,...payload})});
    if(!result||abandoned.current)return false;
    setDirty(false);await load();onUpdated?.();return true;
  }
  useUnsavedWork(`referral-exception:${patientId}:${referralId}`,{dirty:()=>dirtyRef.current&&!abandoned.current,save:()=>save(),discard:async()=>{await saving.current;setDirty(false);},abandon:()=>{abandoned.current=true;client.invalidate();}});
  useEffect(()=>{void load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[patientId,referralId]);
  const edit=()=>{setDirty(true);setConfirmed(false);};
  const sourceClosed=data?.referral.status==='cancelled'||Boolean(data?.referral.acknowledged_at);
  const closed=data?.item?.state==='rerouted'||(sourceClosed&&data?.item?.state!=='open');
  return <section className="rounded border p-3 space-y-3" aria-label={ui('Referral exceptions')}>
    <h3 className="font-medium">{ui('Referral exceptions')}</h3>
    <p className="text-sm">{ui('You remain accountable. Record a problem and its next action; this does not send a referral or confirm delivery.')}</p>
    {data?.item&&<p>{ui(data.item.state==='open'?'Exception open':data.item.state==='rerouted'?'Redirected to a new unsent referral':'Exception resolved')} · {data.item.due_date}</p>}
    {!closed&&data&&<fieldset disabled={client.busy} className="space-y-3">
      <label className="block">{ui('Referral issue')}<select className="block w-full rounded border bg-background p-2" value={reason} onChange={e=>{setReason(e.target.value as Reason);edit();}}>{(Object.keys(reasons) as Reason[]).map(value=><option key={value} value={value}>{ui(reasons[value])}</option>)}</select></label>
      <label className="block">{ui('Next action or resolution')}<textarea aria-label={ui('Next action or resolution')} className="block w-full rounded border bg-background p-2" maxLength={3000} value={next} onChange={e=>{setNext(e.target.value);edit();}} /></label>
      <label className="block">{ui('Action due date')}<input type="date" className="block rounded border bg-background p-2" value={due} onChange={e=>{setDue(e.target.value);edit();}} /></label>
      <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} />{ui('I verified this referral issue and the next action for this patient.')}</label>
      <div className="flex flex-wrap gap-2"><Button disabled={sourceClosed||!confirmed||!next.trim()||!due} onClick={()=>void save()}>{ui('Save referral exception')}</Button>
        {data.item?.state==='open'&&<Button variant="outline" disabled={!confirmed||!next.trim()||!due} onClick={()=>void save('resolve')}>{ui('Record exception resolved')}</Button>}</div>
      {data.item?.state==='open'&&!sourceClosed&&<div className="space-y-2 rounded border p-2">
        <p className="text-sm">{ui('Save a new referral letter first. Redirecting retains the original history, withdraws the old referral and creates a new referral marked not sent.')}</p>
        <label className="block">{ui('Replacement referral letter')}<select className="block w-full rounded border bg-background p-2" value={letter} onChange={e=>{setLetter(e.target.value);setConfirmed(false);}}><option value="">{ui('Choose a saved letter')}</option>{data.letters.map(row=><option key={row.id} value={row.id}>{row.title} — {row.recipient}</option>)}</select></label>
        <Button variant="outline" disabled={!letter||!confirmed||!next.trim()||!due} onClick={()=>void save('reroute')}>{ui('Redirect using this saved letter')}</Button>
      </div>}
    </fieldset>}
    {data?.item?.replacement_referral_id&&<p className="text-sm">{ui('Open the replacement saved letter or clinic inbox to continue.')} <code>{data.item.replacement_referral_id}</code></p>}
    {!!data?.events.length&&<details><summary>{ui('Referral exception history')}</summary><ol className="space-y-2">{data.events.map(event=><li key={event.version} className="border rounded p-2 text-sm"><p>{new Date(event.created_at).toLocaleString()} · v{event.version} · {ui(reasons[event.snapshot.reason])}</p><p className="whitespace-pre-wrap" translate="no">{event.snapshot.nextAction}</p><p>{event.snapshot.dueDate} · {event.snapshot.state}</p></li>)}</ol></details>}
    {client.error&&<p role="alert">{ui(client.error)} <Button variant="outline" disabled={client.busy} onClick={()=>{if(!dirty||window.confirm(ui('Reload and discard these unsaved changes?')))void load();}}>{ui('Reload')}</Button></p>}
  </section>;
}
