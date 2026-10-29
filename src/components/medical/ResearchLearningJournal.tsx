import {useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
import {useUnsavedWork} from '@/hooks/useUnsavedWork';
import type {LibraryItem} from '@/lib/clinicalWorkbench';
import {downloadLearning,type LearningEntry} from '@/lib/researchNotebook';
import {NotebookArchive} from './ResearchQuestions';
function LearningEditor({source,onSaved}:{source:LibraryItem;onSaved:()=>void}){
  const ui=useUiTranslation(),client=useWorkflowClient(`research-learning:${source.id}`),[values,setValues]=useState({name:'',question:'',reflection:'',minutes:'',learnedOn:''}),[confirmed,setConfirmed]=useState(''),[saved,setSaved]=useState('');
  const dirty=useRef(false),retry=useRef({signature:'',id:''});
  const latestSaved=useRef(onSaved);latestSaved.current=onSaved;
  const signature=JSON.stringify({values,id:source.id,hash:source.hash}),valid=Object.values(values).every(v=>v.trim())&&Number.isInteger(Number(values.minutes))&&Number(values.minutes)>0&&Number(values.minutes)<=480;
  async function save(){if(client.busy||!valid||confirmed!==signature||saved===signature)return false;
    if(retry.current.signature!==signature)retry.current={signature,id:crypto.randomUUID()};
    const r=await client.run('research-notebook/save-learning',{id:retry.current.id,...values,minutes:Number(values.minutes),libraryId:source.id,libraryHash:source.hash,confirmed:true,noPatientData:true});
    if(!r)return false;dirty.current=false;setSaved(signature);latestSaved.current();return true;
  }
  const reset=()=>{dirty.current=false;setValues({name:'',question:'',reflection:'',minutes:'',learnedOn:''});setConfirmed('');setSaved('');};
  useUnsavedWork(`research-learning:${source.id}`,{dirty:()=>dirty.current,save,discard:async()=>reset(),abandon:()=>{reset();client.invalidate();}});
  return <fieldset disabled={client.busy} className="min-w-0 border rounded p-3 space-y-3"><legend>{ui('New learning entry')}</legend><p translate="no">{source.name} · v{source.version}</p>
    {([['name','Entry name',180],['question','Learning question',1200],['reflection','Reflection',4000],['minutes','Self-reported minutes',3],['learnedOn','Learning date',10]] as const).map(([key,label,maxLength])=><label key={key} className="block">{ui(label)}{key==='question'||key==='reflection'?<textarea className="block w-full border rounded p-2" maxLength={maxLength} value={values[key]} onChange={e=>{setValues({...values,[key]:e.target.value});setConfirmed('');dirty.current=true;}}/>:<input className="block w-full border rounded p-2" type={key==='learnedOn'?'date':key==='minutes'?'number':'text'} min={key==='minutes'?1:undefined} max={key==='minutes'?480:undefined} maxLength={maxLength} value={values[key]} onChange={e=>{setValues({...values,[key]:e.target.value});setConfirmed('');dirty.current=true;}}/>}</label>)}
    <label className="block"><input type="checkbox" checked={confirmed===signature} onChange={e=>{setConfirmed(e.target.checked?signature:'');dirty.current=true;}}/> {ui('I confirmed this reflection and actual time contain no patient information. No credits are claimed.')}</label>
    <Button disabled={!valid||confirmed!==signature||saved===signature} onClick={()=>void save()}>{ui('Save private learning entry')}</Button>{saved===signature&&<p role="status">{ui('Learning entry saved. No accredited credits awarded.')}</p>}
    {client.error&&<p role="alert" lang="en">{client.error}</p>}
  </fieldset>;
}
export function ResearchLearningJournal({source,onChoose}:{source:LibraryItem|null;onChoose:()=>void}){
  const ui=useUiTranslation(),[archived,setArchived]=useState(false),client=useWorkflowClient(`research-journal:${archived}`),[items,setItems]=useState<LearningEntry[]>([]),[cursor,setCursor]=useState<string|null>(null),[loaded,setLoaded]=useState(false);
  async function load(next?:string){const r=await client.run<{items:LearningEntry[];nextCursor:string|null}>('research-notebook/list',{kind:'research-learning',archived,...(next?{cursor:next}:{})});if(r){setItems(r.items);setCursor(r.nextCursor);setLoaded(true);}}
  return <section className="min-w-0 space-y-3" aria-label={ui('Personal learning journal')}><h2>{ui('Personal learning journal')}</h2>
    <p>{ui('Private reflections and self-reported time, not accredited CME or CPD credits. Export contains only displayed entries.')}</p>
    <Button variant="outline" onClick={onChoose}>{ui('Choose an appraisal from the review inbox')}</Button>
    {source&&<LearningEditor key={`${source.id}:${source.hash}`} source={source} onSaved={()=>void load()}/>}
    <label className="block"><input type="checkbox" checked={archived} disabled={client.busy} onChange={e=>{setArchived(e.target.checked);setItems([]);setCursor(null);setLoaded(false);}}/> {ui('Show archived entries')}</label>
    <Button variant="outline" disabled={client.busy} onClick={()=>void load()}>{ui('Load learning entries')}</Button> <Button variant="outline" disabled={!items.length||client.busy} onClick={()=>downloadLearning(items)}>{ui('Export displayed learning entries')}</Button>
    {loaded&&!items.length&&<p>{ui('No entries in this view.')}</p>}
    {items.map(entry=><details className="border rounded p-3 space-y-2" key={entry.id}><summary translate="no">{entry.name} · {entry.content.learnedOn} · {entry.content.minutes} min</summary><p className="whitespace-pre-wrap" translate="no">{entry.content.question}</p><p className="whitespace-pre-wrap" translate="no">{entry.content.reflection}</p><p translate="no">{entry.content.sourceName} · v{entry.content.sourceVersion}</p>{!entry.source_available&&<p role="alert">{ui('Linked evidence is unavailable; this entry is not evidence approval.')}</p>}<a className="underline" href={entry.content.sourceUrl} target="_blank" rel="noopener noreferrer">{ui('Open reference')}</a><NotebookArchive entry={entry} onChanged={()=>void load()}/></details>)}
    {cursor&&<Button variant="outline" disabled={client.busy} onClick={()=>void load(cursor)}>{ui('Next page')}</Button>}{client.error&&<p role="alert" lang="en">{client.error}</p>}
  </section>;
}
