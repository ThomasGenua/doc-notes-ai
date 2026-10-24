import {useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
import type {PdfTemplate} from '@/lib/pdfForms';
interface Publication {id:string;series_id:string;version:number;name:string;practice_id:string;isOwner:boolean}
interface Page {items:Publication[];practices:Array<{practice_id:string;practice_name:string}>;nextCursor:string|null}
export function ClinicPdfLibrary({templates,onImport}:{templates:PdfTemplate[];onImport:(template:PdfTemplate)=>void}) {
  const ui=useUiTranslation(),client=useWorkflowClient('clinic-pdf-library');
  const [page,setPage]=useState<Page|null>(null),[practice,setPractice]=useState(''),[template,setTemplate]=useState(''),[previous,setPrevious]=useState(''),[confirmed,setConfirmed]=useState(false);
  const retry=useRef<{signature:string;id:string}|null>(null);
  const key=(body:unknown)=>{const signature=JSON.stringify(body);if(retry.current?.signature!==signature)retry.current={signature,id:crypto.randomUUID()};return retry.current.id;};
  async function load(cursor?:string){const data=await client.run<Page>('pdf-library/list',cursor?{cursor}:{});if(data)setPage(data);}
  return <details className="rounded border p-3 space-y-3"><summary>{ui('Clinic blank-form library')}</summary>
    <p>{ui('Share blank templates only. Patient answers stay private. Published versions never change; imported copies remain available if a template is withdrawn.')}</p>
    <Button variant="outline" disabled={client.busy} onClick={()=>void load()}>{ui('Load clinic form library')}</Button>
    {page?.items.map(row=><div className="rounded border p-2 space-x-2" key={row.id}><span>{row.name} · {ui('Version {version}',{version:row.version})}</span>
      <Button variant="outline" disabled={client.busy} onClick={async()=>{const data=await client.run<{template:PdfTemplate}>('pdf-library/import',{id:key({import:row.id}),publicationId:row.id,confirmed:true});if(data)onImport(data.template);}}>{ui('Copy to my templates')}</Button>
      {row.isOwner && <Button variant="outline" disabled={client.busy} onClick={async()=>{if(!window.confirm(ui('Withdraw this template family from the clinic library? Existing private copies are retained.')))return;const data=await client.run('pdf-library/withdraw',{id:row.id,confirmed:true});if(data)await load();}}>{ui('Withdraw published template')}</Button>}
    </div>)}
    {page?.nextCursor && <Button variant="outline" disabled={client.busy} onClick={()=>void load(page.nextCursor!)}>{ui('Next page')}</Button>}
    {page && !page.items.length && <p>{ui('No shared blank templates on this page.')}</p>}
    {page && page.practices.length>0 && <fieldset disabled={client.busy} className="space-y-2">
      <label className="block">{ui('Practice')}<select className="block border bg-background p-2" value={practice} onChange={e=>{setPractice(e.target.value);setPrevious('');setConfirmed(false);}}><option value="">{ui('Choose a practice')}</option>{page.practices.map(p=><option key={p.practice_id} value={p.practice_id}>{p.practice_name}</option>)}</select></label>
      <label className="block">{ui('Blank template to publish')}<select className="block border bg-background p-2" value={template} onChange={e=>{setTemplate(e.target.value);setConfirmed(false);}}><option value="">{ui('Choose a template')}</option>{templates.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
      <label className="block">{ui('Publication version')}<select className="block border bg-background p-2" value={previous} onChange={e=>{setPrevious(e.target.value);setConfirmed(false);}}><option value="">{ui('New template family')}</option>{page.items.filter(p=>p.isOwner&&p.practice_id===practice).map(p=><option key={p.id} value={p.id}>{p.name} · {ui('Next version after {version}',{version:p.version})}</option>)}</select></label>
      <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} />{ui('I checked that this template is blank and contains no patient information. Share it with active members of this practice.')}</label>
      <Button disabled={!confirmed||!practice||!template} onClick={async()=>{const body={templateId:template,practiceId:practice,previousId:previous||null,blankConfirmed:true};const data=await client.run('pdf-library/publish',{...body,id:key(body)});if(data){setConfirmed(false);setPrevious('');await load();}}}>{ui('Publish blank template version')}</Button>
    </fieldset>}
    {client.error && <p role="alert">{ui(client.error)}</p>}
  </details>;
}
