import {useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {saveWorkflowPdf,useWorkflowClient} from '@/lib/connectedWorkflows';
import type {PdfTemplate} from '@/lib/pdfForms';
interface Pack {key:string;version:number;title:string;description:string;fields:Array<{name:string;label:string;kind:string;hint:string}>}
export function ClinicFormPacks({onImport}:{onImport:(template:PdfTemplate)=>void}){
  const ui=useUiTranslation(),client=useWorkflowClient('clinic-form-packs');
  const [packs,setPacks]=useState<Pack[]|null>(null),[confirmed,setConfirmed]=useState<string[]>([]);
  return <details className="rounded border p-3 space-y-3"><summary className="font-medium">{ui('Ready-to-use clinic form packs')}</summary>
    <p>{ui('English clinic worksheets, not official government, provincial or insurer forms. Check the required official form separately. Judgment fields are never AI-drafted.')}</p>
    <Button variant="outline" disabled={client.busy} onClick={async()=>{const data=await client.run<{items:Pack[]}>('form-packs/list',{});if(data)setPacks(data.items);}}>{ui('Browse clinic form packs')}</Button>
    {packs?.map(pack=><article key={`${pack.key}:${pack.version}`} className="rounded border p-3 space-y-2"><h4 translate="no">{pack.title} · v{pack.version} · {ui('English')}</h4><p translate="no">{pack.description}</p>
      <details><summary>{ui('Review included fields')}</summary><ul>{pack.fields.map(field=><li key={field.name} className="py-1"><strong translate="no">{field.label}</strong> · {ui(field.kind==='factual'?'Documented fact — drafting allowed':'Clinician judgment — never AI-drafted')}<p translate="no">{field.hint}</p></li>)}</ul></details>
      <Button variant="outline" disabled={client.busy} onClick={async()=>{const data=await client.run<{pdfBase64:string;fileName:string}>('form-packs/preview',{key:pack.key,version:pack.version});if(data)saveWorkflowPdf(data);}}>{ui('Download blank preview')}</Button>
      <label className="flex gap-2"><input type="checkbox" disabled={client.busy} checked={confirmed.includes(pack.key)} onChange={e=>setConfirmed(e.target.checked?[...confirmed,pack.key]:confirmed.filter(key=>key!==pack.key))}/>{ui('I reviewed this worksheet and its limitations. Import a private, versioned copy for my clinic workflow.')}</label>
      <Button disabled={client.busy||!confirmed.includes(pack.key)} onClick={async()=>{const data=await client.run<{template:PdfTemplate}>('form-packs/import',{key:pack.key,version:pack.version,confirmed:true});if(data){onImport(data.template);setConfirmed(confirmed.filter(key=>key!==pack.key));}}}>{ui('Import clinic form pack')}</Button>
    </article>)}
    {client.error&&<p role="alert">{ui(client.error)}</p>}
  </details>;
}
