import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useUnsavedWork } from '@/hooks/useUnsavedWork';
interface Grant {id:string;patient_label:string;recipient_email:string;relationship:string;authority:string;scopes:string[];state:'pending'|'accepted'|'revoked';expires_at:string;expired:boolean;isOwner:boolean}
// The server's fixed values, as literal maps so the translation check can hold them against the catalog.
const scopeLabels:Record<string,string>={checkin:'checkin',recall:'recall'};
const grantStateLabels:Record<Grant['state'],string>={pending:'pending',accepted:'accepted',revoked:'revoked'};
export function CareDelegatePanel({patientId,identity,onChanged}:{patientId?:string;identity?:string;onChanged:()=>Promise<void>}) {
  const ui=useUiTranslation(),client=useWorkflowClient(`delegates:${patientId??'self'}`),[items,setItems]=useState<Grant[]>([]),[limited,setLimited]=useState(false);
  const [email,setEmail]=useState(''),[relationship,setRelationship]=useState(''),[authority,setAuthority]=useState(''),[expires,setExpires]=useState(''),[scopes,setScopes]=useState<string[]>([]),[confirmed,setConfirmed]=useState(false);
  const retry=useRef({signature:'',id:''}),dirty=useRef(false);
  function changed(){dirty.current=true;setConfirmed(false);}
  async function load(){const data=await client.run<{items:Grant[];limited:boolean}>('care-delegates/list',patientId?{patientId}:{});if(data){setItems(data.items);setLimited(data.limited);}}
  async function save(){
    if(!confirmed||!expires||!identity)return false;
    const body={patientId,patientIdentityHash:identity,email,relationship,authority,scopes,expiresAt:new Date(`${expires}T23:59:59`).toISOString(),confirmed};
    const signature=JSON.stringify(body);if(signature!==retry.current.signature)retry.current={signature,id:crypto.randomUUID()};
    if(!await client.run('care-delegates/create',{...body,id:retry.current.id}))return false;
    dirty.current=false;setEmail('');setRelationship('');setAuthority('');setConfirmed(false);await load();return true;
  }
  useUnsavedWork(`caregiver:${patientId??'self'}`,{dirty:()=>dirty.current,save,discard:async()=>{dirty.current=false;},abandon:()=>{dirty.current=false;client.invalidate();}});
  return <details className="rounded border p-3 space-y-3"><summary>{ui('Caregiver access')}</summary>
    <p>{ui('Separate verified accounts, explicit consent and limited scopes. This does not establish legal authority or give access to the full chart.')}</p>
    <p>{ui('Selected permissions include current and retained shared reports in those categories, until access expires or is revoked.')}</p>
    <Button variant="outline" disabled={client.busy} onClick={()=>void load()}>{ui('Load caregiver invitations')}</Button>
    {items.map(g=><article className="rounded border p-2 space-y-2" key={g.id}><p translate="no">{g.patient_label} · {g.recipient_email} · {g.relationship}</p><p translate="no">{g.authority}</p><p>{g.scopes.map(s=>Object.prototype.hasOwnProperty.call(scopeLabels,s)?ui(scopeLabels[s]!):s).join(', ')} · {ui(g.expired?'expired':grantStateLabels[g.state])} · {new Date(g.expires_at).toLocaleString()}</p>
      {g.isOwner&&g.state!=='revoked'&&<Button variant="outline" disabled={client.busy} onClick={async()=>{if(window.confirm(ui('Revoke this caregiver’s shared access?'))&&await client.run('care-delegates/revoke',{id:g.id,confirmed:true})){await load();await onChanged();}}}>{ui('Revoke access')}</Button>}
      {!g.isOwner&&g.state==='pending'&&!g.expired&&<Button disabled={client.busy} onClick={async()=>{if(window.confirm(ui('Accept these limited caregiver permissions?'))&&await client.run('care-delegates/accept',{id:g.id,confirmed:true})){await load();await onChanged();}}}>{ui('Accept caregiver invitation')}</Button>}
    </article>)}
    {limited&&<p>{ui('This list is limited; it is not a complete register.')}</p>}
    {patientId&&identity&&<fieldset disabled={client.busy} className="space-y-2"><legend>{ui('Record reviewed caregiver consent')}</legend>
      {[[ui('Caregiver email'),email,setEmail],[ui('Relationship'),relationship,setRelationship],[ui('Authority and consent evidence'),authority,setAuthority]].map(([label,value,setter])=><label className="block" key={String(label)}>{String(label)}<input className="block w-full border bg-background p-2" maxLength={label===ui('Authority and consent evidence')?1500:254} value={String(value)} onChange={e=>{(setter as (v:string)=>void)(e.target.value);changed();}}/></label>)}
      <label>{ui('Access expires on')}<input type="date" className="block border bg-background p-2" value={expires} onChange={e=>{setExpires(e.target.value);changed();}}/></label>
      {['checkin','recall'].map(scope=><label className="block" key={scope}><input type="checkbox" checked={scopes.includes(scope)} onChange={e=>{setScopes(e.target.checked?[...scopes,scope]:scopes.filter(s=>s!==scope));changed();}}/> {ui(scope)}</label>)}
      <label className="block"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> {ui('I verified identity, applicable authority, consent, scope and expiry. The recipient must accept with their verified account.')}</label>
      <Button disabled={!confirmed||!email||!relationship||!authority||!expires||!scopes.length} onClick={()=>void save()}>{ui('Create limited invitation')}</Button>
    </fieldset>}
    {client.error&&<p role="alert" lang="en">{client.error}</p>}
  </details>;
}
