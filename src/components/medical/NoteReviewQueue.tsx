import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {nextReviewNote} from '@/lib/noteReviewQueue';
import {unsavedWork} from '@/lib/unsavedWork';
export function ReviewQueueStart({onOpen}:{onOpen:(id:string)=>Promise<void>}){
  const ui=useUiTranslation();
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
  async function start(){setBusy(true);setMessage('');try{const id=await nextReviewNote();if(id)await onOpen(id);else setMessage(ui('No active-chart drafts or pending-review notes found. This is not a care-completion check.'));}catch(e){setMessage((e as Error).message);}finally{setBusy(false);}}
  return <section className="border-b p-3"><Button variant="outline" disabled={busy} onClick={()=>void start()}>{ui('Start note review queue')}</Button><p role="status">{message}</p></section>;
}
export function NoteReviewControls({onNext,onSave,onSignNext,onExit,signed}:{onNext:()=>Promise<void>;onSave:()=>Promise<boolean>;onSignNext:()=>void;onExit:()=>void;signed:boolean}){
  const ui=useUiTranslation();
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const advancing=useRef(false);
  async function advance(save=false){if(advancing.current)return;advancing.current=true;setBusy(true);setError('');try{
    if(save&&!await onSave())return;
    let navigation:Promise<void>|undefined;
    await unsavedWork.request(()=>{navigation=onNext();});
    await navigation;
  }catch(e){setError((e as Error).message);}finally{advancing.current=false;setBusy(false);}}
  useEffect(()=>{const handler=(e:KeyboardEvent)=>{if(e.altKey&&e.key.toLowerCase()==='n'&&!e.repeat){e.preventDefault();void advance();}};window.addEventListener('keydown',handler);return()=>window.removeEventListener('keydown',handler);});
  return <section aria-label={ui('Note review queue')} className="sticky top-0 z-10 bg-background border p-3 space-y-2"><p>{ui('Review one note at a time. Saved notes retain progress. Sources remain in Review with sources below. Alt+N opens the next note without signing.')}</p>
    <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={busy} onClick={()=>void advance()}>{ui('Skip to next note')}</Button>
      {!signed&&<><Button disabled={busy} onClick={()=>void advance(true)}>{ui('Save and open next')}</Button><Button variant="outline" disabled={busy} onClick={onSignNext}>{ui('Sign this note and open next…')}</Button></>}
      <Button variant="ghost" onClick={onExit}>{ui('Exit review queue')}</Button></div>{error&&<p role="alert" lang="en">{error}</p>}
  </section>;
}
