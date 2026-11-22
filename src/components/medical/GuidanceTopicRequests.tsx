import {useEffect,useState} from 'react';
import {Button} from '@/components/ui/button';
import {apiPost} from '@/lib/api/client';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {demandTopics} from '@/lib/guidanceDiscovery';
import type {GuidanceTopicTally} from '@/lib/api/database.types';
import {GuidanceEditorialBoard} from './GuidanceEditorialBoard';

const base='/clinical/connected/guidance-demand/';
function TopicBoard({practiceId}:{practiceId:string}){
  const ui=useUiTranslation(),[rows,setRows]=useState<GuidanceTopicTally[]>([]),[topic,setTopic]=useState('');
  const [loading,setLoading]=useState(true),[failed,setFailed]=useState(false),[refresh,setRefresh]=useState(0);
  useEffect(()=>{let active=true;setLoading(true);setFailed(false);setRows([]);
    void apiPost<GuidanceTopicTally[]>(base+'list',{practiceId}).then(({data,error})=>{if(active){setFailed(!!error||!data);setRows(data??[]);setLoading(false);}});return ()=>{active=false;};
  },[practiceId,refresh]);
  const mine=rows.some(r=>r.topic===topic&&r.mine);
  const topicName=(id:string)=>Object.prototype.hasOwnProperty.call(demandTopics,id)?ui(demandTopics[id as keyof typeof demandTopics]):ui('Unknown');
  async function vote(){if(!Object.prototype.hasOwnProperty.call(demandTopics,topic)||loading)return;setLoading(true);
    const {data,error}=await apiPost<GuidanceTopicTally[]>(base+(mine?'remove':'request'),{practiceId,topic,confirmed:true});
    setFailed(!!error||!data);setRows(data??[]);setLoading(false);
  }
  return <div className="space-y-2">{loading&&<p role="status">{ui('Loading…')}</p>}
    {failed?<><p role="alert">{ui('Topic requests unavailable.')}</p><Button onClick={()=>setRefresh(n=>n+1)}>{ui('Retry')}</Button></>:<>
      <label className="block">{ui('Topic to request')}<select aria-label={ui('Topic to request')} value={topic} onChange={e=>setTopic(e.target.value)} className="block rounded border bg-background p-2">
        <option value="">{ui('Choose a topic')}</option>{Object.keys(demandTopics).map(id=><option key={id} value={id}>{topicName(id)}</option>)}</select></label>
      <Button disabled={!topic||loading} onClick={()=>void vote()}>{ui(mine?'Remove my request':'Request selected topic')}</Button>
      {rows.length>0&&<div><h5>{ui('Requested topics in this clinic')}</h5><ol>{rows.map(r=><li key={r.topic}>{topicName(r.topic)} · {r.total}{r.mine?' · '+ui('Requested by you'):''}</li>)}</ol></div>}
      <GuidanceEditorialBoard key={practiceId} practiceId={practiceId} counts={rows.map(r=>r.topic+':'+r.total).join(',')}/>
    </>}</div>;
}
export function GuidanceTopicRequests({inbox=false}:{inbox?:boolean}={}){
  const ui=useUiTranslation(),[open,setOpen]=useState(false),[clinics,setClinics]=useState<{id:string;name:string}[]|null>(null);
  const [error,setError]=useState(false),[practice,setPractice]=useState(''),[retry,setRetry]=useState(0);
  useEffect(()=>{if(!open)return;let active=true;setError(false);setClinics(null);
    void apiPost<{id:string;name:string}[]>(base+'practices',{}).then(({error,data})=>{if(active){setError(!!error||!data);setClinics(data??[]);if(data?.length===1)setPractice(data[0].id);}});return ()=>{active=false;};
  },[open,retry]);
  if(!open)return <Button type="button" variant="outline" onClick={()=>setOpen(true)}>{ui(inbox?'Requested topics in this clinic':'We need this topic')}</Button>;
  return <section className="space-y-2 rounded border p-2"><p>{ui('Share a topic category with your clinic. Your typed question and chart are never included. One request per clinician per topic.')}</p>
    {error?<><p role="alert">{ui('Topic requests unavailable.')}</p><Button onClick={()=>setRetry(v=>v+1)}>{ui('Retry')}</Button></>:clinics===null?<p role="status">{ui('Loading…')}</p>:!clinics.length?<p>{ui('An active clinic provider membership is needed to request topics.')}</p>:
      <label className="block">{ui('Clinic')}<select aria-label={ui('Clinic')} value={practice} onChange={e=>setPractice(e.target.value)} className="block rounded border bg-background p-2"><option value="">{ui('Choose a clinic')}</option>{clinics.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
    {!error&&practice&&clinics?.some(c=>c.id===practice)&&<TopicBoard key={practice} practiceId={practice}/>}
  </section>;
}
