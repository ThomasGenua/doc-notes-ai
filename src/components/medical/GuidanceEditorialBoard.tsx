import {useEffect,useState} from 'react';
import {Button} from '@/components/ui/button';
import {apiPost} from '@/lib/api/client';
import type {ClinicEditorialBoard} from '@/lib/api/database.types';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useGuidanceRegister} from '@/hooks/useGuidanceRegister';
import {clinicTodayDate} from '@/lib/followUpDates';
import {clinicToday,clinicDayRange} from '@/lib/clinicTime';
import {editorialPacket,verifiedPacketAnswers} from '@/lib/guidanceEditorial';
import {demandTopics} from '@/lib/guidanceDiscovery';
import {GuidanceAnswer} from './GuidanceAnswer';
import type {Register} from '@/lib/guidanceRegister';
type Answers=Awaited<ReturnType<typeof verifiedPacketAnswers>>;
function Packet({row,canStart,onStart,register,today}:{row:ClinicEditorialBoard['items'][number];canStart:boolean;onStart:(s:string,d:string)=>void;register:Register|null;today:string}){
  const ui=useUiTranslation(),packet=editorialPacket(row.topic);
  const [due,setDue]=useState(''),[state,setState]=useState<{register:Register;day:string;answers:Answers}|null>(null);
  useEffect(()=>{let alive=true;setState(null);
    if(register&&packet)void verifiedPacketAnswers(packet.questions,today,register.releases).then(answers=>{if(alive)setState({register,day:today,answers});}).catch(()=>{});
    return ()=>{alive=false;};
  },[register,packet,today]);
  if(!packet)return null;
  const answers=register&&state?.register===register&&state.day===today&&state.day===clinicTodayDate()&&Date.now()<register.deadline?state.answers:[];
  return <article className="space-y-2 rounded border p-2"><strong>{ui(demandTopics[row.topic as keyof typeof demandTopics])}</strong>
    <p>{ui(answers.length?'Independently reviewed answers available':row.due?'In editorial review':'Requested')} {answers.length>0&&`(${answers.length}/${packet.questions.length})`}</p>
    {row.due&&<p>{ui('Editorial review due')}: <time>{row.due}</time></p>}
    <details><summary>{ui('Question and source packet')}</summary>
      <p>{ui('Population')}: <span lang="en">{packet.population}</span></p><p>{ui('Exclusions')}: <span lang="en">{packet.excludes}</span></p>
      <ul>{packet.questions.map(q=><li key={q} lang="en">{q}</li>)}</ul>
      <ul>{packet.sources.map(url=><li key={url}><a className="underline break-all" href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{url}</a></li>)}</ul>
      {!answers.length&&<p>{ui('Source links and editorial questions only. No verified answer is available here.')}</p>}
      {answers.map(a=><GuidanceAnswer key={a.topic.id} result={a}/>)}
    </details>
    {canStart&&row.prioritized&&!row.due&&<><label>{ui('Editorial review due')}<input type="date" min={today} value={due} onChange={e=>setDue(e.target.value)}/></label>{' '}
      <Button type="button" disabled={!due||due<today} onClick={()=>onStart(row.topic,due)}>{ui('Start editorial review (not approval)')}</Button></>}
  </article>;
}
export function GuidanceEditorialBoard({practiceId,counts}:{practiceId:string;counts:string}){
  const ui=useUiTranslation(),[open,setOpen]=useState(false),[board,setBoard]=useState<ClinicEditorialBoard|null>(null),[failed,setFailed]=useState(false),[rev,setRev]=useState(0),[pending,setPending]=useState(false);
  const register=useGuidanceRegister(open);
  const [today,setToday]=useState(()=>clinicTodayDate());
  useEffect(()=>{if(!open)return;const update=()=>setToday(clinicTodayDate());update();
    const timer=window.setTimeout(update,Math.max(1,clinicDayRange(clinicToday()).end.getTime()-Date.now()+1));
    window.addEventListener('focus',update);document.addEventListener('visibilitychange',update);
    return ()=>{window.clearTimeout(timer);window.removeEventListener('focus',update);document.removeEventListener('visibilitychange',update);};
  },[open,today]);
  useEffect(()=>{if(!open)return;let active=true;setBoard(null);setFailed(false);
    void apiPost<ClinicEditorialBoard>('/clinical/connected/guidance-demand/editorial',{practiceId}).then(({data,error})=>{if(active){setBoard(data);setFailed(!!error||!data);}},()=>{if(active)setFailed(true);});
    return ()=>{active=false;};
  },[counts,practiceId,open,rev]);
  async function start(topic:string,reviewDue:string){setPending(true);try{const {data,error}=await apiPost<ClinicEditorialBoard>('/clinical/connected/guidance-demand/start-review',{practiceId,topic,reviewDue,confirmed:true});setBoard(data);setFailed(!data||!!error);}catch{setBoard(null);setFailed(true);}finally{setPending(false);}}
  if(!open)return <Button variant="outline" type="button" onClick={()=>setOpen(true)}>{ui('View top three topic requests')}</Button>;
  return <fieldset disabled={pending} className="space-y-2"><legend>{ui('Clinic editorial queue')}</legend>
    {failed?<><p role="alert">{ui('Topic requests unavailable.')}</p><Button onClick={()=>setRev(v=>v+1)}>{ui('Retry')}</Button></>:!board?<p role="status">{ui('Loading…')}</p>:!board.items.length?<p>{ui('No clinic votes yet. No topics have been selected.')}</p>:board.items.map(row=><Packet key={row.topic} row={row} today={today} register={register} canStart={board.canStart} onStart={(s,d)=>void start(s,d)}/>)}
  </fieldset>;
}
