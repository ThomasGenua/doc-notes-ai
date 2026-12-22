import { useEffect,useRef,useState } from 'react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { invitationRole,invitationState } from '@/lib/continuityLabels';
import { api,type ClinicPracticeBilling } from '@/lib/api/client';
import { invitationNeedsSeat } from '@/lib/clinicPlan';
import { forgetPendingInvitation,invitationIdFromHash,invitationLink,pendingInvitationId } from '@/lib/pendingInvitation';
import { announcePlanUsageChanged } from '@/lib/planAccess';
import { invitationProblemText } from '@/lib/invitationProblem';
interface Invitation {id:string;practice_id:string;practice_name:string;sender_email:string;recipient_email:string;role:string;state:string;expires_at:string;expired:boolean;is_recipient:boolean}
interface Options {practices:Array<{id:string;name:string;role:string}>;items:Invitation[];limited:boolean}
export function PracticeInvitations(){const {user}=useAuth();return user?<Invitations key={user.id} owner={user.id} signedInAs={user.email}/>:null;}
function Invitations({owner,signedInAs}:{owner:string;signedInAs:string}) {
  const ui=useUiTranslation(),client=useWorkflowClient(owner);
  // A link was followed and it is not one this account can answer.
  const [unmatched,setUnmatched]=useState(false);
  const [options,setOptions]=useState<Options|null>(null),[practice,setPractice]=useState(''),[email,setEmail]=useState(''),[role,setRole]=useState('provider');
  const [clinics,setClinics]=useState<ClinicPracticeBilling[]>([]);
  const [confirmed,setConfirmed]=useState(false),[selected,setSelected]=useState<Invitation|null>(null),[link,setLink]=useState('');
  const retry=useRef<{signature:string;id:string}|null>(null);
  const readLink=()=>invitationIdFromHash(window.location.hash)??pendingInvitationId();
  const [linkedInvitation,setLinkedInvitation]=useState(readLink);
  useEffect(()=>{const changed=()=>setLinkedInvitation(readLink());window.addEventListener('hashchange',changed);return()=>window.removeEventListener('hashchange',changed);},[]);
  useEffect(()=>{
    setSelected(null);setUnmatched(false);
    if(!linkedInvitation)return;
    let active=true;
    void client.run<Options>('invitations/options',{}).then(result=>{if(active&&result){setOptions(result);const found=result.items.find(item=>item.id===linkedInvitation&&item.is_recipient&&item.state==='pending'&&!item.expired)??null;setSelected(found);setUnmatched(!found);if(!found)forgetPendingInvitation();}});
    return()=>{active=false;};
    // A link only opens review; it never accepts an invitation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[owner,linkedInvitation]);
  async function load(){const result=await client.run<Options>('invitations/options',{});if(result){setOptions(result);setSelected(null);setConfirmed(false);void api.billing.status().then(r=>setClinics(r.data?.clinic?.practices??[]));}}
  return <details open={linkedInvitation?true:undefined} className="rounded border p-4 space-y-3"><summary className="font-medium">{ui('Clinic invitations')}</summary>
    <p>{ui('Joining shares clinic resources and explicitly assigned instructions, not patient charts. Verify the clinic before accepting.')}</p>
    {unmatched&&<p role="alert">{ui('The invitation link you opened cannot be used by {email}. It was made out to another address, or it has expired or been answered. Sign in with the address it was sent to, or ask the clinic for a new one.',{email:signedInAs})}</p>}
    <Button variant="outline" disabled={client.busy} onClick={()=>void load()}>{ui('Load invitations')}</Button>
    {options&&<>
      {options.practices.length>0&&<fieldset disabled={client.busy} className="space-y-2"><legend>{ui('Invite a colleague')}</legend>
        <label className="block">{ui('Practice')}<select className="block border p-2 bg-background" value={practice} onChange={e=>{setPractice(e.target.value);setRole('provider');setConfirmed(false);}}><option value="">{ui('Choose a practice')}</option>{options.practices.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className="block">{ui('Email Address')}<input type="email" className="block border p-2 bg-background" maxLength={254} value={email} onChange={e=>{setEmail(e.target.value);setConfirmed(false);}}/></label>
        <label className="block">{ui('Role')}<select className="block border p-2 bg-background" value={role} onChange={e=>{setRole(e.target.value);setConfirmed(false);}}><option value="provider">{ui('Provider')}</option><option value="staff">{ui('Staff')}</option>{options.practices.find(p=>p.id===practice)?.role==='owner'&&<option value="admin">{ui('Admin')}</option>}</select></label>
        {(()=>{const clinic=clinics.find(c=>c.id===practice);return clinic&&invitationNeedsSeat(clinic,role)?<p role="status" className="text-sm">{ui('Every seat on this clinic plan is in use. This colleague keeps their own plan or free notes until the owner adds a seat in Manage clinic billing.')}</p>:null;})()}
        <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{ui('I checked the recipient and role. The recipient must accept with this verified email address.')}</label>
        <Button disabled={!confirmed||!practice||!email.trim()} onClick={async()=>{
          const body={practiceId:practice,email:email.trim(),role,confirmed:true},signature=JSON.stringify(body);
          if(retry.current?.signature!==signature)retry.current={signature,id:crypto.randomUUID()};
          const result=await client.run<{id:string}>('invitations/create',{...body,id:retry.current.id});
          if(result){setLink(invitationLink(window.location.origin,role,result.id));await load();}
        }}>{ui('Create invitation')}</Button>
      </fieldset>}
      {link&&<div role="status"><p>{ui('Invitation created, not emailed. Share this link with the recipient. It expires after seven days.')}</p><label>{ui('Invitation link')}<input className="block w-full border p-2 bg-background" readOnly value={link} onFocus={e=>e.target.select()}/></label></div>}
      {options.items.map(item=><article key={item.id} className="border rounded p-3 space-y-2"><h3 translate="no">{item.practice_name}</h3><p translate="no">{item.recipient_email}</p><p>{invitationRole(item.role,ui)} · {invitationState(item.state,ui)} · {item.expires_at.slice(0,10)}{item.expired?` · ${ui('Expired')}`:''}</p>
        {item.state==='pending'&&!item.expired&&(item.is_recipient?<Button variant="outline" disabled={client.busy} onClick={()=>setSelected(item)}>{ui('Review invitation')}</Button>:<Button variant="outline" disabled={client.busy} onClick={async()=>{if(!window.confirm(ui('Revoke this invitation?')))return;if(await client.run('invitations/revoke',{id:item.id,confirmed:true}))await load();}}>{ui('Revoke invitation')}</Button>)}
      </article>)}
      {selected&&<section className="border rounded p-3 space-y-2"><h3>{selected.practice_name} · {invitationRole(selected.role,ui)}</h3><p translate="no">{selected.sender_email} → {selected.recipient_email}</p><p>{ui('Joining shares clinic resources and explicitly assigned instructions, not patient charts. Verify the clinic before accepting.')}</p>
        <Button disabled={client.busy} onClick={async()=>{if(await client.run('invitations/accept',{id:selected.id,confirmed:true})){window.dispatchEvent(new Event('workspace-region-changed'));announcePlanUsageChanged();forgetPendingInvitation();await load();}}}>{ui('Accept invitation')}</Button>
        <Button variant="outline" disabled={client.busy} onClick={async()=>{if(await client.run('invitations/decline',{id:selected.id,confirmed:true})){forgetPendingInvitation();await load();}}}>{ui('Decline invitation')}</Button>
      </section>}
      {options.limited&&<p>{ui('Showing the latest 100 invitations. Contact your administrator for older records.')}</p>}
    </>}{client.error&&<p role="alert">{invitationProblemText(client.error,ui)}</p>}
  </details>;
}
