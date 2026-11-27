import { useEffect, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { clinicDayRange, clinicToday } from '@/lib/clinicTime';
import { clinicTodayDate } from '@/lib/followUpDates';
import {lookupGuidance,MAX_GUIDANCE_QUESTION,referencesOnly,type GuidanceResult} from '@/lib/canadianGuidance';
import {GuidanceAnswer} from './GuidanceAnswer';
import {PatientEvidenceCard} from './PatientEvidenceCard';
import { guidanceTopics } from '@/lib/canadianGuidanceCatalog';
import { ontarioPathways } from '@/lib/ontarioBedside';
import { useGuidanceRegister } from '@/hooks/useGuidanceRegister';
import {relatedGuidance} from '@/lib/guidanceDiscovery';
import {GuidanceTopicRequests} from './GuidanceTopicRequests';
import {VisitGuidanceTopics} from './VisitGuidanceTopics';
import {GuidancePubmedDraft} from './GuidancePubmedDraft';


export function AskCanadianGuidance({ standalone,visit=false,seed }: { standalone: boolean;visit?:boolean;seed?:string }) {
  const ui = useUiTranslation();
  const allowPreview = standalone && import.meta.env.DEV && import.meta.env.VITE_CANADIAN_GUIDANCE_REVIEW_PREVIEW === '1';
  const [preview, setPreview] = useState(false);
  const [open,setOpen]=useState(seed!==undefined);
  const register=useGuidanceRegister(open);
  const [question, setQuestion] = useState(seed??'');
  const [browse,setBrowse]=useState('');
  const [researchSource,setResearchSource]=useState<string|null>(null);
  const [patientView,setPatientView]=useState<{id:string;sha:string;record:string}|null>(null);
  const [request, setRequest] = useState<{text: string; preview: boolean} | null>(null);
  const [response, setResponse] = useState<{request: typeof request; result: GuidanceResult; day: string; register: typeof register} | null>(null);
  const result = request && response?.request === request && response.register === register ? response.result : null;
  const bedsideAnswer=open&&result?.kind==='reviewed'&&result.topic.patientCard&&register&&Date.now()<register.deadline&&
    response?.day===clinicTodayDate()?result:null;
  function edit(value: string) { setRequest(null); setResponse(null); setQuestion(value); }
  function pick(value: string) {
    edit(value);
    if (visit) setRequest({text: value, preview: false});
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (question.trim()) setRequest({text: question, preview: allowPreview && preview});
  }
  // This narrows the shelf, never the exact-match/release gate. It is not sent anywhere.
  const words=browse.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const onShelf=(s:string)=>!visit||words.every(w=>s.toLowerCase().includes(w));
  const shelf=guidanceTopics.filter(t=>!t.withdrawn&&onShelf(t.question+' '+(t.editorialScope?.population??'')+' '+t.findings[0]?.jurisdiction));
  if(visit)shelf.sort((a,b)=>Number(b.findings[0]?.jurisdiction==='Ontario')-Number(a.findings[0]?.jurisdiction==='Ontario'));
  const pathways=ontarioPathways.filter(p=>onShelf(p.question+' '+p.label));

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

  return <details open={open} className="space-y-3 rounded-lg border bg-card p-3" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">{ui(visit?'Ask this visit: Ontario guidance':'Ask Canadian Guidance')}</summary>
    <p className="text-sm">{ui('Use a general question, without patient details. Lookup stays in this tab and does not change the note.')}</p>
    <p className="text-sm text-muted-foreground">{ui('This small English-language collection is not a live guideline search.')}</p>
    {visit&&open&&<VisitGuidanceTopics choose={edit} question={question}/>}
    {!register?.releases.length && !allowPreview && <p className="text-sm">{ui('Original publications are available. Reviewed answers require a current register.')}</p>}
    {visit&&<label className="block">{ui('Find a bedside question')}<input type="search" autoComplete="off" spellCheck={false}
      maxLength={MAX_GUIDANCE_QUESTION} className="block w-full rounded border bg-background p-2" value={browse}
      onChange={e=>{setBrowse(e.target.value);edit('');}}/></label>}
    <form onSubmit={submit} className="space-y-3" autoComplete="off">
      <fieldset className="space-y-1"><legend className="text-sm font-medium">{ui('Questions in this collection')}</legend>
        {shelf.map(topic => <Button type="button" key={topic.id} variant="outline" size="sm"
          className="mr-2 h-auto whitespace-normal text-left" lang="en" onClick={() => pick(topic.question)}>{topic.question}</Button>)}
      </fieldset>
      <fieldset className="space-y-1"><legend className="text-sm font-medium">{ui('Ontario program pathways · links only')}</legend>
        {pathways.map(p => <Button key={p.question} type="button" variant="outline" size="sm" className="mr-2 h-auto whitespace-normal text-left"
          lang="en" onClick={()=>{edit(p.question);setRequest({text:p.question,preview:false});}}>{p.question}</Button>)}
      </fieldset>
      {visit&&!shelf.length&&!pathways.length&&<p role="status">{ui('No matching listed question. You can still enter a general question below.')}</p>}
      <label className="block">{ui('Your general question')}<input className="block w-full rounded border bg-background p-2"
        value={question} onChange={e => edit(e.target.value)} maxLength={MAX_GUIDANCE_QUESTION} spellCheck={false} autoComplete="off" /></label>
      {allowPreview && <label className="block text-sm"><input type="checkbox" checked={preview} onChange={e => {
        setPreview(e.target.checked); setRequest(null); setResponse(null);
      }}/> {ui('Preview unvalidated answers for editorial review only')}</label>}
      <Button type="submit" disabled={!question.trim()}>{ui('Look up question')}</Button>
    </form>
    {request && !result && <p role="status">{ui('Checking sources…')}</p>}
    {result && (result.kind !== 'preview' || (preview && allowPreview)) &&
      (result.kind !== 'reviewed' || response.day === clinicTodayDate()&&!!register&&Date.now()<register.deadline) && <GuidanceAnswer result={result}/>}
    {visit&&result?.kind==='reviewed'&&register&&Date.now()<register.deadline&&response?.day===clinicTodayDate()&&
      <p>{ui('This answers the displayed source question only. It does not establish eligibility or a plan for this patient.')}</p>}
    {bedsideAnswer&&<Button type="button" variant="outline" onClick={()=>setPatientView({id:bedsideAnswer.topic.id,
      sha:bedsideAnswer.release.sha256,record:bedsideAnswer.release.reviewRecord})}>{ui('Show this to my patient')}</Button>}
    {patientView&&<PatientEvidenceCard answer={bedsideAnswer?.topic.id===patientView.id&&bedsideAnswer.release.sha256===patientView.sha&&
      bedsideAnswer.release.reviewRecord===patientView.record?bedsideAnswer:null} onClose={()=>setPatientView(null)}/>}
    {request&&researchSource!==request.text&&(result?.kind==='unanswered'||result?.kind==='withheld'||result?.kind==='unavailable')&&
      <Button type="button" variant="outline" onClick={()=>{
        if(researchSource!==null&&researchSource!==request.text&&!window.confirm(ui('Replace the current PubMed draft and its unsaved research?')))return;
        setResearchSource(request.text);
      }}>{ui('Continue in PubMed research')}</Button>}
    {researchSource!==null&&<GuidancePubmedDraft key={researchSource} source={researchSource} onClose={()=>setResearchSource(null)}/>}
    {result?.kind==='unanswered'&&request&&<div className="space-y-2">
      {relatedGuidance(request.text).map(t=><div key={t.id} className="rounded border p-2">
        <p>{ui('Related question, not an answer to your wording')}</p><p lang="en">{t.question}</p><p lang="en">{t.scope}</p>
        <Button type="button" variant="outline" onClick={()=>edit(t.question)}>{ui('Choose this exact question')}</Button>
      </div>)}
      <GuidanceTopicRequests/>
    </div>}
  </details>;
}
