import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useWorkflowClient, saveWorkflowPdf, type ClinicalSource } from '@/lib/connectedWorkflows';
import { usePdfDraft } from '@/hooks/usePdfDraft';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useAuth } from '@/hooks/useAuth';
import { emitPilotMetric } from '@/lib/pilotMetrics';
import type { OpenPdfDraft, PdfDraft, PdfTemplate, PdfDraftVersion } from '@/lib/pdfForms';
import { ConnectedSourcePicker } from './ConnectedSourcePicker';
import { PdfPagePreview } from './PdfPagePreview';
import { FormRenewalComparison } from './FormRenewalComparison';
interface Proposal { fieldId:string;value:string;evidence:Array<{sourceId:string;excerpt:string}>;conflict:{summary:string}|null;limitation:string|null }

export function PdfFormEditor({patientId,template,initial,onDirty,onClose}: {patientId:string;template:PdfTemplate;initial:PdfDraft;onDirty:(dirty:boolean)=>void;onClose:()=>void}) {
  const {user}=useAuth();
  const ui=useUiTranslation(), client=useWorkflowClient(`${patientId}:${initial.id}`), draft=usePdfDraft(initial,user?.id);
  const {answers,reviewed}=draft;
  const [sources,setSources]=useState<ClinicalSource[]>([]),[proposals,setProposals]=useState<Proposal[]>([]),[approved,setApproved]=useState(false),[copyId,setCopyId]=useState(()=>crypto.randomUUID());
  const [preview,setPreview]=useState(''),[previewPage,setPreviewPage]=useState(1),[notice,setNotice]=useState(''),[previewReady,setPreviewReady]=useState(false);
  const [versions,setVersions]=useState<PdfDraftVersion[]>([]),[historyBefore,setHistoryBefore]=useState<number|null>(null),[serverDraft,setServerDraft]=useState<PdfDraft|null>(null);
  const [resolutions,setResolutions]=useState<Record<string,'local'|'server'>>({});
  const [downloadCopy,setDownloadCopy]=useState<{pdfBase64:string;fileName:string}|null>(null);
  const [exportState,setExportState]=useState<'idle'|'preparing'|'failed'|'ready'>('idle');
  const [clock,setClock]=useState(Date.now);
  const exporting=useRef(false),mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  useEffect(()=>{
    setClock(Date.now());
    if(client.retryAt<=Date.now())return;
    const timer=setInterval(()=>{setClock(Date.now());if(Date.now()>=client.retryAt)clearInterval(timer);},250);
    return()=>clearInterval(timer);
  },[client.retryAt]);
  const retrySeconds=Math.max(0,Math.ceil((client.retryAt-clock)/1000));
  useEffect(()=>onDirty(draft.dirty),[draft.dirty,onDirty]);
  const changed=()=>{setApproved(false);setCopyId(crypto.randomUUID());setPreview('');setPreviewReady(false);setNotice('');setDownloadCopy(null);setExportState('idle');client.setError('');};
  const answer=(name:string,value:string)=>{draft.update({answers:{...answers,[name]:value},reviewed:reviewed.filter(n=>n!==name)});changed();};
  const blocked=draft.status==='conflict'||draft.status==='discarded';
  async function history(before?:number) {
    const data=await client.run<OpenPdfDraft>('pdf/open-draft',{patientId,id:initial.id,...(before?{historyBefore:before}:{})});
    if(data){setVersions(before?[...versions,...data.versions]:data.versions);setHistoryBefore(data.historyBefore);setServerDraft(data.item);setResolutions({});}
  }
  function download(data:{pdfBase64:string;fileName:string}) {
    try {
      saveWorkflowPdf(data);client.setError('');
      setNotice('Reviewed PDF archived. Check that the download completed. Nothing was sent or signed.');
    } catch {
      emitPilotMetric(user?.id,'pdf_export_failed');
      setNotice('Reviewed PDF archived. The browser download could not be started. Download the same archived PDF again.');
    }
  }
  async function exportPdf() {
    if(exporting.current||client.busy||blocked||!approved||!previewReady||reviewed.length!==template.fields.length||retrySeconds>0||downloadCopy)return;
    exporting.current=true;setExportState('preparing');setNotice('');
    try {
      // Reuse this identity after any unconfirmed request: the server either
      // creates this reviewed copy once or returns its exact archived bytes.
      const data=await client.run<{pdfBase64:string;fileName:string}>('pdf/export',{id:copyId,patientId,templateId:template.id,answers,reviewed,approved});
      if(!mounted.current)return;
      if(!data){setExportState('failed');emitPilotMetric(user?.id,'pdf_export_failed');return;}
      setDownloadCopy(data);setExportState('ready');download(data);
    } finally {exporting.current=false;}
  }
  return <section className="space-y-4" aria-label={template.name}>
    <h3 className="font-semibold">{template.name}</h3>
    <p role="status">{ui(({saved:'Draft saved',unsaved:'Unsaved form changes',saving:'Saving form…',failed:'Form save failed',conflict:'Form changed elsewhere',discarded:'Draft discarded'} as const)[draft.status])}</p>
    <p className="text-sm">{ui('Saving a draft does not approve, sign or send this form. Save before leaving; only confirmed saves can be recovered.')}</p>
    {draft.error && <p role="alert">{ui(draft.error)}</p>}
    {draft.status==='conflict'&&<section className="border rounded p-3 space-y-2"><h4>{ui('Compare conflicting answers')}</h4><Button variant="outline" disabled={client.busy} onClick={()=>void history()}>{ui('Load current saved answers')}</Button>
      {serverDraft&&<><p>{ui('Choose each changed answer. Resolving a conflict clears all field reviews and approval.')}</p>
        {template.fields.filter(field=>(answers[field.name]??'')!==(serverDraft.answers[field.name]??'')).map(field=><fieldset key={field.name} className="border rounded p-2"><legend>{field.label}</legend>
          <label className="block"><input type="radio" name={`resolve-${field.name}`} checked={resolutions[field.name]==='local'} onChange={()=>setResolutions({...resolutions,[field.name]:'local'})}/>{ui('This screen')}<span className="block whitespace-pre-wrap" translate="no">{answers[field.name]??''}</span></label>
          <label className="block"><input type="radio" name={`resolve-${field.name}`} checked={resolutions[field.name]==='server'} onChange={()=>setResolutions({...resolutions,[field.name]:'server'})}/>{ui('Saved version')}<span className="block whitespace-pre-wrap" translate="no">{serverDraft.answers[field.name]??''}</span></label>
        </fieldset>)}
        <Button disabled={serverDraft.state!=='draft'||template.fields.some(field=>(answers[field.name]??'')!==(serverDraft.answers[field.name]??'')&&!resolutions[field.name])} onClick={()=>{
          const merged=Object.fromEntries(template.fields.map(field=>[field.name,(resolutions[field.name]==='server'?serverDraft.answers[field.name]:answers[field.name])??'']));
          if(draft.resolveConflict(serverDraft,merged)){changed();setServerDraft(null);}
        }}>{ui('Use chosen answers and review again')}</Button>
      </>}
    </section>}
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" disabled={client.busy||blocked||draft.status==='saving'} onClick={()=>void draft.save()}>{ui('Save form now')}</Button>
      <Button variant="outline" disabled={client.busy||!draft.version} onClick={()=>void history()}>{ui('View saved versions')}</Button>
      <Button variant="outline" disabled={client.busy||blocked||draft.status==='saving'} onClick={async()=>{if(!window.confirm(ui('Discard this unfinished form? Its saved history is retained.')))return;const saved=await draft.save();if(saved && await draft.save(true))onClose();}}>{ui('Discard unfinished form')}</Button>
    </div>
    {versions.length>0 && <details open className="rounded border p-2"><summary>{ui('Saved form versions')}</summary>
      {serverDraft && <div className="whitespace-pre-wrap rounded border p-2"><strong>{ui('Latest saved answers')}</strong>{Object.entries(serverDraft.answers).map(([key,value])=><p key={key}>{template.fields.find(f=>f.name===key)?.label ?? key}: {value}</p>)}</div>}
      {versions.map(v=><div key={v.version} className="my-2 rounded border p-2"><span>{ui('Version {version}',{version:v.version})} · {new Date(v.created_at).toLocaleString()}</span>
        <details><summary>{ui('Inspect answers')}</summary>{Object.entries(v.answers).map(([key,value])=><p className="whitespace-pre-wrap" key={key}>{template.fields.find(f=>f.name===key)?.label ?? key}: {value}</p>)}</details>
        <Button variant="outline" disabled={client.busy||blocked} onClick={()=>{if(!window.confirm(ui('Replace the current answers with this saved version? Review is required again.')))return;draft.update({answers:v.answers,reviewed:[]});changed();}}>{ui('Restore for review')}</Button>
      </div>)}
      {historyBefore && <Button variant="outline" disabled={client.busy} onClick={()=>void history(historyBefore)}>{ui('Older versions')}</Button>}
    </details>}
    <fieldset disabled={client.busy||blocked} className="space-y-4">
      <FormRenewalComparison patientId={patientId} template={template} answers={answers} onUse={answer}/>
      <ConnectedSourcePicker patientId={patientId} selected={sources} onChange={v=>{setSources(v);setProposals([]);}} disabled={client.busy} />
      <Button variant="outline" disabled={!sources.length||!template.fields.some(f=>f.answerKind==='factual')} onClick={async()=>{const data=await client.run<{proposals:Proposal[]}>('pdf/draft',{patientId,templateId:template.id,sources:sources.map(({id,kind})=>({id,kind}))});if(data)setProposals(data.proposals);}}>{ui('Suggest factual answers from selected records')}</Button>
      <p>{ui('Review suggestions against their quotes. No answer is accepted automatically.')}</p>
      {template.fields.map(field=>{const proposal=proposals.find(p=>p.fieldId===field.name);return <fieldset key={field.name} className="space-y-2 rounded border p-3">
        <legend>{field.label}{field.required?' *':''} · {ui(field.answerKind==='judgment'?'clinician-entered':'factual')}</legend>
        {proposal && <div className="rounded bg-muted p-2"><p className="whitespace-pre-wrap">{ui('Suggestion')}: {proposal.value||ui('Not answered')}</p>{proposal.evidence.map((ref,i)=><blockquote key={i} className="whitespace-pre-wrap text-sm">{ref.excerpt} · {ref.sourceId}</blockquote>)}{proposal.conflict && <p role="alert">{proposal.conflict.summary}</p>}{proposal.limitation && <p>{proposal.limitation}</p>}
          <Button variant="outline" disabled={!proposal.value||Boolean(proposal.conflict)} onClick={()=>answer(field.name,proposal.value)}>{ui('Use suggestion for review')}</Button></div>}
        <label className="block">{ui('Answer')}{field.type==='checkbox' ? <select className="block w-full rounded border bg-background p-2" value={answers[field.name]??''} onChange={e=>answer(field.name,e.target.value)}><option value="">{ui('Not answered')}</option><option value="true">{ui('Checked')}</option><option value="false">{ui('Unchecked')}</option></select>
          : field.type==='choice' ? <select className="block w-full rounded border bg-background p-2" value={answers[field.name]??''} onChange={e=>answer(field.name,e.target.value)}><option value="">{ui('Not answered')}</option>{field.options?.map(value=><option key={value} value={value}>{value}</option>)}</select>
          : <textarea className="block w-full rounded border bg-background p-2" maxLength={3000} value={answers[field.name]??''} onChange={e=>answer(field.name,e.target.value)} />}</label>
        <label><input type="checkbox" checked={reviewed.includes(field.name)} onChange={e=>{draft.update({answers,reviewed:e.target.checked?[...reviewed,field.name]:reviewed.filter(n=>n!==field.name)});setApproved(false);}} /> {ui('I reviewed this answer, or intentionally left this optional field blank.')}</label>
      </fieldset>;})}
      <Button variant="outline" onClick={async()=>{const data=await client.run<{pdfBase64:string;fileName:string}>('pdf/preview',{id:copyId,patientId,templateId:template.id,answers,reviewed,approved:false});if(data){setPreview(data.pdfBase64);setPreviewPage(1);}}}>{ui('Preview layout in this app')}</Button>
      {preview && <div><label>{ui('Preview page')}<input className="ml-2 w-20 border p-1" min={1} max={20} type="number" value={previewPage} onChange={e=>{setApproved(false);setPreviewReady(false);setPreviewPage(Math.max(1,Number(e.target.value)||1));}} /></label><PdfPagePreview base64={preview} page={previewPage} onReady={setPreviewReady} /></div>}
      <label className="flex items-start gap-2"><input type="checkbox" checked={approved} disabled={reviewed.length!==template.fields.length||!previewReady} onChange={e=>setApproved(e.target.checked)} />{ui('I reviewed every field and checked the PDF layout. Approve these exact answers for export.')}</label>
      <Button type="button" disabled={!approved||reviewed.length!==template.fields.length||!previewReady||retrySeconds>0||Boolean(downloadCopy)} onClick={()=>void exportPdf()}>{ui(exportState==='failed'?'Retry PDF export':'Export reviewed original-layout PDF')}</Button>
      {downloadCopy && <Button type="button" variant="outline" onClick={()=>download(downloadCopy)}>{ui('Download the same archived PDF again')}</Button>}
    </fieldset>
    {exportState==='preparing'&&<p role="status">{ui('Preparing reviewed PDF…')}</p>}
    {exportState==='failed'&&<p role="alert">{ui('Export was not confirmed. Your answers and review are kept. Retry uses the same copy.')}</p>}
    {retrySeconds>0&&<p role="status">{ui('Please wait {seconds} seconds before retrying.',{seconds:retrySeconds})}</p>}
    {client.error && <p role="alert">{ui(client.error)}</p>}{notice && <p role="status">{ui(notice)}</p>}
  </section>;
}
