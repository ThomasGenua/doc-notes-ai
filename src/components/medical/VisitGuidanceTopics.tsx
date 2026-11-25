import {useEffect,useState} from 'react';
import {apiPost} from '@/lib/api/client';
import type {ClinicEditorialBoard} from '@/lib/api/database.types';
import {editorialPacket} from '@/lib/guidanceEditorial';
import {demandTopics} from '@/lib/guidanceDiscovery';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {Button} from '@/components/ui/button';

const base='/clinical/connected/guidance-demand/';
// Search terms are used only in this tab, to navigate the clinic's actual top
// packets. Never turn a keyword match into an answer to the user's wording.
const stopWords=new Set('which what when where whom should could would about does from with into this that have please describe information adult adults primary care ontario canadian canada'.split(' '));
const terms=(s:string)=>s.toLowerCase().match(/[a-z0-9]+/g)?.filter(w=>w.length>=3&&!stopWords.has(w))??[];
export function VisitGuidanceTopics({choose,question}:{choose:(question:string)=>void;question:string}){
  const ui=useUiTranslation(),[clinics,setClinics]=useState<{id:string;name:string}[]|null>(null),[clinic,setClinic]=useState('');
  const [board,setBoard]=useState<ClinicEditorialBoard|null>(null),[error,setError]=useState(false),[retry,setRetry]=useState(0);
  useEffect(()=>{let live=true;setError(false);setClinics(null);
    void apiPost<{id:string;name:string}[]>(base+'practices',{}).then(r=>{
      if(!live)return;setError(!!r.error||!r.data);setClinics(r.data??[]);if(r.data?.length===1)setClinic(r.data[0].id);
    });return()=>{live=false;};},[retry]);
  useEffect(()=>{let live=true;setBoard(null);
    if(clinic&&clinics?.some(c=>c.id===clinic))void apiPost<ClinicEditorialBoard>(base+'editorial',{practiceId:clinic}).then(r=>{
      if(live){setError(!!r.error||!r.data);setBoard(r.data);}
    });return()=>{live=false;};},[clinic,clinics]);
  const topics=board?.items.filter(r=>r.prioritized).slice(0,3)??[];
  const words=new Set(terms(question));
  const choices=topics.flatMap(row=>editorialPacket(row.topic)?.questions??[]);
  const related=choices.includes(question)||!words.size?[]:choices.map(q=>({q,score:new Set(terms(q).filter(w=>words.has(w))).size}))
    .filter(r=>r.score>0).sort((a,b)=>b.score-a.score).slice(0,3);
  return <div className="space-y-2"><h4>{ui('Top questions in my clinic')}</h4>
    {error&&<><p role="alert">{ui('Topic requests unavailable.')}</p><Button type="button" onClick={()=>{choose('');setClinic('');setBoard(null);setRetry(v=>v+1);}}>{ui('Retry')}</Button></>}
    {clinics===null&&!error&&<p role="status">{ui('Loading…')}</p>}
    {!!clinics?.length&&<label>{ui('Clinic')} <select value={clinic} onChange={e=>{choose('');setBoard(null);setError(false);setClinic(e.target.value);}}>
      <option value="">{ui('Choose a clinic')}</option>{clinics.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
    {clinic&&!board&&!error&&<p role="status">{ui('Loading…')}</p>}
    {(clinics?.length===0||board&&!topics.length)&&<p>{ui('No ranked clinic topics. You can still ask a general question.')}</p>}
    {!!related.length&&<div className="space-y-1"><p>{ui('Related clinic questions — choose an exact question to look it up.')}</p>
      {related.map(({q})=><Button type="button" key={q} variant="outline" onClick={()=>choose(q)}><span lang="en" translate="no">{q}</span></Button>)}</div>}
    {topics.map(row=>{const packet=editorialPacket(row.topic);if(!packet)return null;
      return <details key={clinic+row.topic}><summary>{ui(demandTopics[row.topic as keyof typeof demandTopics])}</summary>
        <p>{ui('Editorial scope, not clinical guidance')}</p>
        <p>{ui('Population')}: <span lang="en" translate="no">{packet.population}</span></p>
        <p>{ui('Exclusions')}: <span lang="en" translate="no">{packet.excludes}</span></p>
        {packet.questions.map(q=><Button key={q} variant="outline" type="button" onClick={()=>choose(q)}><span lang="en">{q}</span></Button>)}
        {packet.sources.map(s=><p key={s}><a href={s} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="underline break-all">{s}</a></p>)}
      </details>;})}
  </div>;
}
