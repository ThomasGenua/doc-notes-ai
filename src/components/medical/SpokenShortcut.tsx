import {useCallback,useEffect,useRef,useState} from 'react';
import {useVoiceDictation} from '@/hooks/useVoiceDictation';
import {useUiLanguage,useUiTranslation} from '@/hooks/useUiTranslation';
import {Button} from '@/components/ui/button';

/** A short, separately consented microphone capture. Command text never enters the encounter transcript. */
export function SpokenShortcut({patientId,deviceId,onCommand,onBusy,onStart}:{patientId:string|null;deviceId?:string|null;onCommand:(s:string)=>void;onBusy:(v:boolean)=>void;onStart:()=>void}){
  const ui=useUiTranslation(),language=useUiLanguage().split('-')[0],[consent,setConsent]=useState(false),[typed,setTyped]=useState('');
  // The operator's command uses the UI language and selected local mic, not
  // the patient's encounter language or the audio of a telehealth call.
  const voice=useVoiceDictation({patientId,deviceId,language,aiConsent:consent,browserPreview:false,authoritative:'server',retainAudio:false});
  const {transcript,clearTranscript}=voice;
  const [opening,setOpening]=useState(false);
  const busy=opening||voice.recordingState!=='ready'||voice.isTranscribing;
  const held=useRef(false),starting=useRef(false),timer=useRef<ReturnType<typeof setTimeout>|null>(null),stop=useRef(voice.stopListening);
  stop.current=voice.stopListening;
  const release=useCallback(()=>{held.current=false;if(timer.current)clearTimeout(timer.current);stop.current();},[]);
  const begin=()=>{if(!consent||busy||starting.current||held.current)return;
    onStart();held.current=true;starting.current=true;setOpening(true);
    timer.current=setTimeout(release,12000);
    void voice.startListening().finally(()=>{starting.current=false;setOpening(false);if(!held.current)stop.current();});
  };
  useEffect(()=>{onBusy(busy);return()=>onBusy(false);},[busy,onBusy]);
  useEffect(()=>{if(voice.recordingState==='recording'&&!held.current)release();},[voice.recordingState,release]);
  useEffect(()=>{window.addEventListener('blur',release);const hide=()=>{if(document.hidden)release();};document.addEventListener('visibilitychange',hide);
    return()=>{window.removeEventListener('blur',release);document.removeEventListener('visibilitychange',hide);held.current=false;if(timer.current)clearTimeout(timer.current);};},[release]);
  useEffect(()=>{if(transcript){onCommand(transcript);clearTranscript();}},[transcript,clearTranscript,onCommand]);
  return <div className="space-y-2">
    <label className="block"><input type="checkbox" checked={consent} disabled={busy} onChange={e=>setConsent(e.target.checked)}/> {ui('Consent covers sending this command to the configured transcription service.')}</label>
    <Button type="button" variant="outline" disabled={!consent||voice.isTranscribing}
      onPointerDown={e=>{if(e.button!==0)return;e.currentTarget.setPointerCapture?.(e.pointerId);begin();}}
      onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release} onBlur={release}
      onKeyDown={e=>{if(e.key===' '){e.preventDefault();if(!e.repeat)begin();}}}
      onKeyUp={e=>{if(e.key===' '){e.preventDefault();release();}}}>{ui('Hold to speak a shortcut (or hold Space here)')}</Button>
    {busy&&<p role="status">{ui(voice.isTranscribing||voice.recordingState==='finishing'?'Transcribing…':'Release to finish the command.')}</p>}{voice.error&&<p role="alert">{voice.error}</p>}
    <label className="block">{ui('Or type the same insertion command')} <input value={typed} maxLength={90} disabled={busy} onChange={e=>setTyped(e.target.value)}/></label>
    <Button type="button" size="sm" variant="outline" disabled={busy||!typed.trim()} onClick={()=>{onStart();onCommand(typed);}}>{ui('Preview shortcut')}</Button>
  </div>;
}
