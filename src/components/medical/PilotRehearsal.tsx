import {useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useUnsavedWork} from '@/hooks/useUnsavedWork';
import {rehearsalCases,rehearsalReport,rehearsalSummary,type RehearsalRating,type RehearsalRatings} from '@/lib/pilotRehearsal';
export function PilotRehearsal(){
  const ui=useUiTranslation(),[ratings,setRatings]=useState<RehearsalRatings>({}),[notice,setNotice]=useState(''),dirty=useRef(false);
  const clear=()=>{setRatings({});setNotice('');dirty.current=false;};
  useUnsavedWork('pilot-rehearsal',{dirty:()=>dirty.current,save:async()=>false,discard:async()=>clear(),abandon:clear});
  const summary=rehearsalSummary(ratings);
  return <details className="rounded border p-3 space-y-3"><summary>{ui('Synthetic specialty rehearsal')}</summary>
    <p>{ui('Use these fictional sources to review actual generated output separately. No model runs here. Rate only what you observed; no patient information belongs in this worksheet.')}</p>
    <p>{ui('Cases and check criteria are in English, with one French source. Fluent clinical review is required; this small set cannot qualify any language or specialty.')}</p>
    {rehearsalCases.map(c=><details className="border rounded p-3" key={c.id}><summary lang="en">{c.specialty}</summary><p className="my-3 whitespace-pre-wrap" lang={c.id==='french-attribution'?'fr':'en'}>{c.source}</p>
      {c.checks.map((check,i)=><label className="block my-2" key={i}><span lang="en">{check}</span><select className="ml-2 rounded border bg-background p-2" value={ratings[`${c.id}:${i}`]??''} onChange={e=>{const value=e.target.value;setRatings(r=>{const next={...r};if(value)next[`${c.id}:${i}`]=value as RehearsalRating;else delete next[`${c.id}:${i}`];return next;});dirty.current=true;setNotice('');}}>
        <option value="">{ui('Not assessed')}</option><option value="pass">{ui('Observed pass')}</option><option value="fail">{ui('Observed failure')}</option><option value="uncertain">{ui('Uncertain')}</option>
      </select></label>)}
    </details>)}
    <p>{ui('Reviewed')}: {summary.reviewed}/{summary.total} · {ui('Observed failure')}: {summary.failed} · {ui('Uncertain')}: {summary.uncertain}</p>
    <p role={summary.failed?'alert':undefined}>{ui('Synthetic ratings are not clinical validation or release approval. Review failures with the clinic before proceeding; record model, prompt and reviewer evidence in your approved validation process.')}</p>
    <Button variant="outline" onClick={async()=>{try{await navigator.clipboard.writeText(JSON.stringify(rehearsalReport(ratings),null,2));setNotice(ui('Rehearsal report copied. Ratings remain unsaved in this tab.'));}catch{setNotice(ui('Could not copy. Please try again.'));}}}>{ui('Copy rehearsal report')}</Button>
    {notice&&<p role="status">{notice}</p>}
  </details>;
}
