import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { answerCoverage, emptyDecisionMemory, type CarePayload, type CareSource, type CareKind, type ConsultationQuestion } from '@/lib/careCases';
const input='block w-full rounded border bg-background p-2';
export function DecisionConsultFields({kind,payload,sources,onChange,saved}:{kind:CareKind;payload:CarePayload;sources:CareSource[];onChange:(p:CarePayload)=>void;saved:boolean}) {
  const ui=useUiTranslation();
  if(kind==='decision') {
    const memory=payload.decisionMemory??emptyDecisionMemory();
    return <section className="space-y-3 rounded border p-3">
      <h4>{ui('Clinical decision memory')}</h4>
      <p>{ui('Record your actual reasoning. State when alternatives or patient preferences were not discussed. No rationale is inferred by AI.')}</p>
      {([['choice','Decision made',2000],['rationale','Why this decision was made',3000],['alternatives','Alternatives discussed',2000],['patientPreference','Patient preference as recorded',2000],['revisitWhen','When to revisit this decision',2000]] as const).map(([key,label,max])=><label className="block" key={key}>{ui(label)}<textarea className={input} rows={3} maxLength={max} value={memory[key]} onChange={e=>onChange({...payload,decisionMemory:{...memory,[key]:e.target.value}})}/></label>)}
      <label className="block">{ui('Supporting source')}<select className={input} value={memory.sourceId??''} onChange={e=>onChange({...payload,decisionMemory:{...memory,sourceId:e.target.value||null,quote:''}})}><option value="">{ui('Clinician-entered; no source corroboration claimed')}</option>{sources.map(s=><option key={s.id} value={s.id}>{s.label}</option>)}</select></label>
      {memory.sourceId&&<label className="block">{ui('Exact supporting passage')}<textarea className={input} maxLength={2500} value={memory.quote} onChange={e=>onChange({...payload,decisionMemory:{...memory,quote:e.target.value}})}/></label>}
    </section>;
  }
  if(kind!=='consultation')return null;
  const review=payload.consultation??{referralId:'',reportId:'',questions:[]};
  const update=(id:string,patch:Partial<ConsultationQuestion>)=>onChange({...payload,consultation:{...review,questions:review.questions.map(q=>q.id===id?{...q,...patch,...(('question'in patch||'referralQuote'in patch||('reportQuote'in patch&&!('coverage'in patch)))?{coverage:'pending' as const,assessment:''}:{})}:q)}});
  return <section className="space-y-3 rounded border p-3">
    <h4>{ui('Specialist-answer review')}</h4>
    <p>{ui('Link the original referral and approved report below. Assess each question yourself. Not located does not mean the specialist failed to address it elsewhere.')}</p>
    <div className="grid gap-3 md:grid-cols-2">{([['referralId','Original referral','referral'],['reportId','Consultation report','document']] as const).map(([key,label,type])=><div key={key}><label>{ui(label)}<select className={input} disabled={saved} value={review[key]} onChange={e=>onChange({...payload,consultation:{...review,[key]:e.target.value,questions:review.questions.map(q=>({...q,coverage:'pending',assessment:'',...(key==='reportId'?{reportQuote:''}:{referralQuote:''})}))}})}><option value="">{ui('Choose a linked source')}</option>{sources.filter(s=>s.kind===type).map(s=><option value={s.id} key={s.id}>{s.label}</option>)}</select></label>
      {sources.find(s=>s.id===review[key])&&<pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded bg-muted p-2 text-sm" translate="no">{sources.find(s=>s.id===review[key])!.content}</pre>}
    </div>)}</div>
    {review.questions.map((q,index)=><fieldset key={q.id} className="space-y-2 rounded border p-3"><legend>{ui('Referral question')} {index+1}</legend>
      <label className="block">{ui('Referral question')}<textarea className={input} maxLength={1000} value={q.question} onChange={e=>update(q.id,{question:e.target.value})}/></label>
      <label className="block">{ui('Exact referral passage')}<textarea className={input} maxLength={2500} value={q.referralQuote} onChange={e=>update(q.id,{referralQuote:e.target.value})}/></label>
      <label className="block">{ui('Exact report passage')}<textarea className={input} maxLength={2500} value={q.reportQuote} onChange={e=>update(q.id,{reportQuote:e.target.value})}/></label>
      <label className="block">{ui('Answer coverage')}<select className={input} value={q.coverage} onChange={e=>update(q.id,{coverage:e.target.value as ConsultationQuestion['coverage'],assessment:'',...(e.target.value==='not_located'?{reportQuote:''}:{})})}>{answerCoverage.map(([v,label])=><option key={v} value={v}>{ui(label)}</option>)}</select></label>
      <label className="block">{ui('Clinician assessment of the answer')}<textarea className={input} maxLength={2000} value={q.assessment} onChange={e=>update(q.id,{assessment:e.target.value})}/></label>
      <label className="block">{ui('Linked follow-up review item')}<select className={input} value={q.followupItemId??''} onChange={e=>update(q.id,{followupItemId:e.target.value||null})}><option value="">{ui('Not linked')}</option>{payload.items.map(i=><option key={i.id} value={i.id}>{i.text}</option>)}</select></label>
      {!q.followupItemId&&<Button variant="outline" disabled={payload.items.length>=60||!q.question.trim()} onClick={()=>{
        const id=crypto.randomUUID();onChange({...payload,consultation:{...review,questions:review.questions.map(item=>item.id===q.id?{...item,followupItemId:id}:item)},items:[...payload.items,{id,category:'question',text:q.question,sourceId:null,quote:'',decision:'pending',responsible:'',dueOn:null,outcome:''}]});
      }}>{ui('Add follow-up for this question')}</Button>}
      {!saved&&<Button variant="outline" onClick={()=>onChange({...payload,consultation:{...review,questions:review.questions.filter(item=>item.id!==q.id)}})}>{ui('Remove unsaved question')}</Button>}
    </fieldset>)}
    <Button variant="outline" disabled={review.questions.length>=20} onClick={()=>onChange({...payload,consultation:{...review,questions:[...review.questions,{id:crypto.randomUUID(),question:'',referralQuote:'',coverage:'pending',reportQuote:'',assessment:'',followupItemId:null}]}})}>{ui('Add referral question')}</Button>
    <p>{ui('Record recommendations in Reviewed actions and observations. Accepted actions need an owner. Closing this review does not close the referral or contact anyone.')}</p>
  </section>;
}
