import {lazy,Suspense,useEffect,useRef,useState} from 'react';
import {Dialog,DialogContent,DialogTitle} from '@/components/ui/dialog';
const Followup=lazy(()=>import('./CareCaseWorkspace').then(m=>({default:m.CareCaseEditor})));
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {apiPost} from '@/lib/api/client';
import {ChartWorksheetDraft} from './ChartWorksheetDraft';
import {canPrepareLu,coverageCopy,coverageDraft,coverageGaps,initialCoverageFields,worksheetProductKey,type CoverageChart,type CoverageFields,type CoverageListing,type CoveragePath,type PriorRx} from '@/lib/coveragePaperwork';

function PrescriptionPicker({chart,selected,onToggle}:{chart:CoverageChart;selected:PriorRx[];onToggle:(row:PriorRx)=>void}) {
  const ui=useUiTranslation(),[page,setPage]=useState(0),[retry,setRetry]=useState(0);
  const [rows,setRows]=useState<PriorRx[]|null>(null),[more,setMore]=useState(false),[failed,setFailed]=useState(false);
  useEffect(()=>{
    let active=true;
    setRows(null);setMore(false);setFailed(false);
    void (async()=>{
      try {
        const {data,error}=await apiPost<{items:PriorRx[];more:boolean}>('/clinical/connected/coverage-paperwork/sources',{patientId:chart.patientId,page});
        if(active){if(error||!data)setFailed(true);else {setRows(data.items);setMore(data.more);}}
      } catch {if(active)setFailed(true);}
    })();
    return ()=>{active=false;};
  },[chart.patientId,chart.physicianId,page,retry]);
  return <fieldset className="space-y-1"><legend>{ui('Documented prescriptions')}</legend>
    {failed?<><p role="alert">{ui('Prescription history could not be loaded.')}</p><Button type="button" variant="outline" onClick={()=>setRetry(n=>n+1)}>{ui('Retry')}</Button></>:rows===null?<p role="status">{ui('Loading…')}</p>:rows.length===0?<p>{ui('No prescriptions on this page.')}</p>:
      rows.map(r=><label key={r.id} className="block"><input type="checkbox" disabled={selected.length>=50&&!selected.some(s=>s.id===r.id)} checked={selected.some(s=>s.id===r.id)} onChange={()=>onToggle(r)}/> {[r.medication_name,r.dosage,r.frequency,r.duration].filter(Boolean).join(' · ')} · {ui('Recorded')}: {r.recorded_on}</label>)}
    {page>0&&<Button variant="outline" size="sm" onClick={()=>setPage(p=>p-1)}>{ui('Previous')}</Button>}
    {more&&<Button variant="outline" size="sm" onClick={()=>setPage(p=>p+1)}>{ui('Next')}</Button>}
  </fieldset>;
}

export function CoveragePaperwork({listing,chart}:{listing:CoverageListing;chart?:CoverageChart}){
  const ui=useUiTranslation(),[open,setOpen]=useState(false),[path,setPath]=useState<CoveragePath>('');
  const [fields,setFields]=useState(()=>initialCoverageFields(listing)),[reviewed,setReviewed]=useState(false);
  const [showRx,setShowRx]=useState(false),[prior,setPrior]=useState<PriorRx[]>([]),[draft,setDraft]=useState<string|null>(null);
  const [confirmed,setConfirmed]=useState(false),[copyState,setCopyState]=useState<'idle'|'ok'|'error'>('idle');
  const [historical,setHistorical]=useState<string|null>(null),[changedDraft,setChangedDraft]=useState(false);
  const seq=useRef(0),[checking,setChecking]=useState(false),[blocked,setBlocked]=useState(false);
  const [caseId,setCaseId]=useState(''),[caseSaved,setCaseSaved]=useState(false);
  useEffect(()=>()=>{seq.current++;},[]);
  const invalidate=()=>{seq.current++;setChecking(false);setBlocked(false);setCopyState('idle');};
  const resetPreview=()=>{invalidate();if(path==='eap'&&draft!==null)setHistorical(draft);setDraft(null);setConfirmed(false);};
  async function verified(action:()=>void){
    if(!chart){action();return;}
    const token=++seq.current;setChecking(true);setBlocked(false);
    try{
      const {data,error}=await apiPost<{verified:boolean}>('/clinical/connected/coverage-paperwork/verify',{patientId:chart.patientId,sources:prior.map(({id,hash})=>({id,hash}))});
      if(token!==seq.current)return;
      if(error||!data?.verified)throw Error('Unverified');
      action();
    }catch{if(token===seq.current){setBlocked(true);if(path==='eap'&&draft!==null)setHistorical(draft);setDraft(null);setReviewed(false);setConfirmed(false);setPrior([]);setShowRx(false);}}
    finally{if(token===seq.current)setChecking(false);}
  }
  const update=(key:keyof CoverageFields,value:string)=>{resetPreview();setFields(f=>({...f,[key]:value}));};
  const field=(key:keyof CoverageFields,label:string)=><label className="block space-y-1">{label}
    <textarea className="block w-full rounded border bg-background p-2" rows={key==='history'||key==='rationale'?3:1} value={fields[key]}
      maxLength={key==='reasonCode'?3:2500} onChange={e=>update(key,e.target.value)}/></label>;
  const gaps=coverageGaps(path,listing,fields,reviewed,ui);
  if(!open)return <Button type="button" variant="outline" onClick={()=>setOpen(true)}>{ui('Prepare coverage paperwork')}</Button>;
  return <section aria-label={ui('Prepare coverage paperwork')} className="space-y-3 rounded border p-3">
    <h4 className="font-medium">{ui('Prepare coverage paperwork')}</h4>
    <p>{ui('Nothing is sent to the Ministry. Unsaved worksheet edits stay in this tab. Linked EAP worksheets can be saved explicitly to the chart.')}</p>
    <p>{chart?ui('Current chart: {name}',{name:chart.label||ui('Name unavailable')}):ui('No chart linked. Enter documented information manually.')}</p>
    <label className="block">{ui('Paperwork pathway')}<select value={path} className="block rounded border bg-background p-2" onChange={e=>{setPath(e.target.value as CoveragePath);setReviewed(false);setFields(f=>({...f,criterion:'',reasonCode:'',rationale:''}));resetPreview();}}>
      <option value="">{ui('Choose a pathway')}</option>
      {canPrepareLu(listing)&&<option value="lu">{ui('Limited Use criteria worksheet')}</option>}
      <option value="eap">{ui('Exceptional Access preparation worksheet')}</option></select></label>
    {path&&<>
      <p>{ui(path==='lu'?'Check the current product-specific criteria above. This worksheet is not a prescription.':'Check the official EAP criteria above. A missing listing does not establish eligibility. Complete patient and prescriber identifiers only in the authorized submission channel.')}</p>
      {field('product',ui('Verified product, strength and form'))}{field('indication',ui('Documented indication'))}{field('criterion',ui('Ministry criteria or reference reviewed'))}
      {path==='lu'&&field('reasonCode',ui('Verified Reason for Use code'))}
      {chart&&!showRx&&<Button variant="outline" onClick={()=>setShowRx(true)}>{ui('Select documented prior prescriptions')}</Button>}
      {chart&&showRx&&<PrescriptionPicker chart={chart} selected={prior} onToggle={row=>{resetPreview();setPrior(p=>p.some(r=>r.id===row.id)?p.filter(r=>r.id!==row.id):[...p,row]);}}/>}
      {field('history',ui('Documented therapy history, dates and outcomes (mark unknowns)'))}{field('rationale',ui('Rationale and outstanding evidence'))}
      <label className="block"><input type="checkbox" checked={reviewed} onChange={e=>{setReviewed(e.target.checked);invalidate();setConfirmed(false);}}/> {ui('I checked the current Ministry criteria for this pathway and product.')}</label>
      {gaps.length>0&&<div><p className="font-medium">{ui('Still needed for this worksheet')}</p><ul className="list-disc pl-5">{gaps.map(g=><li key={g}>{g}</li>)}</ul></div>}
      {blocked&&<p role="alert">{ui('Chart, sharing directive or prescription check failed. Nothing was copied. Review the chart and reselect any sources.')}</p>}
      {checking&&<p role="status">{ui('Checking chart sources…')}</p>}
      <Button disabled={!!gaps.length||checking} onClick={()=>void verified(()=>{setDraft(coverageDraft(path,listing,fields,prior,chart?.label));setChangedDraft(false);setConfirmed(false);setCopyState('idle');})}>{ui('Prepare editable draft')}</Button>
      {draft!==null&&<><label className="block">{ui('Editable worksheet — not submitted')}<textarea className="block w-full rounded border bg-background p-2" rows={10} value={draft} onChange={e=>{invalidate();setDraft(e.target.value);setConfirmed(false);}}/></label>
        <label className="block"><input type="checkbox" checked={confirmed} onChange={e=>{invalidate();setConfirmed(e.target.checked);}}/> {ui('I reviewed this exact draft and its destination before copying.')}</label>
        <Button disabled={!!gaps.length||!confirmed||!draft.trim()||checking} onClick={()=>void verified(()=>{void navigator.clipboard?.writeText(coverageCopy(path,draft)).then(()=>setCopyState('ok'),()=>setCopyState('error'));if(!navigator.clipboard)setCopyState('error');})}>{ui('Copy reviewed worksheet')}</Button>
        {copyState!=='idle'&&<p role="status">{ui(copyState==='ok'?'Copied to clipboard. Not submitted.':'Clipboard unavailable. Select and copy the reviewed text manually.')}</p>}
        {copyState==='error'&&<textarea aria-label={ui('Reviewed worksheet for manual copy')} readOnly rows={8} className="block w-full rounded border p-2" value={coverageCopy(path,draft)}/>}</>}
    </>}
    {chart&&path==='eap'&&<><ChartWorksheetDraft key={chart.physicianId+chart.patientId+listing.din} patientId={chart.patientId} din={listing.din}
      snapshot={{fields:{...fields,reasonCode:''},sources:prior.map(({id,hash})=>({id,hash})),effective:listing.effective,productKey:worksheetProductKey(listing),preview:draft,previousPreview:historical===draft?null:historical}}
      onResume={r=>{resetPreview();setReviewed(false);setFields(r.draft.fields);setPrior(r.current);setShowRx(false);setCaseSaved(false);
        const changed=r.changed||r.draft.effective!==listing.effective||r.draft.productKey!==worksheetProductKey(listing);setChangedDraft(changed);
        setHistorical(changed?(r.draft.preview??r.draft.previousPreview):r.draft.previousPreview);
        if(!changed)setDraft(r.draft.preview);}}/>
      {changedDraft&&!blocked&&<p role="alert">{ui('The formulary or prescription sources changed. Review the current sources and rebuild the worksheet before copying.')}</p>}
      {historical&&<details><summary>{ui('Saved worksheet wording (read only)')}</summary><pre className="whitespace-pre-wrap" translate="no">{historical}</pre></details>}</>}
    {chart&&path==='eap'&&fields.product.trim()&&<>
      <Button type="button" variant="outline" disabled={checking||caseSaved} onClick={()=>void verified(()=>setCaseId(crypto.randomUUID()))}>{ui('Start a separate chart follow-up')}</Button>
      {caseSaved&&<p role="status">{ui('Follow-up saved. Reopen it from the chart or clinic worklist.')}</p>}
      <Dialog open={Boolean(caseId)} onOpenChange={open=>{if(!open&&window.confirm(ui('Close the follow-up editor? Unsaved changes will be lost.')))setCaseId('');}}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto"><DialogTitle>{ui('Ontario drug coverage follow-up')}</DialogTitle>
          {caseId&&<Suspense fallback={<p>{ui('Loading…')}</p>}><Followup key={caseId} id={caseId} patientId={chart.patientId} kind="eap" drug={{din:listing.din,product:fields.product}} existing={false} onSaved={()=>{setCaseSaved(true);setCaseId('');}}/></Suspense>}
        </DialogContent></Dialog>
    </>}
  </section>;
}
