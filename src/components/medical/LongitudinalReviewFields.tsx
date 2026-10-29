import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import type {CareKind,CarePayload,CareSource,Discrepancy,ReviewPassage,TreatmentObservation} from '@/lib/careCases';
const input='block w-full rounded border bg-background p-2';
export function LongitudinalReviewFields({kind,payload:p,sources,onChange}:{kind:CareKind;payload:CarePayload;sources:CareSource[];onChange:(p:CarePayload)=>void}){
  const ui=useUiTranslation();
  const source=(value:string,change:(v:string)=>void)=><label>{ui('Supporting source')}<select aria-label={ui('Supporting source')} className={input} value={value} onChange={e=>change(e.target.value)}><option value="">{ui('Choose a source')}</option>{sources.map(s=><option key={s.id} value={s.id}>{s.label} · {s.date??ui('Not recorded')}</option>)}</select></label>;
  const quote=(value:string,change:(v:string)=>void)=><label>{ui('Exact supporting passage')}<textarea className={input} maxLength={2500} value={value} onChange={e=>change(e.target.value)}/></label>;
  if(kind==='discrepancy'){
    const rows=p.discrepancies??[];
    const edit=(id:string,patch:Partial<Discrepancy>,reset=true)=>onChange({...p,discrepancies:rows.map(d=>d.id===id?{...d,...patch,...(reset?{status:'pending' as const,resolution:''}:{})}:d)});
    const side=(d:Discrepancy,key:'left'|'right')=>{const v=d[key],change=(patch:Partial<ReviewPassage>)=>edit(d.id,{[key]:{...v,...patch}});return <fieldset className="rounded border p-3 space-y-2"><legend>{ui(key==='left'?'First record':'Second record')}</legend>
      {source(v.sourceId,sourceId=>change({sourceId,quote:''}))}{quote(v.quote,quote=>change({quote}))}
      <label>{ui('Recorded context')}<select aria-label={ui('Recorded context')} className={input} value={v.context} onChange={e=>change({context:e.target.value as ReviewPassage['context']})}>{([['uncertain','Uncertain'],['current-record','Current record'],['historical','Historical'],['planned','Planned'],['reported','Reported']] as const).map(([value,label])=><option key={value} value={value}>{ui(label)}</option>)}</select></label>
      <label>{ui('Event date (if known)')}<input type="date" className={input} value={v.eventOn??''} onChange={e=>change({eventOn:e.target.value||null})}/></label>
    </fieldset>;};
    return <section className="space-y-3"><h4>{ui('Cross-record discrepancies')}</h4><p>{ui('Compare evidence, timing and attribution. The newest record is not automatically correct. No chart facts are changed here.')}</p>
      {rows.map(d=><article key={d.id} className="border rounded p-3 space-y-3"><label>{ui('Topic')}<input className={input} maxLength={200} value={d.topic} onChange={e=>edit(d.id,{topic:e.target.value})}/></label><div className="grid gap-3 md:grid-cols-2">{side(d,'left')}{side(d,'right')}</div>
        <label>{ui('Review decision')}<select aria-label={ui('Review decision')} className={input} value={d.status} onChange={e=>edit(d.id,{status:e.target.value as Discrepancy['status']},false)}>{([['pending','Pending review'],['clarified','Clarified'],['unresolved','Unresolved']] as const).map(([v,label])=><option key={v} value={v}>{ui(label)}</option>)}</select></label>
        <label>{ui('Clinician assessment')}<textarea className={input} maxLength={2000} value={d.resolution} onChange={e=>edit(d.id,{resolution:e.target.value},false)}/></label>
        <label>{ui('Linked follow-up item')}<select aria-label={ui('Linked follow-up item')} className={input} value={d.followupItemId??''} onChange={e=>edit(d.id,{followupItemId:e.target.value||null},false)}><option value="">{ui('Not linked')}</option>{p.items.map(i=><option key={i.id} value={i.id}>{i.text}</option>)}</select></label>
        {!d.followupItemId&&<Button variant="outline" disabled={p.items.length>=60} onClick={()=>{const id=crypto.randomUUID();onChange({...p,items:[...p.items,{id,category:'question',text:d.topic,sourceId:null,quote:'',decision:'pending',responsible:'',dueOn:null,outcome:''}],discrepancies:rows.map(r=>r.id===d.id?{...r,followupItemId:id}:r)});}}>{ui('Add follow-up review item')}</Button>}
      </article>)}
      <Button variant="outline" disabled={rows.length>=20} onClick={()=>{const side:ReviewPassage={sourceId:'',quote:'',context:'uncertain',eventOn:null};onChange({...p,discrepancies:[...rows,{id:crypto.randomUUID(),topic:'',left:{...side},right:{...side},status:'pending',resolution:'',followupItemId:null}]});}}>{ui('Add discrepancy')}</Button>
    </section>;
  }
  const r=p.treatmentResponse;if(kind!=='response'||!r)return null;
  const edit=(patch:Partial<typeof r>)=>onChange({...p,treatmentResponse:{...r,...patch}});
  const observation=(id:string,patch:Partial<TreatmentObservation>)=>edit({observations:r.observations.map(o=>o.id===id?{...o,...patch}:o),conclusion:''});
  const ordered=[...r.observations].sort((a,b)=>a.on.localeCompare(b.on));
  return <section className="space-y-3"><h4>{ui('Treatment response review')}</h4><p>{ui('Before and after observations do not establish causation. Confirm comparable measures; do not infer missing follow-up or treatment adherence.')}</p>
    <label>{ui('Recorded treatment change')}<textarea className={input} maxLength={2000} value={r.change} onChange={e=>edit({change:e.target.value,conclusion:''})}/></label>
    <label>{ui('Start date')}<input type="date" className={input} value={r.startedOn} onChange={e=>edit({startedOn:e.target.value,conclusion:''})}/></label>
    {source(r.sourceId,sourceId=>edit({sourceId,quote:'',conclusion:''}))}{quote(r.quote,quote=>edit({quote,conclusion:''}))}
    <label>{ui('Clinical question')}<textarea className={input} maxLength={1000} value={r.question} onChange={e=>edit({question:e.target.value,conclusion:''})}/></label>
    {ordered.map(o=><fieldset className="border rounded p-3 space-y-2" key={o.id}><legend>{ui('Observation')} · {o.on?(o.on<r.startedOn?ui('Before'):o.on===r.startedOn?ui('Same day'):ui('After')):ui('Date not recorded')}</legend>
      <label>{ui('Date')}<input className={input} type="date" value={o.on} onChange={e=>observation(o.id,{on:e.target.value})}/></label>
      <label>{ui('Category')}<select aria-label={ui('Category')} className={input} value={o.kind} onChange={e=>observation(o.id,{kind:e.target.value as TreatmentObservation['kind']})}>{([['symptom','Symptom'],['measurement','Measurement'],['adverse-event','Reported adverse event'],['adherence','Reported adherence'],['other','Other']] as const).map(([v,l])=><option key={v} value={v}>{ui(l)}</option>)}</select></label>
      <label>{ui('Reported by')}<select aria-label={ui('Reported by')} className={input} value={o.reporter} onChange={e=>observation(o.id,{reporter:e.target.value as TreatmentObservation['reporter']})}>{([['unknown','Unknown'],['patient','Patient'],['caregiver','Caregiver'],['clinician','Clinician'],['document','Document']] as const).map(([v,l])=><option key={v} value={v}>{ui(l)}</option>)}</select></label>
      {source(o.sourceId,sourceId=>observation(o.id,{sourceId,quote:''}))}{quote(o.quote,quote=>observation(o.id,{quote}))}
      <label>{ui('Observation label')}<input className={input} maxLength={120} value={o.label} onChange={e=>observation(o.id,{label:e.target.value})}/></label>
      <div className="grid grid-cols-2 gap-3"><label>{ui('Value')}<input className={input} maxLength={80} value={o.value} onChange={e=>observation(o.id,{value:e.target.value})}/></label><label>{ui('Unit')}<input className={input} maxLength={80} value={o.unit} onChange={e=>observation(o.id,{unit:e.target.value})}/></label></div>
      <label>{ui('Clinician interpretation')}<textarea className={input} maxLength={1000} value={o.interpretation} onChange={e=>observation(o.id,{interpretation:e.target.value})}/></label>
    </fieldset>)}
    <Button variant="outline" disabled={r.observations.length>=40} onClick={()=>edit({observations:[...r.observations,{id:crypto.randomUUID(),on:'',sourceId:'',quote:'',kind:'other',reporter:'unknown',label:'',value:'',unit:'',interpretation:''}],conclusion:''})}>{ui('Add observation')}</Button>
    <label>{ui('Missing follow-up')}<textarea className={input} maxLength={1000} value={r.missingFollowup} onChange={e=>edit({missingFollowup:e.target.value})}/></label>
    <label>{ui('Clinician assessment')}<textarea className={input} maxLength={2000} value={r.conclusion} onChange={e=>edit({conclusion:e.target.value})}/></label>
  </section>;
}
