import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {api,apiGet} from '@/lib/api/client';
import type {PacketSources} from '@/lib/visitPacket';
import type {ExistingTask} from '@/lib/followUpReview';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {ChartLetterHistory} from './ChartLetterHistory';
import {NoteLetterFollowThrough} from './NoteLetterFollowThrough';

const steps=['Review note','Patient instructions','Referral review','Follow-up review','Export and filing'] as const;
interface Props{noteId:string;patientId:string;refreshKey:string;hasUnsavedEdits:boolean;signed:boolean;onReviewNote:()=>void;onSign:()=>void;onInstructions:()=>void;onReferral?:()=>void;onWorkNote?:()=>void;onOpenLetter?:(kind:'referral_letter'|'work_note')=>void;onFollowUp:()=>void;onTasks:()=>void;onPacket:()=>void;onHandoff:()=>void}
export function FinishVisitPanel(props:Props){return <Guide key={`${props.patientId}:${props.noteId}`} {...props}/>;}
function Guide(p:Props){
  const ui=useUiTranslation(),[open,setOpen]=useState(false),[step,setStep]=useState(0),[snapshot,setSnapshot]=useState<{sources:PacketSources;tasks:ExistingTask[]}|null>(null);
  const [busy,setBusy]=useState(false),[failed,setFailed]=useState(false),epoch=useRef(0);
  async function refresh(){
    const mine=++epoch.current;setBusy(true);setSnapshot(null);setFailed(false);
    try{
      const [sources,tasks]=await Promise.all([apiGet<PacketSources>(`/visit-packets/sources?noteId=${encodeURIComponent(p.noteId)}`),api.rpc<ExistingTask[]>('note_follow_up_tasks',{p_note_id:p.noteId})]);
      if(mine!==epoch.current)return;
      if(sources.error||tasks.error||!sources.data||!Array.isArray(sources.data.instructions)||!Array.isArray(tasks.data)||sources.data.note.id!==p.noteId||sources.data.note.patientId!==p.patientId){setFailed(true);return;}
      setSnapshot({sources:sources.data,tasks:tasks.data});
    }catch{if(mine===epoch.current)setFailed(true);}finally{if(mine===epoch.current)setBusy(false);}
  }
  useEffect(()=>{if(open)void refresh();return()=>{
    // This is a generation counter, not a DOM node; invalidate the latest request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    epoch.current++;
  };
    // Keyed to one immutable note; refresh on navigation or persisted note/task changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[open,step,p.refreshKey]);
  const [lettersOpened,setLettersOpened]=useState(false);
  return <section className="rounded-lg border bg-card p-4 space-y-3" aria-label={ui('Finish this visit')}>
    <Button variant="outline" aria-expanded={open} onClick={()=>setOpen(v=>!v)}>{ui('Finish this visit')}</Button>
    {open&&<><p>{ui('A guided review, not automatic completion. Signing, sending and filing remain separate actions.')}</p>
      {p.hasUnsavedEdits&&<p role="alert">{ui('Unsaved note changes: status and generated drafts use the saved note. Save and refresh before proceeding.')}</p>}
      <nav aria-label={ui('Visit review steps')} className="flex flex-wrap gap-2">{steps.map((label,index)=><Button key={label} variant={step===index?'default':'outline'} aria-current={step===index?'step':undefined} onClick={()=>{setStep(index);if(index===2)setLettersOpened(true);}}>{index+1}. {ui(label)}</Button>)}</nav>
      <Button variant="ghost" disabled={busy} onClick={()=>void refresh()}>{ui('Refresh visit status')}</Button>
      {busy&&<p role="status">{ui('Loading…')}</p>}{failed&&<p role="alert">{ui('Visit status unavailable. Nothing is marked complete; retry the status check.')}</p>}
      {snapshot&&<div className="rounded bg-muted p-3 text-sm" aria-label={ui('Saved visit status')}>
        <p>{ui(snapshot.sources.note.signed?'Signed in this app':'Note still needs signing')}</p>
        <p>{ui('Instructions awaiting review')}: {snapshot.sources.instructions.filter(i=>!i.reviewed).length} / {snapshot.sources.instructions.length}</p>
        <p>{ui('Recorded follow-up tasks')}: {snapshot.tasks.length}; {ui('Source changed — re-link and review')}: {snapshot.tasks.filter(t=>t.source_changed).length}</p>
        <p>{ui('Counts describe saved app records, not whether care is complete or anything was delivered.')}</p>
      </div>}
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
    <fieldset disabled={p.hasUnsavedEdits} hidden={!open||step!==2} className="space-y-4">{lettersOpened&&<>
      <NoteLetterFollowThrough patientId={p.patientId} noteId={p.noteId} onOpenLetter={p.onOpenLetter}/>
      <ChartLetterHistory patientId={p.patientId} onOpenLetter={p.onOpenLetter}/>
    </>}</fieldset>
    {open&&<div className="flex gap-2"><Button variant="outline" disabled={step===0} onClick={()=>{setStep(s=>s-1);if(step===3)setLettersOpened(true);}}>{ui('Previous step')}</Button><Button variant="outline" disabled={step===steps.length-1} onClick={()=>{setStep(s=>s+1);if(step===1)setLettersOpened(true);}}>{ui('Next step')}</Button></div>}
  </section>;
}
