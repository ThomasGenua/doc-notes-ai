import {useEffect,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {apiPost} from '@/lib/api/client';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
import type {ProtocolReviewTask,ProtocolSourceLink,ProtocolSourceSnapshot,TrackedProtocol} from '@/lib/api/database.types';

const base='protocol-reviews/',inputClass='block max-w-full rounded border bg-background p-2';
type Page<T>={items:T[];nextCursor:string|null};
function PMID({id}:{id:string}){return <a href={'https://pubmed.ncbi.nlm.nih.gov/'+id+'/'} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="underline">PubMed · {id}</a>;}
function SourceEditor({protocol}:{protocol:TrackedProtocol}){
  const ui=useUiTranslation(),client=useWorkflowClient(protocol.id);
  const [pmid,setPmid]=useState(''),[preview,setPreview]=useState<{pmid:string;snapshot:ProtocolSourceSnapshot}|null>(null);
  const [links,setLinks]=useState<ProtocolSourceLink[]|null>(null),[error,setError]=useState(false),[refresh,setRefresh]=useState(0);
  const {id:protocolId,hash:protocolHash}=protocol;
  useEffect(()=>{let active=true;setError(false);setLinks(null);
    void apiPost<ProtocolSourceLink[]>('/clinical/connected/'+base+'links',{protocolId,protocolHash}).then(({error,data})=>{if(active){setError(!!error||!data);setLinks(data??[]);}});
    return ()=>{active=false;};
  },[protocolId,protocolHash,refresh]);
  const version={protocolId,protocolHash};
  async function inspect(){setPreview(null);const p=await client.run<NonNullable<typeof preview>>(base+'preview',{...version,pmid,confirmed:true});if(p)setPreview(p);}
  async function link(){if(!preview||pmid!==preview.pmid)return;const ok=await client.run(base+'link',{...version,pmid,sourceHash:preview.snapshot.hash,confirmed:true});if(ok){setPreview(null);setPmid('');setRefresh(n=>n+1);}}
  async function unlink(linkId:string){const ok=await client.run(base+'unlink',{...version,linkId,confirmed:true});if(ok)setRefresh(n=>n+1);}
  return <div className="space-y-2">
    {links===null?<p role="status">{ui('Loading…')}</p>:error?<><p role="alert">{ui('Could not load linked sources.')}</p><Button onClick={()=>setRefresh(n=>n+1)}>{ui('Retry')}</Button></>:links.length===0?<p>{ui('No explicitly linked sources.')}</p>:<ul className="space-y-2">{links.map(l=><li key={l.id}>
      <PMID id={l.pmid}/> · {l.latest.title}<br/>{ui('Last successful check')}: <time>{l.checked_at}</time>
      {l.retrying&&<p role="status">{ui('Source check failed; retry scheduled. No conclusion about this source.')}</p>}
      <Button size="sm" variant="outline" disabled={client.busy} onClick={()=>void unlink(l.id)}>{ui('Stop tracking this source')}</Button>
    </li>)}</ul>}
    {protocol.current?<><label className="block">{ui('PubMed ID cited by this protocol version')}<input className={inputClass} maxLength={9} inputMode="numeric" autoComplete="off" disabled={client.busy}
      value={pmid} onChange={e=>{setPmid(e.target.value);setPreview(null);}}/></label>
      <p>{ui('Only the public PMID is sent to PubMed. Linking enables recurring checks for this protocol version.')}</p>
      <Button variant="outline" disabled={client.busy||!/^([1-9]\d{0,8})$/.test(pmid)} onClick={()=>void inspect()}>{ui('Preview PubMed source')}</Button>
      {preview&&<div className="rounded border p-2"><PMID id={preview.pmid}/> · {preview.snapshot.title} · {preview.snapshot.date}
        {preview.snapshot.notices.map((n,i)=><p key={i}>{n}</p>)}<Button disabled={client.busy} onClick={()=>void link()}>{ui('Link this exact source and monitor changes')}</Button></div>}
    </>:<p>{ui('Monitoring paused: this protocol version is not currently approved.')}</p>}
    {client.error&&<p role="alert">{client.error}</p>}
  </div>;
}
function SourceManager(){
  const ui=useUiTranslation(),client=useWorkflowClient('protocol-owners');
  const [page,setPage]=useState<Page<TrackedProtocol>|null>(null),[choice,setChoice]=useState('');
  async function load(cursor?:string){setChoice('');setPage(null);const p=await client.run<Page<TrackedProtocol>>(base+'protocols',cursor?{cursor}:{});if(p)setPage(p);}
  const protocol=page?.items.find(p=>p.id===choice);
  return <div className="space-y-2"><Button variant="outline" disabled={client.busy} onClick={()=>void load()}>{ui('Manage my protocol sources')}</Button>
    {client.error&&<p role="alert">{client.error}</p>}
    {page&&(page.items.length?<label className="block">{ui('Clinic protocol version')}<select className={inputClass} value={choice} onChange={e=>setChoice(e.target.value)}>
      <option value="">{ui('Choose a protocol version')}</option>{page.items.map(p=><option value={p.id} key={p.id}>{p.name} · v{p.version} · {p.id.slice(0,8)}</option>)}</select></label>:<p>{ui('No eligible clinic protocols. Use a clinic playbook you own with a current approval.')}</p>)}
    {page?.nextCursor&&<Button variant="outline" onClick={()=>void load(page.nextCursor!)}>{ui('Next page')}</Button>}
    {protocol&&<SourceEditor key={protocol.id} protocol={protocol}/>}
  </div>;
}
function SourceDiff({pmid,cited,from,to,intermediate}:{pmid:string}&ProtocolReviewTask['changes'][string]){
  const ui=useUiTranslation();
  const fields=[[ui('Title'),from.title,to.title],[ui('Publication date'),from.date,to.date],[ui('Journal'),from.journal,to.journal],[ui('Publication types'),from.types.join('; '),to.types.join('; ')],[ui('Publication notices'),from.notices.join('; '),to.notices.join('; ')]];
  return <div className="rounded border p-2"><PMID id={pmid}/> · {to.title}
    {fields.filter(([,a,b])=>a!==b).map(([field,a,b])=><div key={field}><strong>{field}</strong><p>{ui('Previously')}: {a||ui('Not reported')}</p><p>{ui('Now')}: {b||ui('Not reported')}</p></div>)}
    {from.abstractHash!==to.abstractHash&&<p>{ui('The indexed abstract changed. Open the source to review the wording.')}</p>}
    {from.authorsHash!==to.authorsHash&&<p>{ui('The indexed author list changed.')}</p>}
    {intermediate&&<details><summary>{ui('Last intervening source version')}</summary><p>{intermediate.title} · {intermediate.date}</p>{intermediate.notices.map((n,i)=><p key={i}>{n}</p>)}<p className="break-all">{intermediate.hash}</p></details>}
    {from.hash===to.hash&&<p>{ui('An intervening change was seen. The indexed record now matches its earlier version.')}</p>}
    <details><summary>{ui('Source versions')}</summary><p>{ui('Originally linked citation')}: {cited.title} · {cited.date}</p><p className="break-all">{cited.hash}</p>{cited.notices.map((n,i)=><p key={i}>{n}</p>)}<p className="break-all">{ui('Previously')}: {from.hash}</p><p className="break-all">{ui('Now')}: {to.hash}</p></details>
  </div>;
}
function CitedProtocol({task}:{task:ProtocolReviewTask}){
  const ui=useUiTranslation(),client=useWorkflowClient(task.protocol_id+task.protocol_hash);
  const [version,setVersion]=useState<{current:boolean;body:string|null}|null>(null);
  async function read(){setVersion(null);const result=await client.run<NonNullable<typeof version>>(base+'version',{protocolId:task.protocol_id,protocolHash:task.protocol_hash});if(result)setVersion(result);}
  return <div><Button variant="outline" size="sm" disabled={client.busy} onClick={()=>void read()}>{ui('Inspect cited protocol version')}</Button>
    {version&&(version.current?<details open><summary>{task.name} · v{task.version}</summary><p className="whitespace-pre-wrap break-words">{version.body}</p></details>:<p>{ui('Protocol text withheld: approval is no longer current.')}</p>)}
    {client.error&&<p role="alert">{client.error}</p>}
  </div>;
}
export function ProtocolSourceReviews(){
  const ui=useUiTranslation(),client=useWorkflowClient('protocol-review-queue');
  const [page,setPage]=useState<Page<ProtocolReviewTask>|null>(null),[history,setHistory]=useState(false),[open,setOpen]=useState(false);
  async function load(reviewed:boolean,cursor?:string){setHistory(reviewed);setPage(null);
    const p=await client.run<Page<ProtocolReviewTask>>(base+'queue',{reviewed,...(cursor?{cursor}:{})});if(p)setPage(p);}
  async function finish(t:ProtocolReviewTask){const ok=await client.run(base+'review',{id:t.id,revision:t.revision,confirmed:true});if(ok)await load(false);}
  return <section className="space-y-2 rounded border p-3"><h3><Button variant="outline" aria-expanded={open} onClick={()=>{setOpen(!open);if(!open)void load(false);}}>{ui('Clinic protocol source reviews')}</Button></h3>
    {open&&<><p>{ui('Assigned to you as protocol owner. A source change calls for review; it does not change a protocol, note or patient chart.')}</p>
      <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={client.busy} onClick={()=>void load(false)}>{ui('Open reviews')}</Button><Button size="sm" variant="outline" disabled={client.busy} onClick={()=>void load(true)}>{ui('Reviewed history')}</Button></div>
      {client.busy&&<p role="status">{ui('Loading…')}</p>}{client.error&&<p role="alert">{client.error}</p>}
      {page&&!page.items.length&&<p>{ui('No protocol reviews in this view.')}</p>}
      {page?.items.map(t=><article key={t.id} className="space-y-2 rounded border p-3"><h4 className="font-medium">{t.name} · v{t.version}</h4>
        <p>{ui('Detected')}: <time>{t.updated_at}</time></p>
        <CitedProtocol task={t}/>
        {Object.entries(t.changes).map(([pmid,change])=><SourceDiff key={pmid} pmid={pmid} {...change}/>)}
        {t.reviewed_at?<p>{ui('Reviewed')}: <time>{t.reviewed_at}</time></p>:<Button disabled={client.busy} onClick={()=>void finish(t)}>{ui('I reviewed these changes')}</Button>}
      </article>)}
      {page?.nextCursor&&<Button variant="outline" disabled={client.busy} onClick={()=>void load(history,page.nextCursor!)}>{ui('Next page')}</Button>}
      <SourceManager/>
    </>}
  </section>;
}
