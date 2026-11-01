import {useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
interface Example {title:string;sourceUrl:string;publisher:string;version:string;checkedOn:string;hash:string;manualRequirements:string}
export function PublicFormExamples(){
  const ui=useUiTranslation(),client=useWorkflowClient('public-form-examples'),[data,setData]=useState<{items:Example[];blocked:Array<{title:string;sourceUrl:string;reason:string}>}|null>(null);
  return <details className="rounded border p-3 space-y-3"><summary>{ui('Public Canadian form examples')}</summary>
    <p>{ui('Technical examples only, not clinic-approved forms. Download the current blank original from its publisher, then upload it below. Suggested mappings appear only for the exact tested file.')}</p>
    <Button variant="outline" disabled={client.busy} onClick={async()=>{const r=await client.run<typeof data>('pdf/public-examples',{});if(r)setData(r);}}>{ui('Load public examples')}</Button>
    {data?.items.map(e=><article key={e.hash} className="border rounded p-3 space-y-2" lang="en"><a className="underline" href={e.sourceUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{e.title}</a><p>{e.publisher} · {e.version} · {e.checkedOn}</p><p>{e.manualRequirements}</p><code className="break-all text-xs" translate="no">{ui('SHA-256')}: {e.hash}</code></article>)}
    {data?.blocked.map(e=><article key={e.title} lang="en"><a className="underline" href={e.sourceUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{e.title}</a><p>{e.reason}</p></article>)}
    <p>{ui('Publisher criteria and destinations may change. Verify eligibility, attachments, disclosure scope and signatures before any manual release. This app does not submit the form.')}</p>
    {client.error&&<p role="alert" lang="en">{client.error}</p>}
  </details>;
}
