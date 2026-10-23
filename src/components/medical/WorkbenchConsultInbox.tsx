import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useAuth} from '@/hooks/useAuth';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useUnsavedWork} from '@/hooks/useUnsavedWork';
import {unsavedWork} from '@/lib/unsavedWork';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
import {reviewColumns,type ReviewRow} from '@/lib/clinicalWorkbench';
interface Packet {id:string;isOwner:boolean;expiresAt:string;revoked:boolean;packet:{patient:{first_name:string;last_name:string;date_of_birth:string|null};title:string;rows:ReviewRow[];questions:string[]};comments:{id:string;actor_id:string;body:string;created_at:string}[];before:{at:string;id:string}|null}
export function WorkbenchConsultInbox({initialId}:{initialId?:string}){const {user}=useAuth();return <Inbox key={`${user?.id}:${initialId??''}`} initialId={initialId}/>;}
function Inbox({initialId}:{initialId?:string}){
  const ui=useUiTranslation(),client=useWorkflowClient('workbench-consult-inbox');
  const [page,setPage]=useState<{items:{id:string;expires_at:string;is_owner:boolean;revoked:boolean}[];nextCursor:string|null}>({items:[],nextCursor:null});
  const [selected,setSelected]=useState<Packet|null>(null),[body,setBody]=useState(''),[confirmed,setConfirmed]=useState(false);
  const retry=useRef({signature:'',id:''});
  async function load(cursor?:string){setSelected(null);const data=await client.run<typeof page>('workbench-consults/list',cursor?{cursor}:{});if(data)setPage(data);else setPage({items:[],nextCursor:null});}
  async function open(id:string,before?:Packet['before']){setSelected(null);setConfirmed(false);const data=await client.run<Packet>('workbench-consults/read',{id,...(before?{before}:{})});if(data)setSelected(data);}
  const openRef=useRef(open);openRef.current=open;
  useEffect(()=>{if(initialId)void openRef.current(initialId);},[initialId]);
  async function save(){if(!selected||!confirmed)return false;const signature=JSON.stringify({id:selected.id,body});if(retry.current.signature!==signature)retry.current={signature,id:crypto.randomUUID()};
    if(!await client.run('workbench-consults/comment',{id:selected.id,commentId:retry.current.id,body,confirmed:true}))return false;
    setBody('');setConfirmed(false);await open(selected.id);return true;}
  useUnsavedWork('workbench-comment',{dirty:()=>Boolean(body.trim()),save,discard:async()=>{setBody('');setConfirmed(false);},abandon:()=>{setBody('');client.invalidate();}});
  return <section className="space-y-3 rounded border p-3" aria-label={ui('Selected consultation packets')}>
    <h4 className="font-semibold">{ui('Selected consultation packets')}</h4><p>{ui('Selected excerpts only, not the full chart. Comments do not become orders or signed clinical documentation.')}</p>
    <Button variant="outline" disabled={client.busy} onClick={()=>void unsavedWork.request(()=>void load())}>{ui('Load consultation packets')}</Button>
    {page.items.map(p=><div key={p.id} className="flex flex-wrap gap-2"><span>{p.id} · {new Date(p.expires_at).toLocaleString()}</span><Button variant="outline" disabled={client.busy} onClick={()=>void unsavedWork.request(()=>void open(p.id))}>{ui('Open selected packet')}</Button>
      {p.is_owner&&!p.revoked&&<Button variant="outline" disabled={client.busy} onClick={async()=>{if(window.confirm(ui('Revoke this selected packet?'))&&await client.run('workbench-consults/revoke',{id:p.id,confirmed:true}))await load();}}>{ui('Revoke access')}</Button>}</div>)}
    {page.nextCursor&&<Button disabled={client.busy} onClick={()=>void unsavedWork.request(()=>void load(page.nextCursor!))}>{ui('Next page')}</Button>}
    {selected&&<article className="space-y-3 border p-3"><h5 translate="no">{selected.packet.title}</h5><p translate="no">{selected.packet.patient.first_name} {selected.packet.patient.last_name} · {selected.packet.patient.date_of_birth}</p>
      {selected.packet.rows.map((row,i)=><div key={row.id} className="border p-2"><strong>{ui('Review table')} {i+1}</strong><p>{row.date??ui('Not recorded')}</p>{reviewColumns.map(([key,label])=><p key={key}><span>{ui(label)}: </span><span translate="no">{row[key]||'—'}</span></p>)}<p>{ui('Conflict flagged')}: {row.conflict?ui('Yes'):ui('No')}</p><blockquote className="whitespace-pre-wrap border-l-4 p-2" translate="no">{row.quote}</blockquote></div>)}
      <ol className="list-inside list-decimal">{selected.packet.questions.map((q,i)=><li key={i} translate="no">{q}</li>)}</ol>
      {selected.comments.map(c=><article key={c.id} className="border p-2"><p>{c.actor_id} · {new Date(c.created_at).toLocaleString()}</p><p className="whitespace-pre-wrap" translate="no">{c.body}</p></article>)}
      {selected.before&&<Button disabled={client.busy} onClick={()=>void unsavedWork.request(()=>void open(selected.id,selected.before))}>{ui('Older comments')}</Button>}
      <fieldset disabled={client.busy||selected.revoked}><label>{ui('Colleague comment')}<textarea className="block w-full rounded border bg-background p-2" value={body} maxLength={3000} onChange={e=>{setBody(e.target.value);setConfirmed(false);}}/></label>
        <label className="block"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> {ui('I reviewed this packet and understand this comment does not authorize clinical action.')}</label><Button disabled={!confirmed||!body.trim()} onClick={()=>void save()}>{ui('Add colleague comment')}</Button>
      </fieldset>
    </article>}
    {client.error&&<p role="alert" lang="en">{client.error}</p>}
  </section>;
}
