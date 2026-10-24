import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
import {fetchAiBoundary,type AiBoundary} from '@/lib/api/client';
import {reviewColumns,type WorkbenchPayload} from '@/lib/clinicalWorkbench';
interface Proposal {sourceId:string;quote:string;category:typeof reviewColumns[number][0]}
interface Props {patientId:string;identityHash:string;payload:WorkbenchPayload;onChange:(payload:WorkbenchPayload)=>void}
export function WorkbenchSuggestions(props:Props){return <Suggestions key={JSON.stringify([props.patientId,props.identityHash,props.payload.sources])} {...props}/>;}
function Suggestions({patientId,identityHash,payload,onChange}:Props){
  const ui=useUiTranslation(),client=useWorkflowClient('workbench-suggestions'),current=useRef(payload);current.current=payload;
  const [boundary,setBoundary]=useState<AiBoundary|null>(null),[selected,setSelected]=useState<string[]>([]),[rows,setRows]=useState<Proposal[]|null>(null),[confirmed,setConfirmed]=useState(false);
  useEffect(()=>{let live=true;void fetchAiBoundary().then(r=>{if(live)setBoundary(r.data??null);});return()=>{live=false;};},[]);
  const sources=payload.sources.filter(s=>selected.includes(s.id)),body={patientId,patientIdentityHash:identityHash,sources,confirmed:true};
  const labels={problem:ui('Documented problem'),treatment:ui('Documented treatment'),response:ui('Documented response'),recommendation:ui('Specialist recommendation'),question:ui('Unresolved question')};
  async function accept(row:Proposal){
    if(!(await client.run<{current:boolean}>('workbench-drafts/verify',body))?.current)return;
    const latest=current.current;
    if(latest.rows.length>=60||latest.rows.some(r=>r.sourceId===row.sourceId&&r.quote===row.quote))return;
    onChange({...latest,rows:[...latest.rows,{id:crypto.randomUUID(),date:null,problem:'',treatment:'',response:'',recommendation:'',question:'',conflict:false,sourceId:row.sourceId,quote:row.quote,[row.category]:row.quote}]});
    setRows(prior=>prior?.filter(r=>r!==row)??null);
  }
  return <details className="space-y-2 rounded border p-3"><summary>{ui('Assisted chart review')}</summary>
    <p>{ui('Select up to five linked notes or approved documents. Suggestions quote sources; dates, interpretation and contradictions still require clinician review.')}</p>
    <p>{ui('AI processing destination')}: <span translate="no">{boundary?.gatewayHost??ui('Unavailable')}</span></p>
    <p>{ui('Only selected records are sent. Current chart consent and an enabled draft service are required.')}</p>
    {payload.sources.filter(s=>['note','document'].includes(s.kind)).map(s=><label key={s.id} className="block"><input type="checkbox" disabled={client.busy||(!selected.includes(s.id)&&selected.length>=5)} checked={selected.includes(s.id)} onChange={e=>{setSelected(e.target.checked?[...selected,s.id]:selected.filter(id=>id!==s.id));setRows(null);setConfirmed(false);}}/><span translate="no"> {s.kind} · {s.id}</span></label>)}
    <label className="block"><input type="checkbox" checked={confirmed} disabled={client.busy} onChange={e=>setConfirmed(e.target.checked)}/>{ui('I verified the patient and selected records and request draft suggestions.')}</label>
    {!boundary?.workbenchDraftsEnabled&&<p>{ui('Draft suggestions are disabled pending clinic validation. Manual review remains available.')}</p>}
    <Button disabled={!selected.length||!confirmed||!boundary?.workbenchDraftsEnabled||!boundary.acknowledged||client.busy} onClick={async()=>{setRows(null);const result=await client.run<{proposals:{rows:Proposal[]}}>('workbench-drafts/generate',body);if(result)setRows(result.proposals.rows);}}>{ui('Suggest draft passages')}</Button>
    {rows?.length===0&&<p>{ui('No suggestions returned. This does not prove the records contain no relevant information.')}</p>}
    {rows?.map((row,index)=><article key={index} className="space-y-2 border p-2"><p>{labels[row.category]}</p><p translate="no">{row.sourceId}</p><blockquote className="whitespace-pre-wrap" translate="no">{row.quote}</blockquote>
      <Button disabled={!confirmed||client.busy||payload.rows.length>=60||payload.rows.some(r=>r.sourceId===row.sourceId&&r.quote===row.quote)} onClick={()=>void accept(row)}>{ui('Use as unsaved draft')}</Button>
      <Button variant="outline" disabled={client.busy} onClick={()=>setRows(rows.filter(r=>r!==row))}>{ui('Reject suggestion')}</Button></article>)}
    {client.error&&<p role="alert" lang="en">{client.error}</p>}
  </details>;
}
