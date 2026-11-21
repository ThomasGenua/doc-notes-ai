import {useEffect,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {api} from '@/lib/api/client';
import {canPrepareLu,coverageCopy,coverageDraft,coverageGaps,initialCoverageFields,type CoverageChart,type CoverageFields,type CoverageListing,type CoveragePath,type PriorRx} from '@/lib/coveragePaperwork';

function PrescriptionPicker({chart,selected,onToggle}:{chart:CoverageChart;selected:PriorRx[];onToggle:(row:PriorRx)=>void}) {
  const ui=useUiTranslation(),[page,setPage]=useState(0),[retry,setRetry]=useState(0);
  const [rows,setRows]=useState<PriorRx[]|null>(null),[failed,setFailed]=useState(false);
  useEffect(()=>{
    let active=true;
    setRows(null);setFailed(false);
    void (async()=>{
      try {
        const {data,error}=await api.from('prescriptions').select('id,medication_name,dosage,frequency')
          .eq('physician_id',chart.physicianId).eq('patient_id',chart.patientId).order('created_at',{ascending:false}).order('id').range(page*15,page*15+15);
        if(active){if(error)setFailed(true);else setRows(data??[]);}
      } catch {if(active)setFailed(true);}
    })();
    return ()=>{active=false;};
  },[chart.patientId,chart.physicianId,page,retry]);
  return <fieldset className="space-y-1"><legend>{ui('Documented prescriptions')}</legend>
    {failed?<><p role="alert">{ui('Prescription history could not be loaded.')}</p><Button type="button" variant="outline" onClick={()=>setRetry(n=>n+1)}>{ui('Retry')}</Button></>:rows===null?<p role="status">{ui('Loading…')}</p>:rows.length===0?<p>{ui('No prescriptions on this page.')}</p>:
      rows.slice(0,15).map(r=><label key={r.id} className="block"><input type="checkbox" checked={selected.some(s=>s.id===r.id)} onChange={()=>onToggle(r)}/> {[r.medication_name,r.dosage,r.frequency].filter(Boolean).join(' · ')}</label>)}
    {page>0&&<Button variant="outline" size="sm" onClick={()=>setPage(p=>p-1)}>{ui('Previous')}</Button>}
    {rows&&rows.length>15&&<Button variant="outline" size="sm" onClick={()=>setPage(p=>p+1)}>{ui('Next')}</Button>}
  </fieldset>;
}

export function CoveragePaperwork({listing,chart}:{listing:CoverageListing;chart?:CoverageChart}){
  const ui=useUiTranslation(),[open,setOpen]=useState(false),[path,setPath]=useState<CoveragePath>('');
  const [fields,setFields]=useState(()=>initialCoverageFields(listing)),[reviewed,setReviewed]=useState(false);
  const [showRx,setShowRx]=useState(false),[prior,setPrior]=useState<PriorRx[]>([]),[draft,setDraft]=useState<string|null>(null);
  const [confirmed,setConfirmed]=useState(false),[copyState,setCopyState]=useState<'idle'|'ok'|'error'>('idle');
  const resetPreview=()=>{setDraft(null);setConfirmed(false);setCopyState('idle');};
  const update=(key:keyof CoverageFields,value:string)=>{resetPreview();setFields(f=>({...f,[key]:value}));};
  const field=(key:keyof CoverageFields,label:string)=><label className="block space-y-1">{ui(label)}
    <textarea className="block w-full rounded border bg-background p-2" rows={key==='history'||key==='rationale'?3:1} value={fields[key]}
      maxLength={key==='reasonCode'?3:2500} onChange={e=>update(key,e.target.value)}/></label>;
  const gaps=coverageGaps(path,listing,fields,reviewed);
  if(!open)return <Button type="button" variant="outline" onClick={()=>setOpen(true)}>{ui('Prepare coverage paperwork')}</Button>;
  return <section aria-label={ui('Prepare coverage paperwork')} className="space-y-3 rounded border p-3">
    <h4 className="font-medium">{ui('Prepare coverage paperwork')}</h4>
    <p>{ui('Working draft only. Nothing is sent to the Ministry or written to the chart. Leaving this visit or changing the product discards the draft.')}</p>
    <p>{chart?ui('Current chart: {name}',{name:chart.label}):ui('No chart linked. Enter documented information manually.')}</p>
    <label className="block">{ui('Paperwork pathway')}<select value={path} className="block rounded border bg-background p-2" onChange={e=>{setPath(e.target.value as CoveragePath);setReviewed(false);setFields(f=>({...f,criterion:'',reasonCode:'',rationale:''}));resetPreview();}}>
      <option value="">{ui('Choose a pathway')}</option>
      {canPrepareLu(listing)&&<option value="lu">{ui('Limited Use criteria worksheet')}</option>}
      <option value="eap">{ui('Exceptional Access preparation worksheet')}</option></select></label>
    {path&&<>
      <p>{ui(path==='lu'?'Check the current product-specific criteria above. This worksheet is not a prescription.':'Check the official EAP criteria above. A missing listing does not establish eligibility. Complete patient and prescriber identifiers only in the authorized submission channel.')}</p>
      {field('product','Verified product, strength and form')}{field('indication','Documented indication')}{field('criterion','Ministry criteria or reference reviewed')}
      {path==='lu'&&field('reasonCode','Verified Reason for Use code')}
      {chart&&!showRx&&<Button variant="outline" onClick={()=>setShowRx(true)}>{ui('Select documented prior prescriptions')}</Button>}
      {chart&&showRx&&<PrescriptionPicker chart={chart} selected={prior} onToggle={row=>{resetPreview();setPrior(p=>p.some(r=>r.id===row.id)?p.filter(r=>r.id!==row.id):[...p,row]);}}/>}
      {field('history','Documented therapy history, dates and outcomes (mark unknowns)')}{field('rationale','Rationale and outstanding evidence')}
      <label className="block"><input type="checkbox" checked={reviewed} onChange={e=>{setReviewed(e.target.checked);resetPreview();}}/> {ui('I checked the current Ministry criteria for this pathway and product.')}</label>
      {gaps.length>0&&<div><p className="font-medium">{ui('Still needed for this worksheet')}</p><ul className="list-disc pl-5">{gaps.map(g=><li key={g}>{ui(g)}</li>)}</ul></div>}
      <Button disabled={!!gaps.length} onClick={()=>{setDraft(coverageDraft(path,listing,fields,prior,chart?.label));setConfirmed(false);setCopyState('idle');}}>{ui('Prepare editable draft')}</Button>
      {draft!==null&&<><label className="block">{ui('Editable worksheet — not submitted')}<textarea className="block w-full rounded border bg-background p-2" rows={10} value={draft} onChange={e=>{setDraft(e.target.value);setConfirmed(false);setCopyState('idle');}}/></label>
        <label className="block"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> {ui('I reviewed this exact draft and its destination before copying.')}</label>
        <Button disabled={!confirmed||!draft.trim()} onClick={async()=>{try{await navigator.clipboard.writeText(coverageCopy(path,draft));setCopyState('ok');}catch{setCopyState('error');}}}>{ui('Copy reviewed worksheet')}</Button>
        {copyState!=='idle'&&<p role="status">{ui(copyState==='ok'?'Copied to clipboard. Not submitted.':'Clipboard unavailable. Select and copy the reviewed text manually.')}</p>}</>}
    </>}
  </section>;
}
