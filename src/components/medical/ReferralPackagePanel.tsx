import {useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useWorkflowClient,type ClinicalSource} from '@/lib/connectedWorkflows';
import {useUnsavedWork} from '@/hooks/useUnsavedWork';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {ConnectedSourcePicker} from './ConnectedSourcePicker';
import {PdfPagePreview} from './PdfPagePreview';
import {unsavedWork} from '@/lib/unsavedWork';
interface Context {patient:{first_name:string;last_name:string;date_of_birth:string};patientIdentityHash:string;work:{version:number;content:{questions:Array<{key:string;label:string}>};response:{answers:Record<string,string>}};packages:Array<{id:string;title:string;state:string}>}
interface Package {id:string;version:number;state:string;pdfBase64:string;content:{text:string;recipient:string;destination:string;requirements:Array<{requirement:string;resolution:string}>;manifest:Array<{file:string;label:string;kind:string}>};events:Array<{operation:string;payload:Record<string,string>;created_at:string}>}
const input='block w-full border rounded bg-background p-2';
export function ReferralPackagePanel({patientId,workId}:{patientId:string;workId:string}){
  const ui=useUiTranslation(),client=useWorkflowClient(`package:${patientId}:${workId}`),[context,setContext]=useState<Context|null>(null),[packet,setPacket]=useState<Package|null>(null);
  const [title,setTitle]=useState(''),[recipient,setRecipient]=useState(''),[destination,setDestination]=useState(''),[text,setText]=useState(''),[requirements,setRequirements]=useState(''),[sources,setSources]=useState<ClinicalSource[]>([]),[confirmed,setConfirmed]=useState(false),[approved,setApproved]=useState(false),[page,setPage]=useState(1),[seen,setSeen]=useState<number[]>([]),[pages,setPages]=useState(0);
  const [evidence,setEvidence]=useState(''),[occurredAt,setOccurredAt]=useState('');
  const dirty=useRef(false),retry=useRef({signature:'',id:''});
  const changed=()=>{dirty.current=true;setConfirmed(false);};
  const mutation=(value:unknown)=>{const signature=JSON.stringify(value);if(retry.current.signature!==signature)retry.current={signature,id:crypto.randomUUID()};return retry.current.id;};
  async function load(){const data=await client.run<Context>('referral-packages/context',{patientId,workId});if(data)setContext(data);}
  async function read(id:string){setPacket(null);setApproved(false);setSeen([]);setPage(1);const data=await client.run<Package>('referral-packages/read',{patientId,id});if(data)setPacket(data);}
  async function prepare(){
    if(!context||!confirmed)return false;
    const checks=requirements.split('\n').map(v=>v.trim()).filter(Boolean).map(line=>{const i=line.indexOf('|');return {requirement:i<0?line:line.slice(0,i).trim(),resolution:i<0?'':line.slice(i+1).trim()};});
    const body={patientId,workId,workVersion:context.work.version,patientIdentityHash:context.patientIdentityHash,title,recipient,destination,text,sources:sources.map(({id,kind})=>({id,kind})),requirements:checks,confirmed:true};
    const saved=await client.run<{id:string}>('referral-packages/prepare',{...body,id:mutation(body)});if(!saved)return false;
    dirty.current=false;setConfirmed(false);await read(saved.id);return true;
  }
  useUnsavedWork(`package:${workId}`,{dirty:()=>dirty.current,save:prepare,discard:async()=>{dirty.current=false;},abandon:()=>{dirty.current=false;client.invalidate();}});
  async function action(action:string){
    if(!packet)return;const body={id:packet.id,patientId,version:packet.version,confirmed:true,...(action==='manual-transmission'?{evidence:{destination:packet.content.destination,reference:evidence,occurredAt:occurredAt?new Date(occurredAt).toISOString():''}}:{})};
    const result=await client.run<{zipBase64?:string;fileName:string}>(`referral-packages/${action}`,{...body,mutationId:mutation({action,...body})});if(!result)return;
    if(result.zipBase64){const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(result.zipBase64),c=>c.charCodeAt(0))],{type:'application/zip'}));const a=document.createElement('a');a.href=url;a.download=result.fileName;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
    else if(action==='withdraw'){setPacket(null);await load();}else await read(packet.id);
  }
  return <details className="border rounded p-3 space-y-3"><summary>{ui('Referral package builder')}</summary>
    <p>{ui('Prepare a clinician-authored letter, selected records and destination checklist. Nothing is sent. Original PDFs include every page; review each entire original before approval.')}</p>
    <Button variant="outline" disabled={client.busy} onClick={()=>void unsavedWork.request(load)}>{ui('Load referral preparation and packages')}</Button>
    {context&&<><p>{context.patient.first_name} {context.patient.last_name} · {context.patient.date_of_birth}</p>
      <details><summary>{ui('Reviewed staff preparation')}</summary>{context.work.content.questions.map(q=><p key={q.key} className="whitespace-pre-wrap">{q.label}: {context.work.response.answers[q.key]}</p>)}</details>
      <ul>{context.packages.map(p=><li key={p.id}><Button disabled={client.busy} variant="outline" onClick={()=>void unsavedWork.request(()=>read(p.id))}>{p.title} · {p.state}</Button></li>)}</ul>
      <fieldset disabled={client.busy} className="space-y-3"><legend>{ui('New immutable package draft')}</legend>
        {[['Package title',title,setTitle],['Recipient name',recipient,setRecipient],['Verified destination',destination,setDestination]] .map(([label,value,setter])=><label className="block" key={String(label)}>{ui(label as string)}<input className={input} value={String(value)} maxLength={300} onChange={e=>{(setter as (v:string)=>void)(e.target.value);changed();}}/></label>)}
        <label className="block">{ui('Exact referral letter')}<textarea className={input} rows={8} maxLength={30000} value={text} onChange={e=>{setText(e.target.value);changed();}}/></label>
        <label className="block">{ui('Destination requirements: one requirement | resolution per line')}<textarea className={input} rows={4} maxLength={18000} value={requirements} onChange={e=>{setRequirements(e.target.value);changed();}}/></label>
        <ConnectedSourcePicker patientId={patientId} selected={sources} onChange={v=>{setSources(v);changed();}}/>
        <p>{ui('Supported attachments: signed note copies and clinician-reviewed static PDF originals. Unsupported forms, encrypted PDFs and active content are rejected without altering them.')}</p>
        <label className="block"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> {ui('I verified this patient, recipient, exact letter, checklist resolutions and minimum necessary attachments. Prepare for final review.')}</label>
        <Button disabled={!confirmed||!text.trim()||!title.trim()||!recipient.trim()||!destination.trim()||!requirements.trim()} onClick={()=>void prepare()}>{ui('Prepare package preview')}</Button>
      </fieldset></>}
    {packet&&<section className="space-y-3 border rounded p-3"><h4>{ui('Package {state} · v{version}',{state:packet.state,version:packet.version})}</h4><p>{packet.content.recipient} · {packet.content.destination}</p>
      <p className="whitespace-pre-wrap">{packet.content.text}</p><ul>{packet.content.requirements.map((r,i)=><li key={i}>{r.requirement}: {r.resolution}</li>)}</ul>
      <ul>{packet.content.manifest.map(m=><li key={m.file}>{m.file} — {m.label} ({m.kind})</li>)}</ul>
      <label>{ui('Letter preview page')}<input type="number" className={input} min={1} max={pages||1} value={page} onChange={e=>{setPage(Math.min(pages||1,Math.max(1,Number(e.target.value)||1)));setApproved(false);}}/></label>
      <PdfPagePreview base64={packet.pdfBase64} page={page} onReady={(ready)=>{if(ready)setSeen(v=>v.includes(page)?v:[...v,page]);}} onPageCount={setPages}/>
      <label className="block"><input type="checkbox" checked={approved} onChange={e=>setApproved(e.target.checked)}/> {ui('I inspected every letter page and every complete original attachment, verified patient identity, destination, requirements and disclosure authorization. Export is not transmission.')}</label>
      <div className="flex gap-2 flex-wrap"><Button disabled={client.busy||packet.state!=='draft'||!approved||!pages||seen.length!==pages} onClick={()=>void action('approve')}>{ui('Approve exact package')}</Button>
        <Button disabled={client.busy||packet.state!=='approved'||!approved} onClick={()=>void action('download')}>{ui('Download approved ZIP package')}</Button>
        <Button variant="outline" disabled={client.busy||!approved} onClick={()=>void action('withdraw')}>{ui('Withdraw package')}</Button></div>
      {packet.state==='approved'&&<><p>{ui('Manual transmission evidence is unverified and does not prove delivery.')}</p><label>{ui('Evidence reference')}<input className={input} maxLength={300} value={evidence} onChange={e=>setEvidence(e.target.value)}/></label><label>{ui('Occurred at')}<input type="datetime-local" className={input} value={occurredAt} onChange={e=>setOccurredAt(e.target.value)}/></label><Button disabled={client.busy||!approved||!evidence.trim()||!occurredAt} onClick={()=>void action('manual-transmission')}>{ui('Record unverified manual evidence')}</Button></>}
      {packet.events.map((e,i)=><p key={i}>{e.operation} · {new Date(e.created_at).toLocaleString()} · {e.payload.status??e.payload.reference??''}</p>)}
    </section>}
    {client.error&&<p role="alert" lang="en">{client.error}</p>}
  </details>;
}
