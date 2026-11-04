import {useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
import type {LibraryItem} from '@/lib/clinicalWorkbench';
import {StudyComparisonTable} from './StudyComparison';
interface Recheck {checkedAt:string;items:{pmid:string;title:string;url:string;date:string;notices:string[];previousHash:string;currentHash:string;changed:boolean}[]}
export function ResearchReviewCard({item,onLearn}:{item:LibraryItem;onLearn:(item:LibraryItem)=>void}){
  const ui=useUiTranslation(),client=useWorkflowClient(`research-recheck:${item.id}:${item.hash}`),[result,setResult]=useState<Recheck|null>(null);
  return <details className="min-w-0 break-words border rounded p-3 space-y-3"><summary translate="no">{item.name} · v{item.version} · {item.content.reviewBy}</summary>
    <p>{ui('Review by')}: {item.content.reviewBy}</p><p>{ui(item.usable?'Current approved version':'Not available for clinical preparation')}</p>
    <pre className="whitespace-pre-wrap break-words" translate="no">{item.content.body}</pre>
    {item.content.studyComparison&&<StudyComparisonTable rows={item.content.studyComparison}/>}
    {item.content.canadianReference?<><p>{ui('Clinician-entered Canada.ca citation. No automated source check is available. Reopen the original to review updates, withdrawal and local applicability; record any revision explicitly.')}</p><a className="underline" href={item.content.sourceUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{ui('Open original Canadian source')}</a></>:<>
      <p>{ui('Only saved PubMed IDs are sent. Rechecking never changes this snapshot, its review date or approval.')}</p>
      <Button variant="outline" disabled={client.busy} onClick={async()=>{setResult(null);const r=await client.run<Recheck>('research/recheck',{libraryId:item.id,libraryHash:item.hash,confirmed:true});if(r)setResult(r);}}>{ui('Recheck saved PubMed sources')}</Button>
    </>} <Button variant="outline" disabled={client.busy} onClick={()=>onLearn(item)}>{ui('Record learning from this appraisal')}</Button>
    {result&&<div role="status" className="space-y-3"><p>{ui('Source check time')}: {new Date(result.checkedAt).toLocaleString()}</p>{result.items.map(row=><article key={row.pmid} className="border p-2"><a className="underline" href={row.url} target="_blank" rel="noopener noreferrer" translate="no">{row.title}</a><p>{ui(row.changed?'Source changed — review the original publication.':'No metadata change detected — not proof of validity.')}</p><details><summary>{ui('Source hashes')}</summary><pre className="whitespace-pre-wrap break-words" translate="no">{row.previousHash}{'\n'}{row.currentHash}</pre></details>{row.notices.length?row.notices.map((n,i)=><p key={i} translate="no">{n}</p>):<p>{ui('No notices returned; this does not rule out corrections or retractions.')}</p>}</article>)}</div>}
    {client.error&&<p role="alert" lang="en">{client.error}</p>}
  </details>;
}
export function ResearchReviewInbox({onLearn}:{onLearn:(item:LibraryItem)=>void}){
  const ui=useUiTranslation(),[window,setWindow]=useState<'due'|'soon'|'all'>('due'),client=useWorkflowClient(`research-review:${window}`),[items,setItems]=useState<LibraryItem[]>([]),[today,setToday]=useState(''),[cursor,setCursor]=useState<{reviewBy:string;id:string}|null>(null);
  async function load(next?:typeof cursor){const r=await client.run<{items:LibraryItem[];today:string;nextCursor:typeof cursor}>('workbench-library/review-queue',{window,...(next?{cursor:next}:{})});if(r){setItems(r.items);setToday(r.today);setCursor(r.nextCursor);}}
  return <section className="min-w-0 space-y-3" aria-label={ui('Evidence review inbox')}><h2>{ui('Evidence review inbox')}</h2>
    <p>{ui('Latest owned evidence versions only. Archived or withdrawn material is not a review reminder.')}</p>
    <label>{ui('Review window')}<select className="block border rounded p-2" value={window} disabled={client.busy} onChange={e=>{setWindow(e.target.value as typeof window);setItems([]);setCursor(null);setToday('');}}>{([['due','Due today or overdue'],['soon','Next 30 days'],['all','All current entries']] as const).map(([value,label])=><option key={value} value={value}>{ui(label)}</option>)}</select></label>
    <Button disabled={client.busy} onClick={()=>void load()}>{ui('Load review inbox')}</Button>
    {today&&<p>{ui('Clinic date')}: {today}</p>}{today&&!items.length&&<p>{ui('No entries in this view.')}</p>}
    {items.map(item=><ResearchReviewCard key={item.id} item={item} onLearn={onLearn}/>)}
    {cursor&&<Button variant="outline" disabled={client.busy} onClick={()=>void load(cursor)}>{ui('Next page')}</Button>}
    {client.error&&<p role="alert" lang="en">{client.error}</p>}
  </section>;
}
