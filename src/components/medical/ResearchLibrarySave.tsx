import {useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useUnsavedWork} from '@/hooks/useUnsavedWork';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
import type {StudyComparison} from '../../../server/src/clinical/connected/research-comparison-model';
import {canadianReferenceRevision,type CanadianReference} from '../../../server/src/clinical/connected/research-canadian-reference';
const input='block w-full rounded border bg-background p-2';
interface Props {canadian?:boolean;scope:string;body:string;sourceUrl:string;ready:boolean;onSaved:()=>void;studyComparison?:StudyComparison[];canadianReference?:CanadianReference}
const blank=()=>({name:'',owner:'',province:'',publishedOn:'',reviewBy:''});
export function ResearchLibrarySave({scope,body,sourceUrl,ready,onSaved,studyComparison,canadianReference,canadian}:Props){
  const ui=useUiTranslation(),client=useWorkflowClient(`research-library-save:${scope}`);
  const [metadata,setMetadata]=useState(blank),[confirmed,setConfirmed]=useState(''),[saved,setSaved]=useState('');
  const dirty=useRef(false),retry=useRef({signature:'',id:''}),current=useRef(''),latestOnSaved=useRef(onSaved);latestOnSaved.current=onSaved;
  const signature=JSON.stringify({metadata,body,sourceUrl,studyComparison,canadianReference});current.current=signature;
  const valid=ready&&body.length>0&&body.length<=12000&&Object.values(metadata).every(v=>v.trim());
  const reset=()=>{dirty.current=false;setMetadata(blank());setConfirmed('');setSaved('');};
  async function save(){
    if(!valid||confirmed!==signature||saved===signature||client.busy)return false;
    const submitted=signature;
    if(retry.current.signature!==submitted)retry.current={signature:submitted,id:crypto.randomUUID()};
    const id=retry.current.id;
    const result=await client.run('workbench-library/save',{id,familyId:id,previousVersion:0,kind:'evidence',name:metadata.name.trim(),practiceId:null,approved:false,confirmed:true,
      content:{body,sourceUrl,revision:canadianReference?canadianReferenceRevision:'PubMed abstract appraisal',province:metadata.province.trim(),owner:metadata.owner.trim(),publishedOn:metadata.publishedOn,reviewBy:metadata.reviewBy,approvalReference:'',permissionConfirmed:true,noPatientData:true,steps:[],requiredSources:[],...(studyComparison?.length?{studyComparison}:{}),...(canadianReference?{canadianReference}:{})}});
    if(!result)return false;
    setSaved(submitted);
    if(current.current===submitted){dirty.current=false;latestOnSaved.current();return true;}
    return false; // An older snapshot may have saved, but newer edits are still unsaved.
  }
  useUnsavedWork(`research-library-save:${scope}`,{dirty:()=>dirty.current,save,discard:async()=>reset(),abandon:()=>{reset();client.invalidate();}});
  return <details className="rounded border p-3 space-y-3"><summary>{ui('Save private evidence snapshot')}</summary>
    <p>{ui(canadianReference?'Save clinician-entered citation metadata and your own review notes privately. No source text is imported, no patient chart is changed, and nothing is shared with a practice.':'Save selected references, reviewed findings and your appraisal in the existing evidence library. Full abstracts and unreviewed AI findings are not saved. Nothing is added to a patient chart or shared with a practice.')}</p>
    <p>{ui(canadianReference?'The application has not retrieved or verified this source. Saving does not confirm its existence, currency or clinical applicability.':'This saves the displayed retrieval snapshot without rechecking PubMed. Clinic approval, source currency and any later sharing require separate review.')}</p>
    <details><summary>{ui('Preview exact saved appraisal')}</summary><pre className="whitespace-pre-wrap break-words" translate="no">{body}</pre></details>
    {body.length>12000&&<p role="alert">{ui('This appraisal exceeds the library limit of 12,000 characters. Reduce selected material; nothing will be truncated.')}</p>}
    <fieldset className="space-y-3" disabled={client.busy}>
      {([['name','Appraisal name'],['owner','Content owner'],['province',canadianReference || canadian ? 'Province' : 'Geographic scope'],['publishedOn','Appraisal date'],['reviewBy','Review by']] as const).map(([key,label])=><label className="block" key={key}>{ui(label)}<input className={input} type={key==='publishedOn'||key==='reviewBy'?'date':'text'} maxLength={key==='province'?100:180} value={metadata[key]} onChange={e=>{dirty.current=true;setMetadata({...metadata,[key]:e.target.value});setConfirmed('');}}/></label>)}
      <label className="block"><input type="checkbox" checked={confirmed===signature} disabled={!valid} onChange={e=>{setConfirmed(e.target.checked?signature:'');dirty.current=true;}}/> {ui(canadianReference?'I reviewed this exact citation snapshot, have permission to retain its metadata and my notes, and confirmed it contains no patient-identifying information.':'I reviewed this exact snapshot, have permission to save its excerpts, and confirmed it contains no patient-identifying information.')}</label>
      <Button disabled={!valid||confirmed!==signature||saved===signature} onClick={()=>void save()}>{ui('Save unapproved private snapshot')}</Button>
    </fieldset>
    {saved&&<p role="status">{ui(saved===signature?'Saved privately under External evidence. Search the evidence library to reopen it; clinical use is not approved.':'An earlier snapshot was saved. Current edits remain unsaved.')}</p>}
    {client.error&&<p role="alert" lang="en">{client.error}</p>}
  </details>;
}
