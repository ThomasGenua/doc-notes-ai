import {useCallback,useEffect,useRef,useState} from 'react';
import {apiGet} from '@/lib/api/client';
import {PhoneCompanion,type CompanionState,type Pairing} from '@/lib/phoneCompanion';
import type {CaptureSources} from '@/lib/captureSources';

export function usePhoneMicrophone(patientId:string|null,visitId:string|null,owner:string|null){
  const [selected,setSelected]=useState(false),[state,setState]=useState<CompanionState>('ended'),[pair,setPair]=useState<Pairing|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const link=useRef<PhoneCompanion|null>(null),stream=useRef<MediaStream|null>(null),epoch=useRef(0);
  const capture=useRef<MediaStream|null>(null);
  const endCapture=useCallback(()=>{const active=capture.current;capture.current=null;active?.getTracks().forEach(t=>{t.stop();t.dispatchEvent(new Event('ended'));});},[]);
  const stop=useCallback(()=>{epoch.current++;endCapture();link.current?.close();link.current=null;stream.current=null;setPair(null);setBusy(false);setState('ended');},[endCapture]);
  useEffect(()=>{stop();setSelected(false);setError('');return stop;},[patientId,visitId,owner,stop]);
  const acquire=useCallback(async():Promise<CaptureSources>=>{
    if(!stream.current||stream.current.getAudioTracks().length!==1||stream.current.getAudioTracks()[0]!.readyState!=='live')throw Error('Pair and confirm the phone microphone first. There is no automatic fallback to the computer microphone.');
    const microphone=stream.current.clone();capture.current=microphone;return {microphone,call:null,stop:()=>{capture.current=null;microphone.getTracks().forEach(t=>t.stop());stop();}};
  },[stop]);
  async function start(){
    if(!patientId||!visitId||!owner||busy)return;
    stop();setSelected(true);setBusy(true);setError('');const mine=epoch.current;
    try{
      const availability=await apiGet<{enabled:boolean;reason?:string|null}>('/companion/availability');
      if(mine!==epoch.current)return;
      if(!availability.data?.enabled)throw Error(availability.data?.reason??'Phone pairing is disabled. It requires an explicitly enabled server and device qualification.');
      const current=new PhoneCompanion('desktop',s=>{if(mine===epoch.current)setState(s);},s=>{if(mine===epoch.current){stream.current=s;if(!s)endCapture();}},e=>{if(mine===epoch.current)setError(e);});link.current=current;
      const created=await current.create(patientId,visitId);if(mine===epoch.current)setPair(created);else current.close();
    }catch(e){if(mine===epoch.current)setError(e instanceof Error?e.message:'Pairing failed.');}
    finally{if(mine===epoch.current)setBusy(false);}
  }
  async function approve(){
    const mine=epoch.current;
    try{await link.current?.approve();}
    catch{if(mine===epoch.current){stop();setError('Pairing approval failed. Pair again.');}}
  }
  return {selected,state,pair,error,busy,acquire,stop,start,approve,chooseComputer:()=>{stop();setSelected(false);}};
}
