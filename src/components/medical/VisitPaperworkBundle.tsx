import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {apiPost} from '@/lib/api/client';
import type {PaperworkKind,PaperworkPreview,PreparedPaperwork} from '@/lib/api/database.types';
import {DESK_VISIT_TYPE_LABELS} from '@/lib/officeStaff';
/** The paperwork kinds the server prepares (paperwork-bundles.ts), named as the catalog has them. */
const PAPERWORK_TITLES:Record<PaperworkKind,string>={gp_letter:'Letter to the referring clinician',patient_take_home:'Patient instructions',work_note:'Work or school note'};
import {useUiTranslation} from '@/hooks/useUiTranslation';

type Props={noteId:string;patientId:string;onPrepared:()=>void;onOpen:()=>void};
export function VisitPaperworkBundle({noteId,patientId,onPrepared,onOpen}:Props){
  const ui=useUiTranslation(), live=useRef(true),[preview,setPreview]=useState<PaperworkPreview|null>(null);
  const [choices,setChoices]=useState<PaperworkKind[]>([]),[remember,setRemember]=useState(false),[confirmed,setConfirmed]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[result,setResult]=useState<PreparedPaperwork|null>(null);
  useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
  async function load(){
    setBusy(true);setError('');setConfirmed(false);setResult(null);setPreview(null);setRemember(false);
    try{const r=await apiPost<PaperworkPreview>('/clinical/connected/paperwork/preview',{noteId,patientId});
      if(!live.current)return;
      if(r.error||!r.data||r.data.noteId!==noteId||r.data.patientId!==patientId)throw Error(r.error?.message||ui('Could not load paperwork.'));
      setChoices(r.data.selected);setPreview(r.data);
    }catch(e){if(live.current)setError(e instanceof Error?e.message:ui('Could not load paperwork.'));}
    finally{if(live.current)setBusy(false);}
  }
  async function prepare(){
    if(!preview||busy||!confirmed||!choices.length)return;
    setBusy(true);setError('');
    try{const r=await apiPost<PreparedPaperwork>('/clinical/connected/paperwork/prepare',{
      patientId,noteId,sourceHash:preview.sourceHash,kinds:choices,remember,defaultsVersion:preview.defaultsVersion,confirmed:true});
      if(!live.current)return;
      if(r.error||!r.data||r.data.noteId!==noteId||r.data.patientId!==patientId)throw Error(r.error?.message||ui('Could not prepare paperwork.'));
      setResult(r.data);setPreview(null);onPrepared();
    }catch(e){if(live.current){setError(e instanceof Error?e.message:ui('Could not prepare paperwork.'));setPreview(null);}}
    finally{if(live.current)setBusy(false);}
  }
  return <section aria-label={ui('End-of-visit paperwork')} className="space-y-2 rounded border p-3">
    <h4 className="font-semibold">{ui('End-of-visit paperwork')}</h4>
    <Button type="button" variant="outline" disabled={busy} onClick={()=>void load()}>{ui('Preview paperwork bundle')}</Button>
    {busy&&<p role="status">{ui('Loading…')}</p>}{error&&<p role="alert">{error}</p>}
    {preview&&<><p><strong translate="no">{preview.patientName}</strong> · {ui('Visit type')}: {DESK_VISIT_TYPE_LABELS[preview.visitType]?ui(DESK_VISIT_TYPE_LABELS[preview.visitType]):preview.visitType==='unlinked'?ui('Not linked to a visit'):preview.visitType}</p>
      <p>{ui('Choose unsigned drafts. Existing tabs are kept, including your edits. Nothing is sent or filed.')}</p>
      {preview.hasAddenda&&<p role="status">{ui('This note has addenda. Clinical sections are left blank; review the signed note and addenda in the editor.')}</p>}
      {preview.items.map(item=><div key={item.kind} className="rounded border p-2">
        <label><input type="checkbox" checked={choices.includes(item.kind)} disabled={busy} onChange={e=>{setConfirmed(false);
          setChoices(prev=>e.target.checked?[...prev,item.kind]:prev.filter(v=>v!==item.kind));}}/> {ui(PAPERWORK_TITLES[item.kind])}</label>
        {item.existing?<p>{ui(item.stale?'Source changed · existing draft kept for review':'Existing draft · will not overwrite')}</p>
          :choices.includes(item.kind)&&<pre translate="no" className="whitespace-pre-wrap text-sm">{item.content}</pre>}
      </div>)}
      <label className="block"><input type="checkbox" disabled={busy} checked={remember} onChange={e=>setRemember(e.target.checked)}/> {ui('Use this selection by default for my visits of this type')}</label>
      <label className="block"><input type="checkbox" disabled={busy} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> {ui('I checked the patient, source and selected drafts.')}</label>
      <Button type="button" disabled={busy||!confirmed||!choices.length} onClick={()=>void prepare()}>{ui('Prepare unsigned drafts')}</Button></>}
    {result&&<><p role="status">{ui('Prepared: {created}. Existing drafts kept: {kept}.',{created:result.created.length,kept:result.kept.length})}</p>
      <Button type="button" variant="outline" onClick={onOpen}>{ui('Open visit document tabs')}</Button></>}
  </section>;
}
