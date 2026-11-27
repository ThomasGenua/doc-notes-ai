import {lazy,Suspense,useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import type {VisitContextSource} from '@/lib/scribeWorkspace';
import {MAX_EXCERPT_CHARS} from '@/lib/visitContextPdf';
const Pdf=lazy(()=>import('./PdfPagePreview').then(m=>({default:m.PdfPagePreview})));
type Identity={patient:{id:string;first_name:string;last_name:string;date_of_birth:string|null};identityHash:string};
type Page={page:number;text:string};
type Props={patientId:string;candidate:File|null;disabled:boolean;onAttach:(s:VisitContextSource)=>boolean;onClearCandidate?:()=>void};
function readFile(file:File):Promise<string>{
  return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onerror=reject;reader.onload=()=>resolve(String(reader.result).split(',')[1]??'');reader.readAsDataURL(file);});
}
export function VisitScanReview({patientId,candidate,disabled,onAttach,onClearCandidate}:Props){
  const ui=useUiTranslation(),client=useWorkflowClient('visit-scan:'+patientId);
  const [identity,setIdentity]=useState<Identity|null>(null),[file,setFile]=useState<{name:string;data:string;mime:string}|null>(null);
  const [language,setLanguage]=useState('en'),[page,setPage]=useState(1),[pages,setPages]=useState<Page[]>([]),[selected,setSelected]=useState<number[]>([]);
  const [ready,setReady]=useState(false),[checked,check]=useState(false),[reviewed,review]=useState(false),[notice,setNotice]=useState('');
  const [count,setCount]=useState(1),[seen,setSeen]=useState<number[]>([]);
  const seq=useRef(0),enabled=useRef(!disabled),busy=useRef(false);enabled.current=!disabled;
  useEffect(()=>()=>{seq.current++;},[]);
  useEffect(()=>{if(disabled){seq.current++;setIdentity(null);setFile(null);setPages([]);setSelected([]);setReady(false);check(false);review(false);}},[disabled]);
  async function pick(f:File){
    const ticket=++seq.current;setFile(null);setPages([]);setPage(1);setCount(1);setSeen([]);setSelected([]);setReady(false);check(false);review(false);setNotice('');
    if(f.size===0||f.size>6*1024*1024){setNotice(ui('Choose a JPEG, PNG or PDF up to 6 MB.'));return;}
    try{
      const data=await readFile(f);if(ticket!==seq.current||!enabled.current)return;
      const mime=data.startsWith('JVBERi0')?'application/pdf':data.startsWith('iVBORw0KGgo')?'image/png':data.startsWith('/9j/')?'image/jpeg':null;
      if(!mime){setNotice(ui('Choose a JPEG, PNG or PDF up to 6 MB.'));return;}
      setFile({name:f.name.replace(/\p{Cc}/gu,' ').slice(0,85),data,mime});
    }catch{if(ticket===seq.current)setNotice(ui('The original could not be read.'));}
  }
  async function open(){
    const r=await client.run<Identity>('visit-scan/prepare',{patientId});
    if(!r||r.patient.id!==patientId||!enabled.current)return;
    setIdentity(r);if(candidate)await pick(candidate);
  }
  async function extract(){
    if(!identity||!file||!checked||!ready||!allSeen||busy.current)return;
    busy.current=true;const ticket=seq.current;setPages([]);setSelected([]);review(false);setNotice('');
    try{const r=await client.run<{patientId:string;pages:Page[]}>('visit-scan/extract',{patientId,identityHash:identity.identityHash,confirmed:true,language,base64:file.data});
      if(r&&r.patientId===patientId&&ticket===seq.current&&enabled.current){setPages(r.pages);setPage(1);}}
    finally{busy.current=false;}
  }
  const lines=(pages.find(p=>p.page===page)?.text??'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const excerpt=lines.filter((_,i)=>selected.includes(i)).join('\n');
  async function attach(){
    if(!identity||!file||!reviewed||!ready||!excerpt||excerpt.length>MAX_EXCERPT_CHARS||busy.current)return;
    busy.current=true;const ticket=seq.current;
    try{const r=await client.run<{patientId:string}>('visit-scan/verify',{patientId,identityHash:identity.identityHash,confirmed:true});
      if(!r||r.patientId!==patientId||ticket!==seq.current||!enabled.current)return;
      if(!onAttach({kind:'document',label:'Reviewed scan: '+(file.name||'document')+' · p. '+page,excerpt})){setNotice(ui('Source not added. Check for a duplicate or a full visit context.'));return;}
      setFile(null);setPages([]);setSelected([]);setIdentity(null);review(false);check(false);setReady(false);setNotice(ui('Selected lines added as document background only.'));onClearCandidate?.();}
    finally{busy.current=false;}
  }
  const changePage=(n:number)=>{if(n===page)return;setReady(false);setPage(n);setSelected([]);review(false);};
  const onReady=(ok:boolean)=>{setReady(ok);if(ok)setSeen(prior=>prior.includes(page)?prior:[...prior,page]);};
  const allSeen=count>0&&count<=20&&seen.length===count;
  return <section className="space-y-2 rounded border p-3">
    {!identity&&<Button type="button" variant="outline" disabled={disabled||client.busy} onClick={()=>void open()}>{ui('Review a scan or phone photo')}</Button>}
    {identity&&<fieldset disabled={disabled||client.busy} className="space-y-2">
      <p translate="no">{identity.patient.first_name} {identity.patient.last_name} · {identity.patient.date_of_birth??'—'}</p>
      <label className="block">{ui('Take a photo')}<input type="file" accept="image/jpeg,image/png" capture="environment" onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void pick(f);}}/></label>
      <label className="block">{ui('Choose a scan or photo')}<input type="file" accept="application/pdf,image/jpeg,image/png" onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void pick(f);}}/></label>
      {file&&<><div className="grid gap-3 md:grid-cols-2"><div><p translate="no">{file.name} · {page}</p>
        {file.mime==='application/pdf'?<Suspense fallback={null}><Pdf base64={file.data} page={page} onReady={onReady} onPageCount={setCount}/></Suspense>:<img alt={ui('Original scan')} className="max-h-96 object-contain" src={'data:'+file.mime+';base64,'+file.data} onLoad={()=>onReady(true)} onError={()=>{setReady(false);setNotice(ui('The original could not be read.'));}}/>}
        {count>20?<p role="alert">{ui('Split scans longer than 20 pages before review.')}</p>:count>1&&<label>{ui('Page')}<select value={page} onChange={e=>changePage(Number(e.target.value))}>{Array.from({length:count},(_,i)=><option key={i} value={i+1}>{i+1}</option>)}</select></label>}</div>
        {!!pages.length&&<div>
          <p>{ui('Select only lines you verified against this page.')}</p><div className="max-h-80 overflow-auto">{lines.map((line,i)=><label key={i} className="block"><input type="checkbox" checked={selected.includes(i)} onChange={e=>{setSelected(e.target.checked?[...selected,i]:selected.filter(n=>n!==i));review(false);}}/> <span translate="no">{line}</span></label>)}</div>
          {!lines.length&&<p>{ui('No readable lines on this page.')}</p>}</div>}</div>
        {!pages.length&&<><label>{ui('Document language')}<select value={language} onChange={e=>{setLanguage(e.target.value);check(false);}}>{Object.entries({en:'English',fr:'Français',es:'Español',pt:'Português',zh:'中文',ja:'日本語',it:'Italiano'}).map(([k,l])=><option key={k} value={k}>{l}</option>)}</select></label>
          <label className="block"><input type="checkbox" disabled={!allSeen} checked={checked} onChange={e=>check(e.target.checked)}/> {ui('I verified the patient and every page. Send this original to the clinic server for temporary text recognition, not to an external AI service.')}</label>
          <Button type="button" disabled={!checked||!ready||!allSeen} onClick={()=>void extract()}>{ui('Read scan on clinic server')}</Button></>}
        {!!pages.length&&<><label className="block"><input type="checkbox" checked={reviewed} onChange={e=>review(e.target.checked)}/> {ui('I checked the selected wording, numbers and dates against the original.')}</label>
          {excerpt.length>MAX_EXCERPT_CHARS&&<p role="alert">{ui('Select fewer lines. Nothing will be truncated.')}</p>}
          <Button type="button" disabled={!ready||!reviewed||!excerpt||excerpt.length>MAX_EXCERPT_CHARS} onClick={()=>void attach()}>{ui('Attach selected lines to this visit')}</Button></>}
      </>}<Button type="button" variant="ghost" onClick={()=>{seq.current++;setIdentity(null);setFile(null);setPages([]);setSelected([]);setNotice('');onClearCandidate?.();}}>{ui('Cancel')}</Button>
    </fieldset>}{client.busy&&<p role="status">{ui('Working…')}</p>}{client.error&&<p role="alert">{client.error}</p>}{notice&&<p role="status">{notice}</p>}</section>;
}
