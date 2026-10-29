import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useWorkflowClient, saveWorkflowPdf } from '@/lib/connectedWorkflows';
import { PdfVisualMapper } from './PdfVisualMapper';
import { PdfFormEditor } from './PdfFormEditor';
import { ClinicPdfLibrary } from './ClinicPdfLibrary';
import { ClinicFormPacks } from './ClinicFormPacks';
import { CareCatalog } from './CareCatalog';
import {PublicFormExamples} from './PublicFormExamples';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import type { PdfField as Field, PdfTemplate as Template, PdfDraft, OpenPdfDraft } from '@/lib/pdfForms';
import { unsavedWork } from '@/lib/unsavedWork';
import { useUnsavedWork } from '@/hooks/useUnsavedWork';



export function OriginalPdfForms({ patientId,onDirty }: { patientId: string;onDirty?:(dirty:boolean)=>void }) {
  const ui = useUiTranslation();
  const [draft, setDraft] = useState<PdfDraft|null>(null), [dirty, setDirty] = useState(false);
  useEffect(()=>onDirty?.(dirty),[dirty,onDirty]);
  const [drafts,setDrafts] = useState<Array<{id:string;name:string;updated_at:string}>>([]), [copies,setCopies]=useState<Array<{id:string;name:string;created_at:string;archived:boolean;rendered_sha256:string|null}>>([]);
  const [draftCursor,setDraftCursor]=useState<string|null>(null), [copyCursor,setCopyCursor]=useState<string|null>(null);
  const uploadEpoch = useRef(0);
  useEffect(() => () => { uploadEpoch.current++; }, [patientId]);
  const client = useWorkflowClient(patientId), [templates, setTemplates] = useState<Template[]>([]), [template, setTemplate] = useState<Template | null>(null);
  const [original, setOriginal] = useState(''), [name, setName] = useState(''), [fields, setFields] = useState<Field[]>([]), [pages, setPages] = useState<Array<{ page: number; width: number; height: number }>>([]), [blank, setBlank] = useState(false), [templateId, setTemplateId] = useState(() => crypto.randomUUID());
  const [notice,setNotice] = useState('');
  const [publicExample,setPublicExample]=useState<{title:string;checkedOn:string;manualRequirements:string;fields:Field[]}|null>(null);
  const templateSaved = useRef<string | null>(null), abandoned = useRef(false);
  const savingTemplate = useRef<Promise<Template | null> | null>(null);
  const layoutKey = JSON.stringify([original,name,fields]);
  const saveTemplate = (): Promise<Template | null> => {
    if (savingTemplate.current) return savingTemplate.current;
    if (abandoned.current || !blank || !fields.length || !name.trim()) return Promise.resolve(null);
    const run = async () => {
      const data = await client.run<{id:string}>('pdf/save', {id:templateId,name,original,fields,blankConfirmed:blank});
      if (!data || abandoned.current) return null;
      const saved = {id:data.id,name,fields}; templateSaved.current = layoutKey;
      setTemplates(previous=>[...previous.filter(t=>t.id!==saved.id),saved]); setNotice('Blank PDF template saved.');
      return saved;
    };
    savingTemplate.current = run().finally(()=>{savingTemplate.current=null;}); return savingTemplate.current;
  };
  useUnsavedWork(`pdf-layout:${patientId}`, {
    dirty:()=>!abandoned.current && Boolean(original) && templateSaved.current!==layoutKey,
    save:async()=>Boolean(await saveTemplate()),
    discard:async()=>{await savingTemplate.current;if(abandoned.current)return;uploadEpoch.current++;templateSaved.current=layoutKey;setOriginal('');setFields([]);setPages([]);setBlank(false);},
    abandon:()=>{abandoned.current=true;uploadEpoch.current++;client.invalidate();},
  });
  const canLeave = () => unsavedWork.request(()=>{});
  const choose = async (value: Template) => {
    if(value.fields.some(field=>!field.type&&!field.placement)){
      const data=await client.run<{template:Template}>('pdf/template',{patientId,templateId:value.id});if(!data)return;value=data.template;
    }
    if(!await canLeave()) return;setTemplate(value);setDraft({id:crypto.randomUUID(),patient_id:patientId,template_id:value.id,answers:{},reviewed:[],state:'draft',version:0});setDirty(false);setNotice('');
  };
  async function upload(file: File | undefined) {
    if (!file) return;
    if (!await canLeave()) return;
    const epoch = ++uploadEpoch.current;
    setOriginal(''); setFields([]); setPages([]); setBlank(false); setPublicExample(null); setTemplateId(crypto.randomUUID());
    if (file.size > 3 * 1024 * 1024) { client.setError('Choose a blank PDF no larger than 3 MB.'); return; }
    const reader = new FileReader();
    reader.onload = async () => {
      if (epoch !== uploadEpoch.current) return;
      const base64 = String(reader.result).split(',')[1];
      const data = await client.run<{ fields: Field[]; pages: typeof pages;publicExample?:typeof publicExample }>('pdf/inspect', { original: base64 });
      if (data && epoch === uploadEpoch.current) { setOriginal(base64); setName(file.name.replace(/\.pdf$/i, '')); setFields(data.fields); setPages(data.pages);setPublicExample(data.publicExample??null); }
    };
    reader.onerror = () => { if (epoch === uploadEpoch.current) client.setError('The selected file could not be read.'); }; reader.readAsDataURL(file);
  }
  const updateField = (index: number, change: Partial<Field>) => { setFields(previous => previous.map((field, i) => i === index ? { ...field, ...change } : field)); setBlank(false); setTemplateId(crypto.randomUUID()); };
  return <section className="space-y-4" aria-label={ui("Original PDF forms")}>
    <p>{ui("Complete the clinic’s original PDF layout. Templates must be blank and free of patient data. Exports remain editable; this does not sign or send a form.")}</p>
    <Button variant="outline" disabled={client.busy} onClick={async () => { const data = await client.run<{ items: Template[] }>('pdf/list', {}); if (data) setTemplates(data.items); }}>{ui("Load saved PDF templates")}</Button>
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" disabled={client.busy} onClick={async()=>{const data=await client.run<{items:typeof drafts;nextCursor:string|null}>('pdf/drafts',{patientId});if(data){setDrafts(data.items);setDraftCursor(data.nextCursor);}}}>{ui('Resume saved forms')}</Button>
      <Button variant="outline" disabled={client.busy} onClick={async()=>{const data=await client.run<{items:typeof copies;nextCursor:string|null}>('pdf/history',{patientId});if(data){setCopies(data.items);setCopyCursor(data.nextCursor);}}}>{ui('Completed form history')}</Button>
    </div>
    {drafts.map(row=><div key={row.id} className="flex items-center gap-2"><span>{row.name} · {new Date(row.updated_at).toLocaleString()}</span><Button variant="outline" disabled={client.busy} onClick={async()=>{if(!await canLeave())return;const data=await client.run<OpenPdfDraft>('pdf/open-draft',{patientId,id:row.id});if(data){setTemplate(data.template);setDraft(data.item);setDirty(false);}}}>{ui('Resume draft')}</Button></div>)}
    {draftCursor && <Button variant="outline" disabled={client.busy} onClick={async()=>{const data=await client.run<{items:typeof drafts;nextCursor:string|null}>('pdf/drafts',{patientId,cursor:draftCursor});if(data){setDrafts([...drafts,...data.items]);setDraftCursor(data.nextCursor);}}}>{ui('More drafts')}</Button>}
    {copies.map(row=><div key={row.id} className="flex flex-wrap items-center gap-2"><span>{row.name} · {new Date(row.created_at).toLocaleString()}</span><span>{ui(row.archived?'Exact archived PDF':'Legacy copy — regenerated from saved answers')}</span>{row.rendered_sha256&&<code className="break-all text-xs" translate="no">{`SHA-256: ${row.rendered_sha256}`}</code>}<Button variant="outline" disabled={client.busy} onClick={async()=>{const data=await client.run<{pdfBase64:string;fileName:string}>('pdf/reexport',{patientId,id:row.id});if(data)saveWorkflowPdf(data);}}>{ui('Download reviewed copy')}</Button></div>)}
    {copyCursor && <Button variant="outline" disabled={client.busy} onClick={async()=>{const data=await client.run<{items:typeof copies;nextCursor:string|null}>('pdf/history',{patientId,cursor:copyCursor});if(data){setCopies([...copies,...data.items]);setCopyCursor(data.nextCursor);}}}>{ui('More completed forms')}</Button>}
    {templates.length > 0 && <label className="block">{ui("Saved template")}<select className="block w-full rounded border bg-background p-2" disabled={client.busy} value={template?.id ?? ''} onChange={e => { const value = templates.find(t => t.id === e.target.value); if (value) choose(value); }}><option value="">{ui("Choose a template")}</option>{templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>}
    <ClinicPdfLibrary templates={templates} onImport={saved=>{setTemplates(previous=>[...previous.filter(t=>t.id!==saved.id),saved]);setNotice('Blank template copied to your private library.');}} />
    <ClinicFormPacks onImport={saved=>{setTemplates(previous=>[...previous.filter(t=>t.id!==saved.id),saved]);setNotice('Clinic worksheet imported. Choose it from saved templates to start.');}} />
    <PublicFormExamples/>
    <CareCatalog kind="form" templates={templates} onChoose={entry=>{const value=templates.find(t=>t.id===entry.template_id);if(value)void choose(value);else client.setError('Refresh saved templates before opening this catalog entry.');}}/>
    <details className="rounded border p-3"><summary className="cursor-pointer font-medium">{ui("Add a reusable blank PDF")}</summary>
      <fieldset className="space-y-3 pt-3" disabled={client.busy}>
        <label className="block">{ui("Blank PDF (maximum 3 MB, 20 pages)")}<input className="block" type="file" accept="application/pdf" onChange={e => void upload(e.target.files?.[0])} /></label>
        {original && <>
          {publicExample&&<section className="rounded border p-3 space-y-2"><h4>{ui('Exact public example matched')}</h4><p lang="en">{publicExample.title} · {publicExample.checkedOn}</p><p lang="en">{publicExample.manualRequirements}</p><p>{ui('Review every suggested mapping and the full rendered form. Signatures are not mapped; technical compatibility is not clinical approval.')}</p><Button variant="outline" disabled={fields.length>0} onClick={()=>{setFields(publicExample.fields);setBlank(false);setTemplateId(crypto.randomUUID());}}>{ui('Use suggested mappings for review')}</Button></section>}
          <label className="block">{ui("Template name")}<input className="block w-full rounded border bg-background p-2" maxLength={160} value={name} onChange={e => { setName(e.target.value); setTemplateId(crypto.randomUUID()); }} /></label>
          <PdfVisualMapper original={original} fields={fields} onChange={updateField} />
          <p className="text-sm">{pages.map(p => ui('Page {page}: {width} × {height} points',{page:p.page,width:p.width,height:p.height})).join('; ')}</p>
          {fields.map((field, index) => <fieldset className="rounded border p-2 space-y-2" key={field.name}>
            <legend>{field.name}</legend>
            <label className="block">{ui("Field label")}<input className="block w-full rounded border bg-background p-2" value={field.label} maxLength={200} onChange={e => updateField(index, { label: e.target.value })} /></label>
            <label className="block">{ui("Answer type")}<select className="ml-2 rounded border bg-background p-2" value={field.answerKind} onChange={e => updateField(index, { answerKind: e.target.value as Field['answerKind'] })}><option value="judgment">{ui("Clinician judgment — never AI-drafted")}</option><option value="factual">{ui("Documented fact — drafting allowed")}</option></select></label>
            <label><input type="checkbox" checked={field.required} onChange={e => updateField(index, { required: e.target.checked })} /> {ui("Required")}</label>
            {field.placement && <div className="flex flex-wrap gap-2">{(['page','x','y','width','height'] as const).map(key => <label key={key}>{ui({page:'Page',x:'X coordinate',y:'Y coordinate',width:'Field width',height:'Field height'}[key])}<input className="block w-20 rounded border bg-background p-1" type="number" value={field.placement![key]} onChange={e => updateField(index, { placement: { ...field.placement!, [key]: Number(e.target.value) } })} /></label>)}<label><input type="checkbox" checked={field.placement.multiline} onChange={e => updateField(index, { placement: { ...field.placement!, multiline: e.target.checked } })} /> {ui("Multiple lines")}</label></div>}
            {field.placement && <Button type="button" variant="outline" onClick={()=>{setFields(fields.filter((_,i)=>i!==index));setBlank(false);setTemplateId(crypto.randomUUID());}}>{ui('Remove positioned field')}</Button>}
          </fieldset>)}
          <Button type="button" variant="outline" disabled={fields.length >= 100} onClick={() => { setFields([...fields, { name: `clinic_${crypto.randomUUID()}`, label: ui('New field'), answerKind: 'judgment', required: false, placement: { page: 1, x: 50, y: 100, width: 300, height: 50, multiline: true } }]); setBlank(false); setTemplateId(crypto.randomUUID()); }}>{ui("Add positioned text field")}</Button>
          <label className="flex items-start gap-2"><input type="checkbox" checked={blank} onChange={e => setBlank(e.target.checked)} />{ui("This is a blank, unsigned template with no patient information. I checked every field mapping and answer type.")}</label>
          <Button disabled={!blank || !fields.length || !name.trim()} onClick={async () => { const saved=await saveTemplate();if(saved){setOriginal('');void choose(saved);} }}>{ui("Save reusable PDF template")}</Button>
        </>}
      </fieldset>
    </details>
    {template && draft && <PdfFormEditor key={`${patientId}:${draft.id}:${draft.version}`} patientId={patientId} template={template} initial={draft} onDirty={setDirty}
      onClose={()=>{setTemplate(null);setDraft(null);setDirty(false);}} />}
    {client.error && <p role="alert">{ui(client.error)}</p>}{notice && <p role="status">{ui(notice)}</p>}
  </section>;
}
