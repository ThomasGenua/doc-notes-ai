import {useCallback,useEffect,useRef,useState} from 'react';
import {useAuth} from '@/hooks/useAuth';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {Button} from '@/components/ui/button';
import {PhoneCompanion as Connection,type CompanionState,type Pairing} from '@/lib/phoneCompanion';
import {CompanionOfflineQueue,type QueueUsage} from '@/lib/companion/offlineQueue';
import {sendQueuedAudioToReview} from '@/lib/companion/handoff';
import {companionBuildAllowed,companionBuildRefusal} from '@/lib/companion/gate';

export default function PhoneCompanion(){
  const {user,loading}=useAuth(),ui=useUiTranslation();
  if(loading)return <p role="status">{ui('Loading…')}</p>;
  return <Phone key={user?.id??'signed-out'} signedIn={Boolean(user)} userId={user?.id??null}/>;
}
function Phone({signedIn,userId}:{signedIn:boolean;userId:string|null}){
  const ui=useUiTranslation(),[invite,setInvite]=useState(()=>location.hash.slice(1)),[pair,setPair]=useState<Pairing|null>(null),[state,setState]=useState<CompanionState>('ended'),[consented,setConsented]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false),[usage,setUsage]=useState<QueueUsage|null>(null),[handoffBusy,setHandoffBusy]=useState(false),[handoffNote,setHandoffNote]=useState('');
  const link=useRef<Connection|null>(null),epoch=useRef(0),[queue]=useState(()=>new CompanionOfflineQueue());
  const buildAllowed=companionBuildAllowed(import.meta.env.PROD,import.meta.env.VITE_PHONE_COMPANION);
  const stop=useCallback(()=>{epoch.current++;link.current?.close();},[]);
  useEffect(()=>{history.replaceState(null,'',location.pathname);return stop;},[stop]);
  // A companion-specific manifest makes the home-screen shortcut open the
  // capture route rather than the clinic dashboard. The existing app-shell
  // service worker is the only worker; its allowlist never caches this page's
  // API calls or audio.
  useEffect(()=>{const link=document.querySelector<HTMLLinkElement>('link[rel="manifest"]'),previous=link?.getAttribute('href')??null;link?.setAttribute('href','/companion.webmanifest');return()=>{if(link&&previous)link.setAttribute('href',previous);};},[]);
  async function join(){
    if(busy||!signedIn||!buildAllowed)return;setBusy(true);setError('');setHandoffNote('');const mine=++epoch.current;
    link.current?.close();const current=new Connection('phone',s=>{if(mine===epoch.current)setState(s);},()=>undefined,e=>{if(mine===epoch.current)setError(e);});link.current=current;
    try{
      const joined=await current.join(invite);
      if(mine!==epoch.current){current.close();return;}
      setPair(joined);setInvite('');
      // The queue key is derived from the pairing participant secret and is
      // never written to storage. The handoff reuses the existing recording
      // reserve/complete/reconcile route; it is not a second upload protocol.
      if(joined.participant)try{
        // Whatever an earlier page left was locked with a key that closed with it.
        if(await queue.discardAbandoned())setError(ui('Audio left on this phone by an earlier pairing could no longer be read and was deleted.'));
        await queue.unlock(joined.participant);
      }catch{setError(ui('Encrypted offline buffering is unavailable on this browser. Live audio still works; keep the page open.'));}
      const encounterId=joined.visitId??joined.id;
      current.setOfflineQueue(queue,encounterId,setUsage,async()=>{
        if(!userId||!joined.patientId)throw new Error('Sign in and reopen the paired patient before sending to desktop review.');
        return sendQueuedAudioToReview({queue,pairingSecret:joined.participant,encounterId,physicianId:userId,patientId:joined.patientId});
      });
    }
    catch{if(mine===epoch.current){setError(ui('Pairing failed. Sign in with the same account and create a new pairing.'));current.close();}}
    finally{if(mine===epoch.current)setBusy(false);}
  }
  async function sendToDesktopReview(){
    if(!link.current||handoffBusy)return;setHandoffBusy(true);setError('');setHandoffNote('');
    try{
      const result=await link.current.sendToDesktopReview();
      setHandoffNote(ui('Sent to desktop review: {count} buffered audio segments were committed.',{count:String(result.uploaded)}));
    }catch(e){setError(e instanceof Error?e.message:ui('The handoff was not confirmed. The encrypted queue has been kept.'));}
    finally{setHandoffBusy(false);}
  }
  const buffered=Boolean(usage?.chunkCount);
  return <main className="mx-auto max-w-lg p-5 space-y-4"><h1 className="text-xl font-semibold">{ui('Phone microphone companion')}</h1>
    <p>{ui('Audio goes directly to your paired computer. Buffered audio is encrypted on this phone only while the link is down, and is deleted after a confirmed desktop handoff. Leaving or locking either device ends pairing.')}</p>
    <a className="block underline" href="/mobile-transfer">{ui('Record offline with the native phone app')}</a>
    {!buildAllowed&&<p role="alert">{companionBuildRefusal(import.meta.env.PROD,import.meta.env.VITE_PHONE_COMPANION)}</p>}
    {!signedIn?<><p>{ui('Sign in with the same clinician account, then scan the desktop code again.')}</p><a className="underline" href="/auth">{ui('Sign in')}</a></>:buildAllowed?<>
      {!pair&&<><label>{ui('Pairing invitation')}<input autoComplete="off" className="block w-full rounded border bg-background p-2" value={invite} maxLength={43} onChange={e=>setInvite(e.target.value)}/></label><Button disabled={busy||!/^[A-Za-z0-9_-]{43}$/.test(invite)} onClick={()=>void join()}>{ui('Join desktop pairing')}</Button></>}
      {pair&&<><p>{ui('Patient')}: {pair.identity?.first_name} {pair.identity?.last_name} · {pair.identity?.date_of_birth}</p><p>{ui('Pairing code')}: <strong>{pair.code}</strong></p>
        <p>{ui('Match this patient and code with the desktop. A different patient requires a new pairing.')}</p>
        <label className="block"><input type="checkbox" checked={consented} disabled={state==='sharing'||state==='connected'||state==='reconnecting'||state==='offline-queued'} onChange={e=>setConsented(e.target.checked)}/> {ui('I confirmed the patient, devices and permission to share microphone audio. The scribe requires separate recording consent.')}</label>
        <Button disabled={!consented||state!=='approved'} onClick={()=>void link.current?.share()}>{ui('Start sharing microphone')}</Button>
        <Button variant="outline" onClick={()=>{link.current?.close();setConsented(false);}}>{ui('Stop sharing microphone')}</Button>
        {usage&&usage.chunkCount>0&&<p role="status">{ui('Encrypted offline audio: {minutes} min buffered.',{minutes:String(Math.max(1,Math.ceil(usage.durationMs/60000)))})}{usage.warning?` ${ui('Approaching the 30 minute / 200 MB limit. Send to desktop review or stop; newer audio is not buffered.')}`:''}</p>}
        {state==='ended'&&buffered&&<p role="alert">{ui('Audio from this visit is still on this phone. Send it to desktop review before you close or reload this page.')}</p>}
        <Button variant="secondary" disabled={handoffBusy||(state==='ended'&&!buffered)||state==='waiting'||state==='joined'} onClick={()=>void sendToDesktopReview()}>{ui(handoffBusy?'Sending to desktop review…':'Send to desktop review')}</Button>
        <p role="status">{ui(state==='connected'?'Microphone sharing is live':state==='reconnecting'?'Connection lost. Reconnecting without a second encounter…':state==='offline-queued'?'Offline. Audio is encrypted on this phone and will upload in order when the link returns.':state==='ended'?'Pairing ended. Create a new pairing on the desktop.':state==='approved'?'Desktop approved. You may explicitly share the microphone.':'Waiting for desktop approval')}</p>
      </>}
    </>:null}{handoffNote&&<p role="status">{handoffNote}</p>}{error&&<p role="alert">{error}</p>}
  </main>;
}
