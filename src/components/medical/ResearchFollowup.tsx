import {useState} from 'react';
import {Button} from '@/components/ui/button';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import type {EvidenceSource} from '@/lib/researchWorkbench';
import {EvidenceStrength} from './EvidenceStrength';
import {findResearchPassages,type FollowupClaim} from '@/lib/researchPassages';

interface Turn {question:string;mode:'local'|'model';claims:FollowupClaim[]}
export function ResearchFollowup({sources,model,host}:{sources:EvidenceSource[];model:boolean;host:string}){
  const ui=useUiTranslation(),client=useWorkflowClient('selected-abstract-followup');
  const [question,setQuestion]=useState(''),[turns,setTurns]=useState<Turn[]>([]),[consent,setConsent]=useState(false);
  const trimmed=question.trim(),ready=trimmed.length>=5&&!client.busy;
  const append=(mode:Turn['mode'],claims:FollowupClaim[])=>{setTurns(t=>[...t.slice(-5),{question:trimmed,mode,claims}]);setQuestion('');setConsent(false);};
  const prior=turns.filter(t=>t.mode==='model').slice(-2).map(t=>t.question);
  const flagged=sources.some(s=>s.notices.length||s.publicationTypes.some(t=>/erratum|retract|expression of concern|corrected and republished/i.test(t)));
  return <section className="rounded border p-3 space-y-3" aria-label={ui('Ask about these sources')}>
    <h5 className="font-semibold">{ui('Ask about these sources')}</h5>
    <p>{ui('Use a general question only. Passage search stays in this tab and never changes a chart.')}</p>
    <label className="block">{ui('Follow-up question')}<input className="block w-full rounded border bg-background p-2" maxLength={600} disabled={client.busy} value={question} onChange={e=>{setQuestion(e.target.value);setConsent(false);}}/></label>
    <Button variant="outline" disabled={!ready} onClick={()=>{client.setError('');append('local',findResearchPassages(trimmed,sources));}}>{ui('Find passages in selected abstracts')}</Button>
    {flagged&&<p role="note">{ui('A selected source has a publication notice. Review the original before interpreting it.')}</p>}
    {model?<><p>{ui('Model provider: {host}',{host})}</p><label className="block"><input type="checkbox" disabled={!ready||flagged} checked={consent} onChange={e=>setConsent(e.target.checked)}/> {ui('Send this patient-free question, up to two previous model questions, and the selected abstracts to this provider.')}</label>
      <Button disabled={!ready||!consent||flagged} onClick={async()=>{
        const r=await client.run<{claims:FollowupClaim[]}>('research/follow-up',{question:trimmed,previousQuestions:prior,sources:sources.map(({pmid,hash})=>({pmid,hash})),confirmed:true,noPatientData:true});
        if(r)append('model',r.claims);
      }}>{ui('Ask the model about these sources')}</Button></>:<p>{ui('Model answers are off. You can still search the selected abstracts for exact passages.')}</p>}
    {client.busy&&<p role="status">{ui('Checking selected sources…')}</p>}{client.error&&<p role="alert" lang="en">{client.error}</p>}
    <div aria-live="polite" className="space-y-3">{turns.map((turn,i)=><article key={i} className="border-l-2 pl-3 space-y-1">
      <h6 className="font-semibold" translate="no">{turn.question}</h6>
      <p>{ui(turn.mode==='local'?'Matching passages, not a clinical answer.':'Model draft. Verify each interpretation against its quotation.')}</p>
      {!turn.claims.length&&<p>{ui(turn.mode==='local'?'No matching passage found. Open the full text; this is not evidence of absence.':'The selected abstracts do not directly answer this question.')}</p>}
      {turn.claims.map((c,k)=>{const source=sources.find(s=>s.pmid===c.pmid);return source&&<div key={k} className="space-y-1">{c.answer&&<p translate="no">{c.answer}</p>}<blockquote className="border-l pl-2" translate="no">{c.quote}</blockquote>
        <a className="underline" translate="no" href={source.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{source.title} · {ui('PMID')} {source.pmid}</a>
        <EvidenceStrength source={source}/></div>;})}
    </article>)}</div>
    {turns.length>0&&<Button variant="ghost" disabled={client.busy} onClick={()=>{setTurns([]);setQuestion('');setConsent(false);client.setError('');}}>{ui('Clear follow-up conversation')}</Button>}
  </section>;
}
