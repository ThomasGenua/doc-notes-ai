import {useContext,useEffect,useMemo,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
import {useUiLanguage,useUiTranslation} from '@/hooks/useUiTranslation';
import {useVoiceDictation} from '@/hooks/useVoiceDictation';
import {useUnsavedWork} from '@/hooks/useUnsavedWork';
import {OpenChartNoteContext} from '@/lib/openChartNoteContext';
import {CLINIC_TIME_ZONE,clinicAppointmentTime,formatUiClinicDayTime} from '@/lib/clinicTime';
import {ClinicDial} from './ClinicDial';
interface Prepared {patient:{id:string;first_name:string;last_name:string;date_of_birth:string|null};title:string;patientIdentityHash:string;sourceHash:string;
  reviewed:boolean;resultCurrent:boolean;work:{version:number;follow_up_on:string|null}|null;
  history:{id:string;details:{action:string;noteId?:string|null;outcome:string;occurredAt:string}}[]}
function CallbackDictation({patientId,append,onBusy}:{patientId:string;append:(s:string)=>void;onBusy:(b:boolean)=>void}){
  const ui=useUiTranslation(),language=useUiLanguage().split('-')[0],[consent,setConsent]=useState(false),[starting,setStarting]=useState(false);
  const v=useVoiceDictation({patientId,language,aiConsent:consent,authoritative:'server',browserPreview:false,retainAudio:false});
  const busy=starting||v.isTranscribing||v.recordingState!=='ready';
  useEffect(()=>{onBusy(busy);return()=>onBusy(false);},[busy,onBusy]);
  return <div className="space-y-1"><label><input type="checkbox" checked={consent} disabled={busy} onChange={e=>setConsent(e.target.checked)}/> {ui('The call has ended. Use my microphone and the configured transcription service for my recap only.')}</label>
    <Button type="button" variant="outline" disabled={!consent||busy||!!v.transcript} onClick={async()=>{setStarting(true);try{await v.startListening();}finally{setStarting(false);}}}>{ui('Dictate my recap')}</Button>
    {busy&&<Button type="button" onClick={()=>v.stopListening()}>{ui('Stop dictation')}</Button>}
    {v.error&&<p role="alert">{v.error}</p>}{v.transcript&&<><p translate="no">{v.transcript}</p><Button type="button" disabled={busy} onClick={()=>{append(v.transcript);v.clearTranscript();}}>{ui('Use these words in recap')}</Button></>}
  </div>;
}
type CallbackProps={id:string;patientId:string};
export function ResultCallback(props:CallbackProps){return <Callback key={props.patientId+':'+props.id} {...props}/>;}
function Callback({id,patientId}:CallbackProps){
  const ui=useUiTranslation(),language=useUiLanguage(),client=useWorkflowClient('result-callback:'+id),openNote=useContext(OpenChartNoteContext);
  const [data,setData]=useState<Prepared|null>(null),[when,setWhen]=useState(''),[choice,setChoice]=useState(''),[recap,setRecap]=useState('');
  const [due,setDue]=useState(''),[task,setTask]=useState(''),[confirmed,confirm]=useState(false),[voiceBusy,setVoiceBusy]=useState(false),[notice,setNotice]=useState('');
  const guard=useRef(false),dirty=useRef(false),retry=useRef({key:'',id:''});
  const callAt=useMemo(()=>{if(!when)return null;const [day,time]=when.split('T');try{return clinicAppointmentTime(new Date(day+'T12:00:00'),time);}catch{return null;}},[when]);
  useUnsavedWork('result-callback:'+id,{dirty:()=>dirty.current||guard.current||voiceBusy,save:async()=>false,discard:async()=>{dirty.current=false;},abandon:()=>{dirty.current=false;client.invalidate();}});
  function changed(){dirty.current=true;confirm(false);setNotice('');}
  async function load(){
    if(dirty.current&&!window.confirm(ui('Reload and discard these unsaved changes?')))return;
    setData(null);confirm(false);setChoice('');setRecap('');setTask('');setWhen('');setDue('');dirty.current=false;
    const r=await client.run<Prepared>('result-communication/callback-prepare',{id,patientId});
    if(r&&r.patient.id===patientId){setData(r);setDue(r.work?.follow_up_on??'');}
  }
  async function save(){
    if(!data||!confirmed||guard.current||voiceBusy||!when||!choice)return;
    if(!callAt||callAt.getTime()>Date.now())return;
    guard.current=true;
    try{
      const body={id,patientId,version:data.work?.version??0,sourceHash:data.sourceHash,patientIdentityHash:data.patientIdentityHash,confirmed:true,
        occurredAt:callAt.toISOString(),disposition:choice,outcome:choice==='attempted'?'No answer; patient not reached.':recap.trim(),followUpOn:due||null,...(task.trim()?{taskTitle:task.trim()}:{})};
      const key=JSON.stringify(body);if(retry.current.key!==key)retry.current={key,id:crypto.randomUUID()};
      const r=await client.run<{noteId:string|null;taskId:string|null}>('result-communication/callback',{...body,mutationId:retry.current.id});
      if(r){dirty.current=false;await load();setNotice(ui(r.noteId?'Telephone note saved as an unsigned draft.':'Attempt logged. No telephone note was created.')+(r.taskId?' '+ui('Follow-up task assigned to you.') : ''));}
    }finally{guard.current=false;}
  }
  return <section className="space-y-2 rounded border p-3"><Button type="button" variant="outline" disabled={client.busy||voiceBusy} onClick={()=>void load()}>{ui('Call about this result')}</Button>
    {client.error&&<p role="alert">{client.error}</p>}{data&&<><p translate="no">{data.patient.first_name} {data.patient.last_name} · {data.patient.date_of_birth??'—'}</p><strong translate="no">{data.title}</strong>
      {!data.reviewed||!data.resultCurrent?<p>{ui('Review the current result before calling about it.')}</p>:<>
        <ClinicDial key={data.sourceHash} result scope={{id,patientId,sourceHash:data.sourceHash}} requested={()=>setNotice(ui('Call requested only. Record what actually happened.'))}/>
        <p className="text-sm">{ui('If using the usual clinic phone, verify the patient’s preferred number and permission to call first.')}</p>
        <fieldset disabled={client.busy} className="grid gap-2"><label>{ui('Actual call outcome')}<select disabled={voiceBusy} value={choice} onChange={e=>{setChoice(e.target.value);changed();}}><option value="">{ui('Choose an outcome')}</option><option value="attempted">{ui('No answer')}</option><option value="reached">{ui('Spoke to patient')}</option></select></label>
          <div><label>{ui('Contact time')}<input type="datetime-local" value={when} onChange={e=>{setWhen(e.target.value);changed();}}/></label> · {CLINIC_TIME_ZONE}</div>
          {when&&(!callAt||callAt.getTime()>Date.now())&&<p role="alert">{ui('Enter an unambiguous clinic time that is not in the future.')}</p>}
          {choice==='reached'&&<><label>{ui('Telephone note recap')}<textarea className="border block w-full" maxLength={2000} value={recap} onChange={e=>{setRecap(e.target.value);changed();}}/></label>
            <CallbackDictation patientId={patientId} onBusy={setVoiceBusy} append={s=>{setRecap(v=>[v,s].filter(Boolean).join(' '));changed();}}/></>}
          <label>{ui('Follow-up task for me (optional)')}<input maxLength={180} value={task} onChange={e=>{setTask(e.target.value);changed();}}/></label>
          <label>{ui('Follow-up due')}<input type="date" value={due} onChange={e=>{setDue(e.target.value);changed();}}/></label>
          <label><input type="checkbox" checked={confirmed} onChange={e=>confirm(e.target.checked)}/> {ui('I verified the patient, the actual call outcome and this wording.')}</label>
          <Button type="button" disabled={!confirmed||voiceBusy||!choice||!callAt||callAt.getTime()>Date.now()||choice==='reached'&&(recap.trim().length<5||recap.length>2000)||!!task.trim()&&!due} onClick={()=>void save()}>{ui(choice==='reached'?'Save unsigned telephone note':'Log attempt only')}</Button></fieldset>
      </>}{data.history.filter(h=>h.details.action==='callback').map(h=><div key={h.id}><small>{formatUiClinicDayTime(new Date(h.details.occurredAt),language)}</small> · <span translate="no">{h.details.outcome}</span> {h.details.noteId&&openNote&&<Button type="button" variant="link" onClick={()=>void openNote(h.details.noteId!,true)}>{ui('Open telephone note')}</Button>}</div>)}</>}
    {notice&&<p role="status">{notice}</p>}</section>;
}
