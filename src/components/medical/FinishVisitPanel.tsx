import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {apiPost} from '@/lib/api/client';
import type {EncounterBoard} from '@/lib/encounterWork';
import {isVisitBoard,visitCompletion} from '@/lib/visitCompletion';
import {VisitCompletionSummary} from './VisitCompletionSummary';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {ChartLetterHistory} from './ChartLetterHistory';
import {VisitPaperworkBundle} from './VisitPaperworkBundle';

const steps=['Review note','Patient instructions','Referral review','Follow-up review','Export and filing'] as const;
interface Props{noteId:string;patientId:string;refreshKey:string;hasUnsavedEdits:boolean;signed:boolean;onReviewNote:()=>void;onSign:()=>void;onInstructions:()=>void;onReferral?:()=>void;onWorkNote?:()=>void;onOpenLetter?:(kind:'referral_letter'|'work_note')=>void;onFollowUp:()=>void;onTasks:()=>void;onPacket:()=>void;onHandoff:()=>void}
type BundleProps={onDocumentsPrepared?:()=>void;onOpenDocuments?:()=>void};
export function FinishVisitPanel(props:Props&BundleProps){return <Guide key={`${props.patientId}:${props.noteId}`} {...props}/>;}
function Guide(p:Props&BundleProps){
  const ui=useUiTranslation(),[open,setOpen]=useState(false),[step,setStep]=useState(0),[snapshot,setSnapshot]=useState<EncounterBoard|null>(null);
  const [busy,setBusy]=useState(false),[failed,setFailed]=useState(false),epoch=useRef(0);
  const resumeNext=useRef(false);
  async function refresh(resume=false){
    resumeNext.current=false;
    const mine=++epoch.current;setBusy(true);setSnapshot(null);setFailed(false);
    try{
      const result=await apiPost<EncounterBoard>('/clinical/connected/encounter-work/board',{noteId:p.noteId,patientId:p.patientId});
      if(mine!==epoch.current)return;
      if(result.error||!isVisitBoard(result.data,p.noteId,p.patientId)){setFailed(true);return;}
      setSnapshot(result.data);
      if(resume){const next=visitCompletion(result.data).next;setStep(next??0);if(next===2)setLettersOpened(true);}
    }catch{if(mine===epoch.current)setFailed(true);}finally{if(mine===epoch.current)setBusy(false);}
  }
  useEffect(()=>{if(open)void refresh(resumeNext.current);return()=>{
    // This is a generation counter, not a DOM node; invalidate the latest request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    epoch.current++;
  };
    // Keyed to one immutable note; refresh on opening or persisted note/task changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[open,p.refreshKey]);
  const [lettersOpened,setLettersOpened]=useState(false);
  return <section className="rounded-lg border bg-card p-4 space-y-3" aria-label={ui('Finish this visit')}>
    <Button variant="outline" aria-expanded={open} onClick={()=>setOpen(v=>!v)}>{ui('Finish this visit')}</Button>
    <Button variant="outline" disabled={busy||p.hasUnsavedEdits} onClick={()=>{if(open)void refresh(true);else{resumeNext.current=true;setOpen(true);}}}>{ui('Resume next unfinished review')}</Button>
    {open&&<><p>{ui('A guided review, not automatic completion. Signing, sending and filing remain separate actions.')}</p>
      {p.hasUnsavedEdits&&<p role="alert">{ui('Unsaved note changes: status and generated drafts use the saved note. Save and refresh before proceeding.')}</p>}
      {p.onDocumentsPrepared&&p.onOpenDocuments&&(p.signed&&!p.hasUnsavedEdits
        ?<VisitPaperworkBundle key={p.refreshKey} noteId={p.noteId} patientId={p.patientId} onPrepared={p.onDocumentsPrepared} onOpen={p.onOpenDocuments}/>
        :<p>{ui('Paperwork bundles become available after the note is signed.')}</p>)}
      <nav aria-label={ui('Visit review steps')} className="flex flex-wrap gap-2">{steps.map((label,index)=><Button key={label} variant={step===index?'default':'outline'} aria-current={step===index?'step':undefined} onClick={()=>{setStep(index);if(index===2)setLettersOpened(true);}}>{index+1}. {ui(label)}</Button>)}</nav>
      <Button variant="ghost" disabled={busy} onClick={()=>void refresh()}>{ui('Refresh visit status')}</Button>
      {busy&&<p role="status">{ui('Loading…')}</p>}{failed&&<p role="alert">{ui('Visit status unavailable. Nothing is marked complete; retry the status check.')}</p>}
      {snapshot&&<VisitCompletionSummary board={snapshot} disabled={p.hasUnsavedEdits} onStep={index=>{setStep(index);if(index===2)setLettersOpened(true);}}/>}
      <div className="space-y-3" hidden={step!==0}><h3>{ui('Review note')}</h3><Button onClick={p.onReviewNote}>{ui('Open note text')}</Button> {!p.signed&&<Button variant="outline" onClick={p.onSign}>{ui('Open signing review')}</Button>}</div>
      <fieldset disabled={p.hasUnsavedEdits} className="space-y-3">
      <div className="space-y-3" hidden={step!==1}><h3>{ui('Patient instructions')}</h3><Button onClick={p.onInstructions}>{ui('Review patient instructions')}</Button></div>
      <div className="space-y-3" hidden={step!==2}><h3>{ui('Referral review')}</h3><p>{ui('Letters below are chart-wide. Verify the visit, destination and sources; a saved letter is not a sent referral.')}</p>
        {p.onReferral&&<Button onClick={p.onReferral}>{ui('Prepare referral letter')}</Button>}
        {p.onWorkNote&&<Button variant="outline" onClick={p.onWorkNote}>{ui('Prepare work or school note')}</Button>}
        {p.signed&&<p className="text-sm text-muted-foreground">{ui('From this signed note. The plan is not copied. The assessment is included only if you tick it on the letter.')}</p>}
        {p.signed&&<p className="text-sm text-muted-foreground">{ui('From this signed note. Only the seen-on day is used. Findings, assessment, and plan are not copied.')}</p>}
      </div>
      <div className="space-y-3" hidden={step!==3}><h3>{ui('Follow-up review')}</h3><Button onClick={p.onFollowUp}>{ui('Review follow-up actions')}</Button> <Button variant="outline" onClick={p.onTasks}>{ui('Open recorded tasks')}</Button></div>
      <div className="space-y-3" hidden={step!==4}><h3>{ui('Export and filing')}</h3><Button onClick={p.onPacket}>{ui('Open visit packet')}</Button> <Button variant="outline" disabled={!p.signed} onClick={p.onHandoff}>{ui('Open EMR handoff')}</Button><p>{ui('Downloading is not delivery. Confirm the destination and use the existing handoff controls.')}</p></div>
      </fieldset>
    </>}
    {/* Once opened, keep the history mounted even when the guide collapses. */}
    <fieldset disabled={p.hasUnsavedEdits} hidden={!open||step!==2} className="space-y-4">{lettersOpened&&
      <ChartLetterHistory patientId={p.patientId} onOpenLetter={p.onOpenLetter}/>
    }</fieldset>
    {open&&<div className="flex gap-2"><Button variant="outline" disabled={step===0} onClick={()=>{setStep(s=>s-1);if(step===3)setLettersOpened(true);}}>{ui('Previous step')}</Button><Button variant="outline" disabled={step===steps.length-1} onClick={()=>{setStep(s=>s+1);if(step===1)setLettersOpened(true);}}>{ui('Next step')}</Button></div>}
  </section>;
}
