import { useEffect, useSyncExternalStore } from 'react';
import { useBlocker } from 'react-router-dom';
import { unsavedWork } from '@/lib/unsavedWork';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { AlertDialog,AlertDialogContent,AlertDialogHeader,AlertDialogTitle,AlertDialogDescription,AlertDialogFooter } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';

export function UnsavedWorkGuard() {
  const ui=useUiTranslation();
  const snapshot=useSyncExternalStore(unsavedWork.subscribe,unsavedWork.getSnapshot);
  const [open,busy,error]=snapshot.split(':').map(v=>v==='true');
  const blocker=useBlocker(()=>unsavedWork.hasDirty());
  useEffect(()=>{
    if(blocker.state!=='blocked') return;
    void unsavedWork.request(()=>blocker.proceed()).then(allowed=>{if(!allowed)blocker.reset();});
  },[blocker]);
  useEffect(()=>{
    const warn=(event:BeforeUnloadEvent)=>{if(unsavedWork.hasDirty()){event.preventDefault();event.returnValue='';}};
    window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);
  },[]);
  return <AlertDialog open={open} onOpenChange={next=>{if(!next&&!busy)void unsavedWork.decide('stay');}}><AlertDialogContent>
    <AlertDialogHeader><AlertDialogTitle>{ui('Unsaved work')}</AlertDialogTitle>
      <AlertDialogDescription>{ui('Save before leaving. Discard leaves the last confirmed server version unchanged; an in-flight save may already have completed.')}</AlertDialogDescription></AlertDialogHeader>
    {error&&<p role="alert">{ui('Saving could not be confirmed. Stay to retry or resolve the conflict. Your input is still here.')}</p>}
    <AlertDialogFooter><Button variant="outline" disabled={busy} onClick={()=>void unsavedWork.decide('stay')}>{ui('Stay')}</Button>
      <Button variant="outline" disabled={busy} onClick={()=>void unsavedWork.decide('discard')}>{ui('Discard unsaved changes')}</Button>
      <Button disabled={busy} onClick={()=>void unsavedWork.decide('save')}>{ui('Save and leave')}</Button></AlertDialogFooter>
  </AlertDialogContent></AlertDialog>;
}
