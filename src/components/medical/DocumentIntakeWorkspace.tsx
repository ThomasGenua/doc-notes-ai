import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useAuth} from '@/hooks/useAuth';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useUnsavedWork} from '@/hooks/useUnsavedWork';
import {unsavedWork} from '@/lib/unsavedWork';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
import {supabase} from '@/integrations/supabase/client';
import {PdfPagePreview} from './PdfPagePreview';
const categories={general:'General document',lab:'Lab document',imaging:'Imaging document',referral:'Referral document',discharge:'Discharge document'};
type Category=keyof typeof categories;
interface Draft {pages:number[];patientId:string|null;title:string;category:Category}
interface Intake {id:string;file_name:string;page_count:number;version:number;state:string;pages:Array<{page:number;text:string}>;draft?:Partial<Draft>}
interface Patient {id:string;first_name:string;last_name:string;date_of_birth:string|null;date_found?:boolean;identityHash:string}
interface Detail {item:Intake;filings:Array<{id:string;intake_id:string;document_id:string;page_numbers:number[];first_name:string;last_name:string;file_name:string}>;duplicates:Array<{id:string;file_name:string;state:string}>;duplicatesLimited:boolean}
interface Queue {items:Intake[];nextCursor:string|null}
export function DocumentIntakeWorkspace(){const {user}=useAuth();return user?<IntakeQueue key={user.id} owner={user.id}/>:null;}
function IntakeQueue({owner}:{owner:string}){
  const ui=useUiTranslation(),client=useWorkflowClient(`${owner}:intake`),[queue,setQueue]=useState<Queue|null>(null),[state,setState]=useState('held'),[selected,setSelected]=useState<string|null>(null),[notice,setNotice]=useState(''),[uploading,setUploading]=useState(false);
  const uploads=useRef<Array<{id:string;file:File;key?:string;done?:boolean}>>([]),[pending,setPending]=useState(0),uploadPromise=useRef<Promise<boolean>|null>(null),abandoned=useRef(false);
  async function load(cursor?:string){const data=await client.run<Queue>('document-intake/list',{state,...(cursor?{cursor}:{})});if(data)setQueue(data);}
  async function uploadOnce(){if(abandoned.current)return false;setUploading(true);let success=true;
    try{for(const item of uploads.current){if(abandoned.current)return false;if(item.done)continue;
      if(!item.key){const result=await supabase.storage.from('patient-documents').upload(`${owner}/${item.id}.pdf`,item.file);if(result.error||!result.data?.path){client.setError(result.error?.message??'Upload could not be confirmed.');success=false;break;}item.key=result.data.path;}
      if(abandoned.current)return false;
      const result=await client.run('document-intake/register',{id:item.id,key:item.key,fileName:item.file.name});if(!result){success=false;break;}item.done=true;
    }}finally{setPending(uploads.current.filter(item=>!item.done).length);setUploading(false);}
    if(success&&!abandoned.current){setNotice(ui('Uploaded to the identity holding queue. Nothing was filed into a chart.'));await load();}return success;
  }
  function upload(){if(uploadPromise.current)return uploadPromise.current;uploadPromise.current=uploadOnce().finally(()=>{uploadPromise.current=null;});return uploadPromise.current;}
  useUnsavedWork(`intake-uploads:${owner}`,{dirty:()=>!abandoned.current&&(!!uploadPromise.current||uploads.current.some(item=>!item.done)),save:upload,discard:async()=>{await uploadPromise.current;uploads.current=[];setPending(0);},abandon:()=>{abandoned.current=true;uploads.current=[];client.invalidate();}});
  return <details className="rounded border p-4 space-y-3"><summary className="font-medium cursor-pointer">{ui('Incoming document sorting')}</summary>
    <p>{ui('Hold uncertain identity documents outside patient charts. Suggestions never file a document automatically.')}</p>
    <label className="block">{ui('Incoming PDFs')}<input type="file" accept="application/pdf" multiple disabled={uploading||client.busy||pending>0} onChange={e=>{
      const files=Array.from(e.target.files??[]);e.target.value='';if(files.length>5||files.some(file=>file.size>10*1024*1024||!file.size)){client.setError('Select up to 5 PDFs, each no larger than 10 MB.');return;}
      uploads.current=files.map(file=>({id:crypto.randomUUID(),file}));setPending(files.length);setNotice('');
    }}/></label>
    <p>{ui('Static PDFs only: up to 20 pages each. Forms, digital signatures and active PDFs use their existing workflows.')}</p>
    <Button disabled={!pending||uploading||client.busy} onClick={()=>void upload()}>{ui('Upload or retry pending files')} ({pending})</Button>
    <label className="block">{ui('Sorting queue')}<select value={state} disabled={uploading||client.busy} onChange={e=>{setState(e.target.value);setQueue(null);}} className="border rounded p-2 bg-background"><option value="held">{ui('Identity holding queue')}</option><option value="filed">{ui('Fully filed')}</option><option value="dismissed">{ui('Dismissed intake')}</option></select></label>
    <Button variant="outline" disabled={client.busy||uploading} onClick={()=>void load()}>{ui('Refresh sorting queue')}</Button>
    {queue&&<><ul>{queue.items.map(item=><li key={item.id} className="border rounded p-2 flex gap-2 items-center"><span translate="no">{item.file_name}</span><span>{item.page_count} {ui('pages')}</span><Button variant="outline" disabled={client.busy||uploading} onClick={()=>void unsavedWork.request(()=>setSelected(item.id))}>{ui('Sort document')}</Button></li>)}</ul>{!queue.items.length&&<p>{ui('No documents on this page.')}</p>}{queue.nextCursor&&<Button variant="outline" onClick={()=>void load(queue.nextCursor!)}>{ui('Next page')}</Button>}</>}
    {notice&&<p role="status">{notice}</p>}{client.error&&<p role="alert">{ui('The operation could not be confirmed. Your input has been kept for retry.')} <span lang="en">{client.error}</span></p>}
    {selected&&<><Button variant="outline" onClick={()=>void unsavedWork.request(()=>setSelected(null))}>{ui('Close sorting workspace')}</Button><IntakeEditor key={selected} intakeId={selected} onFiled={()=>void load()}/></>}
  </details>;
}
function IntakeEditor({intakeId,onFiled}:{intakeId:string;onFiled:()=>void}){
  const ui=useUiTranslation(),client=useWorkflowClient(intakeId),[detail,setDetail]=useState<Detail|null>(null),[draft,setDraft]=useState<Draft>({pages:[],patientId:null,title:'',category:'general'}),[patients,setPatients]=useState<Patient[]>([]),[query,setQuery]=useState(''),[limited,setLimited]=useState(false),[categorySuggestion,setCategorySuggestion]=useState<Category>('general');
  const [pdf,setPdf]=useState(''),[page,setPage]=useState(1),[visited,setVisited]=useState<number[]>([]),[language,setLanguage]=useState('en'),[identity,setIdentity]=useState(false),[pagesConfirmed,setPagesConfirmed]=useState(false),[staticCopy,setStaticCopy]=useState(false),[notice,setNotice]=useState(''),[dirty,setDirty]=useState(false);
  const dirtyRef=useRef(false),abandoned=useRef(false),saving=useRef<Promise<boolean>|null>(null),retry=useRef<{signature:string;id:string}|null>(null);
  const mutation=(body:unknown)=>{const signature=JSON.stringify(body);if(retry.current?.signature!==signature)retry.current={signature,id:crypto.randomUUID()};return retry.current.id;};
  function change(patch:Partial<Draft>){if(patch.pages){patch.patientId=null;setPatients([]);setLimited(false);setCategorySuggestion('general');}setDraft(value=>({...value,...patch}));dirtyRef.current=true;setDirty(true);setIdentity(false);setPagesConfirmed(false);setStaticCopy(false);setNotice('');}
  async function load(){const result=await client.run<Detail>('document-intake/read',{id:intakeId});if(result&&!abandoned.current){
    const filed=new Set(result.filings.flatMap(row=>row.page_numbers)),savedPages=result.item.draft?.pages??[],pages=savedPages.filter(n=>!filed.has(n)),trimmed=pages.length!==savedPages.length;
    setDetail(result);setDraft({pages,patientId:trimmed?null:result.item.draft?.patientId??null,title:result.item.draft?.title??'',category:result.item.draft?.category??'general'});
    setPatients([]);setLimited(false);setCategorySuggestion('general');setIdentity(false);setPagesConfirmed(false);setStaticCopy(false);setPdf('');setVisited([]);
    dirtyRef.current=trimmed;setDirty(trimmed);setNotice(trimmed?ui('Already-filed pages were removed from this selection. Verify the remaining pages again.'):'');
  }}
  async function saveOnce(){if(!detail||abandoned.current)return false;const body={id:intakeId,version:detail.item.version,draft};const result=await client.run<{version:number}>('document-intake/save',{...body,mutationId:mutation({action:'save',...body})});if(!result||abandoned.current)return false;setDetail({...detail,item:{...detail.item,version:result.version,draft}});dirtyRef.current=false;setDirty(false);setNotice(ui('Sorting draft saved. Nothing was filed.'));return true;}
  function save(){if(saving.current)return saving.current;saving.current=saveOnce().finally(()=>{saving.current=null;});return saving.current;}
  useUnsavedWork(`intake-editor:${intakeId}`,{dirty:()=>(dirtyRef.current||!!saving.current)&&!abandoned.current,save,discard:async()=>{await saving.current;dirtyRef.current=false;setDirty(false);},abandon:()=>{abandoned.current=true;client.invalidate();}});
  useEffect(()=>{void load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[intakeId]);
  if(!detail)return <div>{client.error&&<p role="alert" lang="en">{client.error}</p>}<Button onClick={()=>void load()} disabled={client.busy}>{ui('Reload')}</Button></div>;
  const used=new Set(detail.filings.flatMap(row=>row.page_numbers)),held=detail.item.state==='held';
  const patient=patients.find(item=>item.id===draft.patientId);
  async function candidates(){const result=await client.run<{items:Patient[];limited:boolean;suggestedCategory:Category}>('document-intake/candidates',{id:intakeId,version:detail!.item.version,pages:draft.pages,query});if(result){if(draft.patientId)change({patientId:null});setIdentity(false);setPagesConfirmed(false);setStaticCopy(false);setPatients(result.items);setLimited(result.limited);setCategorySuggestion(result.suggestedCategory);}}
  async function fileOnce(){if(!patient)return false;const body={id:intakeId,version:detail!.item.version,patientId:draft.patientId,patientIdentityHash:patient.identityHash,pages:draft.pages,title:draft.title,category:draft.category,identityConfirmed:identity,pagesConfirmed,staticCopyConfirmed:staticCopy};const result=await client.run('document-intake/file',{...body,mutationId:mutation({action:'file',...body})});if(!result||abandoned.current)return false;dirtyRef.current=false;setDirty(false);setPatients([]);await load();setNotice(ui('Selected pages filed. Remaining pages stay on hold; text review is separate.'));onFiled();return true;}
  function file(){if(saving.current)return saving.current;saving.current=fileOnce().finally(()=>{saving.current=null;});return saving.current;}
  return <section className="rounded border p-3 space-y-3" aria-label={ui('Document sorting workspace')}>
    <h3 translate="no">{detail.item.file_name}</h3>
    {!!detail.duplicates.length&&<div role="alert"><p>{ui('Identical uploads found. Check their filing history before continuing.')}</p><ul>{detail.duplicates.map(row=><li key={row.id} translate="no">{row.file_name} · {row.state}</li>)}</ul>{detail.duplicatesLimited&&<p>{ui('More duplicates exist; this list is limited.')}</p>}</div>}
    {!!detail.filings.length&&<details><summary>{ui('Page filing history')}</summary><ul>{detail.filings.map(row=><li key={row.id}><span translate="no">{row.page_numbers.join(', ')} → {row.first_name} {row.last_name} · {row.file_name}</span>{row.intake_id!==intakeId&&<span> · {ui('Filed from an identical upload')}</span>}</li>)}</ul></details>}
    {held&&<>
      <fieldset disabled={client.busy} className="space-y-3">
        <div className="flex flex-wrap gap-3">{Array.from({length:detail.item.page_count},(_,i)=>i+1).map(n=><label key={n}><input type="checkbox" disabled={used.has(n)} checked={draft.pages.includes(n)} onChange={e=>change({pages:e.target.checked?[...draft.pages,n].sort((a,b)=>a-b):draft.pages.filter(value=>value!==n)})}/>{ui('Page {number}',{number:n})}{used.has(n)?` · ${ui('Filed')}`:''}</label>)}</div>
        <Button variant="outline" onClick={async()=>{const result=await client.run<{pdfBase64:string}>('document-intake/preview',{id:intakeId,version:detail.item.version});if(result)setPdf(result.pdfBase64);}}>{ui('Open original page preview')}</Button>
        <label className="block">{ui('Text extraction language')}<select value={language} onChange={e=>setLanguage(e.target.value)} className="border p-2 bg-background">{['en','fr','es','pt','zh','ja','it'].map(code=><option key={code} value={code}>{code}</option>)}</select></label>
        <Button variant="outline" onClick={async()=>{if(dirty&&!await save())return;/* Save changes first; refresh version before the extraction request. */const latest=await client.run<Detail>('document-intake/read',{id:intakeId});if(!latest)return;const result=await client.run('document-intake/extract',{id:intakeId,version:latest.item.version,language});if(result)await load();}}>{ui('Extract text locally for suggestions')}</Button>
        <p>{ui('Extraction is unreviewed and stays on this server. Scans may require OCR; no model is called.')}</p>
        <details><summary>{ui('Unreviewed selected-page text')}</summary><pre className="max-h-60 overflow-auto whitespace-pre-wrap" translate="no">{detail.item.pages.filter(p=>draft.pages.includes(p.page)).map(p=>`${p.page}: ${p.text}`).join('\n\n')}</pre></details>
        <label className="block">{ui('Search patient name or ISO birth date')}<input className="border p-2 bg-background block w-full" value={query} maxLength={100} onChange={e=>setQuery(e.target.value)}/></label>
        <Button variant="outline" disabled={!draft.pages.length} onClick={()=>void candidates()}>{ui('Find patient candidates')}</Button>
        <p>{ui('Candidates are suggestions, not verified identity. Open every selected page and compare its identifiers with the chart.')}</p>
        {limited&&<p role="status">{ui('More matches exist. Refine the search before selecting a patient.')}</p>}
        <ul className="space-y-2">{patients.map(item=><li key={item.id}><label><input type="radio" name={`patient-${intakeId}`} checked={draft.patientId===item.id} onChange={()=>change({patientId:item.id})}/><span translate="no">{item.first_name} {item.last_name} · {item.date_of_birth??ui('Date of birth not recorded')}</span>{item.date_found?` · ${ui('Exact ISO birth date found in extracted text')}`:''}</label></li>)}</ul>
        {draft.patientId&&!patient&&<p role="status">{ui('A patient choice was saved. Search and verify that patient again before filing.')}</p>}
        <p>{ui('Suggested category')} · {ui(categorySuggestion==='lab'?'Lab document':categorySuggestion==='imaging'?'Imaging document':categorySuggestion==='referral'?'Referral document':categorySuggestion==='discharge'?'Discharge document':'General document')}</p>
        <label className="block">{ui('Document category')}<select className="border p-2 bg-background" value={draft.category} onChange={e=>change({category:e.target.value as Category})}>{Object.keys(categories).map(value=><option key={value} value={value}>{ui(value==='lab'?'Lab document':value==='imaging'?'Imaging document':value==='referral'?'Referral document':value==='discharge'?'Discharge document':'General document')}</option>)}</select></label>
        <label className="block">{ui('Chart document title')}<input className="border p-2 bg-background block w-full" value={draft.title} maxLength={200} onChange={e=>change({title:e.target.value})}/></label>
        <label className="flex gap-2"><input type="checkbox" checked={identity} onChange={e=>setIdentity(e.target.checked)}/>{ui('I verified the original identifiers against the selected patient chart.')}</label>
        <label className="flex gap-2"><input type="checkbox" checked={pagesConfirmed} onChange={e=>setPagesConfirmed(e.target.checked)}/>{ui('I inspected every selected page. All belong only to this patient.')}</label>
        <label className="flex gap-2"><input type="checkbox" checked={staticCopy} onChange={e=>setStaticCopy(e.target.checked)}/>{ui('Create a static image PDF of these pages. Keep the original unchanged; text extraction and approval remain separate.')}</label>
        <div className="flex gap-2"><Button variant="outline" disabled={!dirty} onClick={()=>void save()}>{ui('Save sorting draft')}</Button><Button disabled={!patient||!draft.title.trim()||!draft.pages.length||!identity||!pagesConfirmed||!staticCopy||draft.pages.some(n=>!visited.includes(n))} onClick={()=>void file()}>{ui('File reviewed pages')}</Button></div>
      </fieldset>
      {pdf&&<div className="space-y-2"><label>{ui('Preview page')}<select value={page} onChange={e=>setPage(Number(e.target.value))}>{Array.from({length:detail.item.page_count},(_,i)=><option key={i} value={i+1}>{i+1}</option>)}</select></label><PdfPagePreview base64={pdf} page={page} onReady={ready=>{if(ready)setVisited(values=>values.includes(page)?values:[...values,page]);}}/></div>}
      <Button variant="outline" disabled={client.busy} onClick={async()=>{if(!window.confirm(ui('Dismiss this intake without deleting originals or existing chart copies?')))return;if(dirty&&!await save())return;const latest=await client.run<Detail>('document-intake/read',{id:intakeId});if(latest&&await client.run('document-intake/dismiss',{id:intakeId,version:latest.item.version,confirmed:true})){dirtyRef.current=false;setDirty(false);await load();onFiled();}}}>{ui('Dismiss intake')}</Button>
    </>}
    {notice&&<p role="status">{notice}</p>}{client.error&&<p role="alert">{ui('The operation could not be confirmed. Your input has been kept for retry.')} <span lang="en">{client.error}</span></p>}
    <Button variant="outline" disabled={client.busy} onClick={()=>{if(!dirty||window.confirm(ui('Reload and discard these unsaved changes?')))void load();}}>{ui('Reload sorting workspace')}</Button>
  </section>;
}
