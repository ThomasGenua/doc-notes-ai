import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
import {fetchAiBoundary,type AiBoundary} from '@/lib/api/client';
import {applyDecisionSuggestion,applyQuestionSuggestion,applyDiscrepancySuggestion,canPrefillDecision,type CareSuggestions,type DecisionSuggestion,type QuestionSuggestion,type DiscrepancySuggestion} from '@/lib/careDrafts';
import type {CareKind,CarePayload,CareSource} from '@/lib/careCases';

interface Props{patientId:string;identityHash:string;kind:CareKind;payload:CarePayload;sources:CareSource[];onChange:(p:CarePayload)=>void}
export function CareDraftSuggestions(props:Props){
  // Remount before a new patient, pair or source revision can display old suggestions.
  const scope=JSON.stringify([props.patientId,props.identityHash,props.kind,props.payload.sources,props.payload.consultation?.referralId,props.payload.consultation?.reportId]);
  return <Drafts key={scope} {...props}/>;
}
function Drafts({patientId,identityHash,kind,payload,sources,onChange}:Props){
  const ui=useUiTranslation(),client=useWorkflowClient(`care-drafts:${patientId}`);
  const [selected,setSelected]=useState(''),[confirmed,setConfirmed]=useState(false),[result,setResult]=useState<CareSuggestions|null>(null);
  const [second,setSecond]=useState('');
  const [boundary,setBoundary]=useState<AiBoundary|null>(null),[notice,setNotice]=useState('');
  const current=useRef(payload);current.current=payload;
  useEffect(()=>{let live=true;void fetchAiBoundary().then(r=>{if(live)setBoundary(r.data??null);});return()=>{live=false;};},[]);
  if(kind!=='decision'&&kind!=='consultation'&&kind!=='discrepancy')return null;
  const linked=sources.filter(s=>payload.sources.some(r=>r.id===s.id&&r.hash===s.hash));
  const chosen=kind==='discrepancy'?linked.filter(s=>s.id===selected||s.id===second):kind==='decision'?linked.filter(s=>s.id===selected&&['note','document'].includes(s.kind)):linked.filter(s=>(s.id===payload.consultation?.referralId&&s.kind==='referral')||(s.id===payload.consultation?.reportId&&s.kind==='document'));
  const enabled=kind==='discrepancy'?boundary?.discrepancyDraftsEnabled:boundary?.careDraftsEnabled;
  const ready=kind==='decision'?chosen.length===1:chosen.length===2;
  const body={patientId,patientIdentityHash:identityHash,kind,sources:chosen.map(({id,kind,hash})=>({id,kind,hash})),confirmed:true};
  async function apply(row:DecisionSuggestion|QuestionSuggestion|DiscrepancySuggestion){
    const checked=await client.run<{current:boolean}>('care-drafts/verify',body);if(!checked?.current)return;
    const next='left'in row?applyDiscrepancySuggestion(current.current,row):'choice'in row?applyDecisionSuggestion(current.current,row,chosen[0]):applyQuestionSuggestion(current.current,row,payload.consultation!.referralId,payload.consultation!.reportId);
    if(!next){client.setError('Existing draft content was kept. Use a blank decision or remove a duplicate question before applying.');return;}
    onChange(next);setNotice(ui('Added to unsaved draft — review before saving'));
  }
  return <details className="rounded border p-3 space-y-3"><summary>{ui('Source-linked draft suggestions')}</summary>
    <p>{ui('Suggestions are not clinical decisions. Missing details stay blank; review the complete originals.')}</p>
    <p>{ui('AI processing destination')}: <span translate="no">{boundary?.gatewayHost??ui('Unavailable')}</span></p>
    <p>{ui('Only selected records are sent. Current chart consent and an enabled draft service are required.')}</p>
    {kind==='decision'&&<label>{ui('Choose a linked source')}<select className="block w-full border bg-background p-2" value={selected} disabled={client.busy} onChange={e=>{setSelected(e.target.value);setResult(null);setConfirmed(false);setNotice('');}}><option value="">{ui('Choose a linked source')}</option>{linked.filter(s=>['note','document'].includes(s.kind)).map(s=><option key={s.id} value={s.id}>{s.label}</option>)}</select></label>}
    {kind==='discrepancy'&&[false,true].map(right=><label className="block" key={String(right)}>{ui(right?'Second record':'First record')}<select className="block w-full border bg-background p-2" value={right?second:selected} disabled={client.busy} onChange={e=>{if(right)setSecond(e.target.value);else setSelected(e.target.value);setResult(null);setConfirmed(false);setNotice('');}}><option value="">{ui('Choose a linked source')}</option>{linked.map(s=><option key={s.id} value={s.id}>{s.label}</option>)}</select></label>)}
    <ul>{chosen.map(s=><li key={s.id} translate="no">{s.label} · {s.date}</li>)}</ul>
    <label className="flex gap-2"><input type="checkbox" checked={confirmed} disabled={client.busy||!ready} onChange={e=>setConfirmed(e.target.checked)}/>{ui('I verified the patient and selected records and request draft suggestions.')}</label>
    {!enabled&&<p role="status">{ui('Draft suggestions are disabled pending clinic validation. Manual review remains available.')}</p>}
    <Button disabled={!ready||!confirmed||!enabled||!boundary?.acknowledged||client.busy} onClick={async()=>{setResult(null);setNotice('');const r=await client.run<{proposals:CareSuggestions}>('care-drafts/generate',body);if(r)setResult(r.proposals);}}>{ui('Suggest draft passages')}</Button>
    {result&&!(result.decisions?.length||result.questions?.length||result.discrepancies?.length)&&<p>{ui('No suggestions returned. This does not prove the records contain no relevant information.')}</p>}
    {result?.discrepancies?.map((row,index)=><article key={index} className="border rounded p-3 space-y-2"><h5 translate="no">{row.topic}</h5>{[row.left,row.right].map(side=><div key={side.sourceId}><p translate="no">{chosen.find(s=>s.id===side.sourceId)?.label}</p><blockquote translate="no">{side.quote}</blockquote></div>)}<p>{ui('Potential discrepancy only. Review timing, attribution and the complete records before deciding.')}</p><Button disabled={client.busy||!confirmed||(payload.discrepancies?.length??0)>=20} onClick={()=>void apply(row)}>{ui('Use as unsaved draft')}</Button></article>)}
    {result?.decisions?.map((row,index)=><div key={index} className="border rounded p-3 space-y-2"><dl>{([['choice','Decision made'],['rationale','Why this decision was made'],['alternatives','Alternatives discussed'],['patientPreference','Patient preference as recorded'],['revisitWhen','When to revisit this decision']] as const).map(([key,label])=><div key={key}><dt>{ui(label)}</dt><dd className="whitespace-pre-wrap" translate="no">{row[key]??ui('No passage proposed — clinician input required')}</dd></div>)}</dl><Button disabled={client.busy||!confirmed||!canPrefillDecision(payload)} onClick={()=>void apply(row)}>{ui('Use as unsaved draft')}</Button></div>)}
    {result?.questions?.map((row,index)=><div key={index} className="border rounded p-3 space-y-2"><p>{ui('Exact referral passage')}</p><blockquote translate="no" className="whitespace-pre-wrap">{row.referralQuote}</blockquote><p>{ui('Candidate report passage — not an assessed answer')}</p><blockquote translate="no" className="whitespace-pre-wrap">{row.reportQuote??ui('No passage proposed — clinician input required')}</blockquote><Button disabled={client.busy||!confirmed||payload.consultation!.questions.length>=20||payload.consultation!.questions.some(q=>q.referralQuote===row.referralQuote)} onClick={()=>void apply(row)}>{ui('Add question for review')}</Button></div>)}
    {notice&&<p role="status">{notice}</p>}{client.error&&<p role="alert" lang="en">{client.error}</p>}
  </details>;
}
