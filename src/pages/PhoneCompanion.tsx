import {useCallback,useEffect,useRef,useState} from 'react';
import {useAuth} from '@/hooks/useAuth';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {Button} from '@/components/ui/button';
import {PhoneCompanion as Connection,type CompanionState,type Pairing} from '@/lib/phoneCompanion';
export default function PhoneCompanion(){const {user,loading}=useAuth();const ui=useUiTranslation();if(loading)return <p role="status">{ui('Loading…')}</p>;return <Phone key={user?.id??'signed-out'} signedIn={Boolean(user)}/>;}
function Phone({signedIn}:{signedIn:boolean}){
  const ui=useUiTranslation(),[invite,setInvite]=useState(()=>location.hash.slice(1)),[pair,setPair]=useState<Pairing|null>(null),[state,setState]=useState<CompanionState>('ended'),[consented,setConsented]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const link=useRef<Connection|null>(null),epoch=useRef(0);
  const stop=useCallback(()=>{epoch.current++;link.current?.close();},[]);
  useEffect(()=>{history.replaceState(null,'',location.pathname);return stop;},[stop]);
  async function join(){
    if(busy||!signedIn)return;setBusy(true);setError('');const mine=++epoch.current;
    link.current?.close();const current=new Connection('phone',s=>{if(mine===epoch.current)setState(s);},()=>undefined,e=>{if(mine===epoch.current)setError(e);});link.current=current;
    try{const joined=await current.join(invite);if(mine===epoch.current){setPair(joined);setInvite('');}else current.close();}
    catch{if(mine===epoch.current){setError(ui('Pairing failed. Sign in with the same account and create a new pairing.'));current.close();}}
    finally{if(mine===epoch.current)setBusy(false);}
  }
  return <main className="mx-auto max-w-lg p-5 space-y-4"><h1 className="text-xl font-semibold">{ui('Phone microphone companion')}</h1>
    <p>{ui('Development only. Audio goes directly to your paired computer; this phone does not save a recording. Keep this page visible. Leaving or locking either device disconnects it.')}</p>
    {!signedIn?<><p>{ui('Sign in with the same clinician account, then scan the desktop code again.')}</p><a className="underline" href="/auth">{ui('Sign in')}</a></>:<>
      {!pair&&<><label>{ui('Pairing invitation')}<input autoComplete="off" className="block w-full rounded border bg-background p-2" value={invite} maxLength={43} onChange={e=>setInvite(e.target.value)}/></label><Button disabled={busy||!/^[A-Za-z0-9_-]{43}$/.test(invite)} onClick={()=>void join()}>{ui('Join desktop pairing')}</Button></>}
      {pair&&<><p>{ui('Patient')}: {pair.identity?.first_name} {pair.identity?.last_name} · {pair.identity?.date_of_birth}</p><p>{ui('Pairing code')}: <strong>{pair.code}</strong></p>
        <p>{ui('Match this patient and code with the desktop. A different patient requires a new pairing.')}</p>
        <label className="block"><input type="checkbox" checked={consented} disabled={state==='sharing'||state==='connected'} onChange={e=>setConsented(e.target.checked)}/> {ui('I confirmed the patient, devices and permission to share microphone audio. The scribe requires separate recording consent.')}</label>
        <Button disabled={!consented||state!=='approved'} onClick={()=>void link.current?.share()}>{ui('Start sharing microphone')}</Button>
        <Button variant="outline" onClick={()=>{link.current?.close();setConsented(false);}}>{ui('Stop sharing microphone')}</Button>
        <p role="status">{ui(state==='connected'||state==='sharing'?'Microphone sharing is active':state==='ended'?'Pairing ended. Create a new pairing on the desktop.':state==='approved'?'Desktop approved. You may explicitly share the microphone.':'Waiting for desktop approval')}</p>
      </>}
    </>}{error&&<p role="alert">{error}</p>}
  </main>;
}
