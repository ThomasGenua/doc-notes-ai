import {useCallback,useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiLanguage,useUiTranslation} from '@/hooks/useUiTranslation';
import {apiPost} from '@/lib/api/client';
import type {CancellationBoard} from '@/lib/api/database.types';
import {formatUiClinicTime} from '@/lib/clinicTime';
import {clinicTodayDate} from '@/lib/followUpDates';
import {DESK_VISIT_DURATIONS,DESK_VISIT_TYPES} from '@/lib/officeStaff';
type Scope={practiceId:string;clinicianId:string};
function useDeskRequest(){
  const epoch=useRef(0),[busy,setBusy]=useState(false),[error,setError]=useState('');
  useEffect(()=>()=>{epoch.current++;},[]);
  const run=useCallback(async <T,>(action:string,body:unknown):Promise<T|null>=>{
    const n=++epoch.current;setBusy(true);setError('');
    try{const r=await apiPost<T>('/front-desk/short-notice/'+action,body);
      if(n!==epoch.current)return null;if(r.error||!r.data){setError(r.error?.message??'Unable to confirm. Reload before trying again.');return null;}return r.data;
    }catch{if(n===epoch.current)setError('Unable to confirm. Reload before trying again.');return null;}
    finally{if(n===epoch.current)setBusy(false);}
  },[]);return {run,busy,error};
}
type Preference={sms?:{snapshot:string;ending:string};entry:{id:string;until:string;type:string;minutes:number}|null};
export function ShortNoticePreference({practiceId,clinicianId,patientId}:{patientId:string}&Scope){
  const ui=useUiTranslation(),{run,busy,error}=useDeskRequest(),[opened,open]=useState(false),[state,set]=useState<Preference|null>(null);
  const [first,from]=useState(clinicTodayDate()),[last,to]=useState(''),[type,kind]=useState('follow-up'),[minutes,length]=useState(15),[part,when]=useState('any'),[agreed,agree]=useState(false);
  const [texts,allowTexts]=useState(false);
  const key=useRef({sig:'',id:''}),scope={practiceId,clinicianId,patientId};
  async function refresh() {
    open(true);
    set(null);
    agree(false);
    allowTexts(false);
    set(await run<Preference>('preference', scope));
  }
  async function save() {
    const options = {
        ...scope,
        first,
        last,
        type,
        minutes,
        part,
        ...(texts && state?.sms ? { texts: state.sms.snapshot } : {}),
        confirmed: true,
      },
      sig = JSON.stringify(options);
    if (key.current.sig !== sig) key.current = { sig, id: crypto.randomUUID() };
    if (await run('enrol', { ...options, mutationId: key.current.id })) {
      key.current = { sig: '', id: '' };
      await refresh();
    }
  }
  return <fieldset disabled={busy} className="grid gap-2"><Button type="button" variant="outline" onClick={()=>void refresh()}>{ui('Short-notice list')}</Button>
    {opened&&state&&(state.entry?<><p>{ui('Opted in until')} {state.entry.until} · {ui(DESK_VISIT_TYPES.find(t=>t.value===state.entry?.type)?.label??'Visit type')} · {ui('{count} minutes',{count:state.entry.minutes})}</p>
      <Button type="button" onClick={async()=>{if(window.confirm(ui('Withdraw short-notice consent?'))&&await run('withdraw',{...scope,entryId:state.entry!.id,confirmed:true}))await refresh();}}>{ui('Withdraw short-notice consent')}</Button></>:
      <><label>{ui('Visit type')}<select className="block border" value={type} onChange={e=>kind(e.target.value)}>{DESK_VISIT_TYPES.map(t=><option key={t.value} value={t.value}>{ui(t.label)}</option>)}</select></label>
        <label>{ui('Duration')}<select className="block border" value={minutes} onChange={e=>length(Number(e.target.value))}>{DESK_VISIT_DURATIONS.map(m=><option key={m} value={m}>{m}</option>)}</select></label>
        <label>{ui('Available from')}<input type="date" min={clinicTodayDate()} value={first} onChange={e=>from(e.target.value)}/></label>
        <label>{ui('Available through')}<input type="date" min={first} value={last} onChange={e=>to(e.target.value)}/></label>
        <label>{ui('Time preference')}<select value={part} onChange={e=>when(e.target.value)}><option value="any">{ui('Any time')}</option><option value="morning">{ui('Morning')}</option><option value="afternoon">{ui('Afternoon')}</option></select></label>
        {state.sms&&<label><input type="checkbox" checked={texts} onChange={e=>allowTexts(e.target.checked)}/> {ui('Patient also agreed to automated opening texts in English at their verified number.')} · •••• {state.sms.ending}</label>}
        <label><input type="checkbox" checked={agreed} onChange={e=>agree(e.target.checked)}/> {ui('Patient agreed to phone calls for matching openings.')}</label>
        <Button type="button" disabled={!agreed||!first||!last||last<first} onClick={()=>void save()}>{ui('Save short-notice opt-in')}</Button></>)}
    {busy&&<p role="status">{ui('Loading…')}</p>}{error&&<p role="alert">{error}</p>}
  </fieldset>;
}
export function FillCancellation({practiceId,clinicianId,slotId,onBooked}:{slotId:string;onBooked:()=>void}&Scope){
  const ui=useUiTranslation(),language=useUiLanguage(),{run,busy,error}=useDeskRequest(),[open,setOpen]=useState(false);
  const [board,setBoard]=useState<CancellationBoard|null>(null),[refresh,next]=useState(0),[notice,setNotice]=useState(false);
  const reload=()=>next(n=>n+1);
  useEffect(()=>{if(!open)return;let alive=true;setBoard(null);
    void run<CancellationBoard>('board',{practiceId,clinicianId,slotId}).then(r=>{if(alive)setBoard(r);});
    return ()=>{alive=false;};},[open,refresh,run,practiceId,clinicianId,slotId]);
  const holdUntil=board?.mine?.expiresAt;
  useEffect(()=>{if(!open)return;const recheck=()=>{setBoard(null);next(n=>n+1);};window.addEventListener('focus',recheck);
    const timer=holdUntil?window.setTimeout(recheck,Math.max(0,Date.parse(holdUntil)-Date.now())):undefined;
    return ()=>{window.removeEventListener('focus',recheck);window.clearTimeout(timer);};},[open,holdUntil]);
  async function act(action:string,extra:Record<string,unknown>){setBoard(null);
    const result=await run<{bookingId?:string}>(action,{practiceId,clinicianId,slotId,...extra});
    if(result?.bookingId){setNotice(true);onBooked();} if(result)reload();}
  return <fieldset disabled={busy} className="mt-2 grid gap-2">
    <Button type="button" variant="outline" onClick={()=>{setOpen(true);reload();}}>{ui(open?'Refresh openings':'Fill this cancellation')}</Button>
    {busy&&<p role="status">{ui('Loading…')}</p>}{error&&<p role="alert">{error}</p>}
    {notice&&<p role="status">{ui('Replacement visit booked.')}</p>}
    {board?.sequence==='active'?<Button type="button" variant="outline" onClick={()=>void act('pause',{})}>{ui('Pause automatic offers')}</Button>:
      board?.entries?.length&&board.available?<Button type="button" variant="outline" onClick={()=>{if(window.confirm(ui('Send one text at a time to consenting matches? Staff must confirm each booking.')))void act('sequence',{entries:board.entries!,confirmed:true})}}>{ui('Start automatic offers')} · {board.entries.length}</Button>:null}
    {board?.reply&&<p role="status">{ui('Patient texts')} · {board.reply==='interested'?ui('Interested · call to confirm'):board.reply}</p>}
    {board&&(board.mine?<><p>{ui('Call manually. Only promise the visit after booking is confirmed.')}</p>
      <p>{board.mine.name} · <a href={'tel:'+board.mine.phone.replace(/[^+\d]/g,'')}>{board.mine.phone}</a> · {ui('Held until')} {formatUiClinicTime(new Date(board.mine.expiresAt),language)}</p>
      <div className="flex flex-wrap gap-2">{([['booked','Patient accepts — book this slot'],['no-answer','No answer'],['declined','Patient declined'],['released','Release without calling']] as const).map(([value,label])=>
        <Button type="button" key={value} onClick={()=>void act('outcome',{offerId:board.mine!.id,outcome:value})}>{ui(label)}</Button>)}</div></>:
      board.booked?<p>{ui('Replacement visit booked.')}</p>:!board.available?<p>{ui('This opening is unavailable or held by another caller.')}</p>:
      board.candidates.length?<><Button type="button" onClick={()=>void act('next',{})}>{ui('Hold for the longest waiting match')}</Button><ul>{board.candidates.map(c=><li key={c.entryId}>{c.name}{' '}<Button type="button" onClick={()=>void act('claim',{entryId:c.entryId})}>{ui('Hold for my call')}</Button></li>)}</ul></>:<p>{ui('No opted-in patients match this opening.')}</p>)}
  </fieldset>;
}
