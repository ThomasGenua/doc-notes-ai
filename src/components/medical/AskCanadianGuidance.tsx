import { useEffect, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { clinicDayRange, clinicToday } from '@/lib/clinicTime';
import { clinicTodayDate } from '@/lib/followUpDates';
import { GUIDANCE_LICENCE_URL, lookupGuidance, MAX_GUIDANCE_QUESTION, referencesOnly, type GuidanceReference, type GuidanceResult } from '@/lib/canadianGuidance';
import { guidanceTopics } from '@/lib/canadianGuidanceCatalog';
import { useGuidanceRegister } from '@/hooks/useGuidanceRegister';
import {relatedGuidance} from '@/lib/guidanceDiscovery';
import {GuidanceTopicRequests} from './GuidanceTopicRequests';

const external = { target: '_blank', rel: 'noopener noreferrer', referrerPolicy: 'no-referrer' } as const;

function Reference({ source }: { source: GuidanceReference }) {
  const ui = useUiTranslation();
  return <div className="space-y-1 text-sm">
    <a {...external} href={source.url} className="break-words font-medium underline" lang="en">{source.title}</a>
    <p>{source.authors} · {source.jurisdiction} · {ui('Source published')}: <time dateTime={source.published}>{source.published}</time></p>
    <p>{ui('Source update')}: {source.updated ? <time dateTime={source.updated}>{source.updated}</time> : ui('Not stated in this snapshot')}</p>
  </div>;
}

function GuidanceAnswer({ result }: { result: GuidanceResult }) {
  const ui = useUiTranslation();
  if (result.kind === 'unavailable') return <p role="status">{ui('The source check failed. No answer is shown.')}</p>;
  if (result.kind === 'unanswered') return <p role="status">{ui('No approved source answers this exact question. Try a listed question or review other sources.')}</p>;
  if (result.kind === 'withheld') return <div className="space-y-2">
    <p role="status">{ui('No current clinical sign-off for this answer. You can read the original publication.')}</p>
    {result.references.map(source => <Reference key={source.url} source={source}/>)}
  </div>;
  const { topic } = result;
  return <div className="space-y-3">
    <p role="status" className="font-medium">{result.kind === 'preview'
      ? ui('Reviewer preview only — not validated for patient care.')
      : ui('Ontario clinical review: {reviewed}. Review expires: {expires}.', {reviewed: result.release.reviewedOn, expires: result.release.expiresOn})}</p>
    <p lang="en" className="font-semibold">{topic.question}</p>
    {topic.findings.map(source => <article key={source.url} className="space-y-2 rounded border p-3">
      <h4 className="text-sm font-medium">{ui('Summary of this source')}</h4><p lang="en">{source.summary}</p>
      <h4 className="text-sm font-medium">{ui('Exact supporting passage')}</h4>
      <blockquote lang="en" cite={source.url} className="border-l-2 pl-3">{source.passage}</blockquote>
      <p lang="en" className="text-sm">{source.locator}</p>
      <Reference source={source}/>
      <a {...external} href={GUIDANCE_LICENCE_URL} className="text-sm underline">{source.licence}</a>
    </article>)}
    <h4 className="font-medium">{ui('Where sources differ')}</h4>
    {topic.findings.length === 1 ? <p>{ui('Only one source is included. Agreement with other guidelines has not been assessed.')}</p>
      : topic.differences ? <div className="space-y-1"><p lang="en">{topic.differences.note}</p>
        <ul className="list-disc pl-5">{topic.findings.filter(f => topic.differences.sourceUrls.includes(f.url)).map(f =>
          <li key={f.url}><a {...external} className="text-sm underline" href={f.url} lang="en">{f.authors} · {f.locator}</a></li>)}</ul>
      </div> : <p>{ui('No comparison recorded. Do not assume the sources agree.')}</p>}
  </div>;
}

export function AskCanadianGuidance({ standalone }: { standalone: boolean }) {
  const ui = useUiTranslation();
  const allowPreview = standalone && import.meta.env.DEV && import.meta.env.VITE_CANADIAN_GUIDANCE_REVIEW_PREVIEW === '1';
  const [preview, setPreview] = useState(false);
  const [open,setOpen]=useState(false);
  const register=useGuidanceRegister(open);
  const [question, setQuestion] = useState('');
  const [request, setRequest] = useState<{text: string; preview: boolean} | null>(null);
  const [response, setResponse] = useState<{request: typeof request; result: GuidanceResult; day: string; register: typeof register} | null>(null);
  const result = request && response?.request === request && response.register === register ? response.result : null;
  function edit(value: string) { setRequest(null); setResponse(null); setQuestion(value); }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (question.trim()) setRequest({text: question, preview: allowPreview && preview});
  }

  useEffect(() => {
    if (!request) return;
    let active = true;
    const day = clinicTodayDate();
    const finish = (result: GuidanceResult) => { if (active) setResponse({request, result, day, register}); };
    void lookupGuidance(request.text, day, {preview: request.preview, releases:register?.releases??[]}).then(finish, () => finish({kind: 'unavailable'}));
    return () => { active = false; };
  }, [request,register]);

  // An open/suspended tab must not continue displaying yesterday's release.
  useEffect(() => {
    if (result?.kind !== 'reviewed' || !response) return;
    const check = () => { if (response.day !== clinicTodayDate())
      setResponse(current=>current?.result.kind==='reviewed'?{...current,result:referencesOnly(current.result.topic)}:current); };
    check();
    const timer = window.setTimeout(check, Math.max(0, clinicDayRange(clinicToday()).end.getTime() - Date.now() + 1));
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => { window.clearTimeout(timer); window.removeEventListener('focus', check); document.removeEventListener('visibilitychange', check); };
  }, [response, result]);

  return <details className="space-y-3 rounded-lg border bg-card p-3" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">{ui('Ask Canadian Guidance')}</summary>
    <p className="text-sm">{ui('Use a general question, without patient details. Lookup stays in this tab and does not change the note.')}</p>
    <p className="text-sm text-muted-foreground">{ui('This small English-language collection is not a live guideline search.')}</p>
    {!register?.releases.length && !allowPreview && <p className="text-sm">{ui('Original publications are available. Reviewed answers require a current register.')}</p>}
    <form onSubmit={submit} className="space-y-3" autoComplete="off">
      <fieldset className="space-y-1"><legend className="text-sm font-medium">{ui('Questions in this collection')}</legend>
        {guidanceTopics.filter(topic => !topic.withdrawn).map(topic => <Button type="button" key={topic.id} variant="outline" size="sm"
          className="mr-2 text-left" lang="en" onClick={() => edit(topic.question)}>{topic.question}</Button>)}
      </fieldset>
      <label className="block">{ui('Your general question')}<input className="block w-full rounded border bg-background p-2"
        value={question} onChange={e => edit(e.target.value)} maxLength={MAX_GUIDANCE_QUESTION} spellCheck={false} autoComplete="off" /></label>
      {allowPreview && <label className="block text-sm"><input type="checkbox" checked={preview} onChange={e => {
        setPreview(e.target.checked); setRequest(null); setResponse(null);
      }}/> {ui('Preview unvalidated answers for editorial review only')}</label>}
      <Button type="submit" disabled={!question.trim()}>{ui('Look up question')}</Button>
    </form>
    {request && !result && <p role="status">{ui('Checking sources…')}</p>}
    {result && (result.kind !== 'preview' || (preview && allowPreview)) &&
      (result.kind !== 'reviewed' || response.day === clinicTodayDate()) && <GuidanceAnswer result={result}/>}
    {result?.kind==='unanswered'&&request&&<div className="space-y-2">
      {relatedGuidance(request.text).map(t=><div key={t.id} className="rounded border p-2">
        <p>{ui('Related question, not an answer to your wording')}</p><p lang="en">{t.question}</p><p lang="en">{t.scope}</p>
        <Button type="button" variant="outline" onClick={()=>edit(t.question)}>{ui('Choose this exact question')}</Button>
      </div>)}
      <GuidanceTopicRequests/>
    </div>}
  </details>;
}
