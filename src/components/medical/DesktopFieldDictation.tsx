import {useEffect,useRef,useState} from 'react';
import {desktopBridge} from '@/lib/desktop';
import {useVoiceDictation} from '@/hooks/useVoiceDictation';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {Button} from '@/components/ui/button';
type Props={patientId:string;deviceId:string|null;language:string;onBusy:(b:boolean)=>void};
export function DesktopFieldDictation(props:Props){
  const [platform,set]=useState(''),[open,show]=useState(false),ui=useUiTranslation();
  useEffect(()=>{let live=true;void desktopBridge()?.capabilities().then(s=>{if(live&&s.fieldDictation)set(s.platform);}).catch(()=>{});return()=>{live=false;};},[]);
  if(!platform)return null;
  return <details onToggle={e=>show(e.currentTarget.open)}><summary>{ui('Dictate to an empty desktop field (development)')}</summary>
    {open&&<FieldCapture {...props} platform={platform}/>}</details>;
}
function FieldCapture({patientId,deviceId,language,onBusy,platform}:Props&{platform:string}){
  const ui=useUiTranslation(),bridge=desktopBridge(),[text,setText]=useState(''),[checked,check]=useState(false),[pending,setPending]=useState(false),[message,setMessage]=useState('');
  const id=useRef(''),held=useRef(false),opening=useRef(false),[starting,setStarting]=useState(false),limit=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const voice=useVoiceDictation({patientId,deviceId,language,aiConsent:true,browserPreview:false,authoritative:'server',retainAudio:false});
  const {transcript,clearTranscript}=voice;
  const stop=useRef(voice.stopListening);stop.current=voice.stopListening;
  function release(){held.current=false;clearTimeout(limit.current);stop.current();}
  function start(){if(held.current||opening.current||pending||voice.isTranscribing||voice.recordingState!=='ready')return;
    opening.current=true;held.current=true;setStarting(true);check(false);setMessage('');clearTranscript();
    limit.current=setTimeout(release,15000);void voice.startListening().finally(()=>{opening.current=false;setStarting(false);if(!held.current)stop.current();});
  }
  const recording=starting||voice.recordingState!=='ready'||voice.isTranscribing;
  useEffect(()=>{onBusy(recording||pending);return()=>onBusy(false);},[recording,pending,onBusy]);
  useEffect(()=>{if(voice.recordingState==='recording'&&!held.current)stop.current();},[voice.recordingState]);
  useEffect(()=>{if(transcript){setText(previous=>[previous,transcript].filter(Boolean).join(' '));check(false);clearTranscript();}},[transcript,clearTranscript]);
  useEffect(()=>{const off=bridge?.onFieldResult?.(r=>{if(r.id!==id.current)return;id.current='';setPending(false);check(false);
    if(r.reason==='inserted'){setText('');setMessage('inserted');}
    else if(r.reason==='target-refused')setMessage('target-refused');
    else setMessage(r.reason==='unconfirmed'?'unconfirmed':'stopped');});
    window.addEventListener('blur',release);
    return()=>{off?.();window.removeEventListener('blur',release);clearTimeout(limit.current);held.current=false;if(id.current)void bridge?.cancelField?.(id.current).catch(()=>{});};
  },[bridge]);
  async function arm(){if(!checked||recording||id.current||!bridge?.armField)return;
    const key=crypto.randomUUID();id.current=key;setPending(true);setMessage('');
    try{await bridge.armField({id:key,patientId,text,reviewed:true});}catch{if(id.current===key){id.current='';setPending(false);setMessage('unavailable');}}
  }
  const dest=platform==='win32'?'Notepad':'TextEdit',mod=platform==='win32'?'Ctrl':'Cmd';
  return <section className="space-y-2"><p>{ui('Synthetic pilot only. Dictate in GPTDoc, review the words, then select a blank field in {editor}. No EMR filing.',{editor:dest})}</p>
    <Button type="button" variant="outline" disabled={pending||voice.isTranscribing}
      onPointerDown={e=>{if(e.button===0){e.currentTarget.setPointerCapture?.(e.pointerId);start();}}} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}
      onKeyDown={e=>{if(e.key===' '){e.preventDefault();if(!e.repeat)start();}}} onKeyUp={e=>{if(e.key===' '){e.preventDefault();release();}}} onBlur={release}>{ui('Hold to dictate a short field')}</Button>
    {recording&&<p role="status">{ui(voice.isTranscribing?'Transcribing…':'Release to finish dictation.')}</p>}{voice.error&&<p role="alert">{voice.error}</p>}
    <label>{ui('Review field text')} <textarea value={text} disabled={pending||recording} onChange={e=>{setText(e.target.value);check(false);}}/></label>
    <label><input type="checkbox" checked={checked} disabled={pending||recording||!text.trim()} onChange={e=>check(e.target.checked)}/> {ui('I reviewed these words and will verify the destination.')}</label>
    <Button type="button" disabled={pending||!checked||recording||!text.trim()||text.length>600} onClick={()=>void arm()}>{ui('Select destination field')}</Button>
    {text.length>600&&<p>{ui('Shorten the field to 600 characters or fewer.')}</p>}
    {pending&&<p role="status">{ui('Focus the empty field. {mod}+Shift+F8 selects it; F9 with the same modifiers confirms the visible preview. F10 cancels.',{mod})} <Button type="button" onClick={()=>void bridge?.cancelField?.(id.current)}>{ui('Cancel')}</Button></p>}
    {message&&<p role="status">{message==='inserted'?ui('Text inserted in the selected editor. No chart was filed.'):
      message==='unconfirmed'?ui('Insertion not confirmed. Check the field before retrying.'):
      message==='target-refused'?ui('This window is not a permitted dictation target. Nothing was typed; the reviewed text stays here for manual copy.'):
      message==='stopped'?ui('Transfer stopped. Verify the empty field and try again.'):ui('Transfer unavailable. No confirmed insertion.')}</p>}</section>;
}
