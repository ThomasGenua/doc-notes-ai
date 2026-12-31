import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useUnsavedWork } from '@/hooks/useUnsavedWork';
import { unsavedWork } from '@/lib/unsavedWork';
import { workbenchSteps, type LibraryItem } from '@/lib/clinicalWorkbench';
import {StudyComparisonTable} from './StudyComparison';
const input='block w-full rounded border bg-background p-2';
const blank=():LibraryItem['content']=>({body:'',sourceUrl:'',revision:'',province:'',owner:'',publishedOn:'',reviewBy:'',approvalReference:'',permissionConfirmed:true,noPatientData:true,steps:[],requiredSources:[]});
export function WorkbenchLibrary({onLink,initialKind='playbook',scope='workbench-library'}:{onLink?:(item:LibraryItem)=>void;initialKind?:LibraryItem['kind'];scope?:string}) {
  const ui=useUiTranslation(),client=useWorkflowClient(scope);
  const [items,setItems]=useState<LibraryItem[]>([]),[cursor,setCursor]=useState<string|null>(null),[query,setQuery]=useState(''),[kind,setKind]=useState<LibraryItem['kind']>(initialKind);
  const [practices,setPractices]=useState<{practice_id:string;practice_name:string}[]>([]),[practiceId,setPracticeId]=useState('');
  const [name,setName]=useState(''),[content,setContent]=useState(blank),[family,setFamily]=useState<{id:string;version:number}|null>(null),[approved,setApproved]=useState(false),[confirmed,setConfirmed]=useState(false),[editing,setEditing]=useState(false);
  const dirty=useRef(false),retry=useRef({signature:'',id:''});
  async function load(next?:string){setItems([]);setCursor(null);const data=await client.run<{items:LibraryItem[];nextCursor:string|null;practices:typeof practices}>('workbench-library/list',{query,kind,...(next?{cursor:next}:{})});if(data){setItems(data.items);setCursor(data.nextCursor);setPractices(data.practices);}}
  function changed(){dirty.current=true;setConfirmed(false);}
  function update(patch:Partial<LibraryItem['content']>){changed();setContent({...content,...patch,...(patch.body!==undefined?{studyComparison:undefined}:{})});}
  function reset(){dirty.current=false;setEditing(false);setConfirmed(false);setFamily(null);setContent(blank());setName('');setPracticeId('');setApproved(false);}
  async function save(){if(!confirmed)return false;
    const base={familyId:family?.id??'',previousVersion:family?.version??0,kind,name,practiceId:practiceId||null,content,approved,confirmed:true};
    const signature=JSON.stringify(base);if(retry.current.signature!==signature)retry.current={signature,id:crypto.randomUUID()};
    if(!await client.run('workbench-library/save',{...base,id:retry.current.id,familyId:family?.id??retry.current.id}))return false;
    reset();await load();return true;
  }
  useUnsavedWork(scope,{dirty:()=>dirty.current,save,discard:async()=>reset(),abandon:()=>{reset();client.invalidate();}});
  return <section className="min-w-0 break-words space-y-3 rounded border p-3" aria-label={ui('Clinic knowledge library')}>
    <h4 className="font-semibold">{ui('Clinic knowledge library')}</h4><p>{ui('No patient information here. Approval is a clinic attestation, not independent clinical validation.')}</p>
    <label>{ui('Search library')}<input className={input} value={query} onChange={e=>setQuery(e.target.value)}/></label>
    <label>{ui('Library category')}<select value={kind} disabled={editing} onChange={e=>{setKind(e.target.value as typeof kind);setItems([]);setCursor(null);}}>{[['playbook','Clinic playbook'],['evidence','External evidence'],['recipe','Preparation recipe']].map(([value,label])=><option key={value} value={value}>{ui(label)}</option>)}</select></label>
    <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={client.busy} onClick={()=>void load()}>{ui('Search')}</Button><Button variant="outline" disabled={client.busy} onClick={()=>void unsavedWork.request(()=>{reset();setEditing(true);})}>{ui('New library version')}</Button>{cursor&&<Button disabled={client.busy} onClick={()=>void load(cursor)}>{ui('Next page')}</Button>}</div>
    {items.map(item=><details key={item.id} className="rounded border p-2"><summary translate="no">{item.name} · v{item.version} · {item.content.province}</summary>
      <p translate="no">{item.content.owner} · {item.content.revision} · {item.content.publishedOn} → {item.content.reviewBy}</p>
      <a className="underline" href={item.content.sourceUrl} target="_blank" rel="noopener noreferrer">{ui('Open reference')}</a><pre className="whitespace-pre-wrap break-words" translate="no">{item.content.body}</pre>
      <p>{ui(item.usable?'Current approved version':'Not available for clinical preparation')}</p>
      {item.content.studyComparison&&<StudyComparisonTable rows={item.content.studyComparison}/>}
      {onLink&&<Button disabled={!item.usable||client.busy} onClick={()=>onLink(item)}>{ui('Link this library version')}</Button>}
      {item.is_owner&&<Button variant="outline" disabled={client.busy} onClick={()=>void unsavedWork.request(()=>{setFamily({id:item.family_id,version:item.version});setName(item.name);setContent({...item.content,pubmedReview:undefined});setPracticeId(item.practice_id??'');setApproved(false);setConfirmed(false);setEditing(true);dirty.current=true;})}>{ui('Revise as new version')}</Button>}
      {item.is_owner&&!item.withdrawn&&<Button variant="outline" disabled={client.busy} onClick={async()=>{if(window.confirm(ui('Withdraw this library version and block its linked work?'))&&await client.run('workbench-library/withdraw',{id:item.id,confirmed:true}))await load();}}>{ui('Withdraw')}</Button>}
    </details>)}
    {editing&&<fieldset disabled={client.busy} className="min-w-0 space-y-3 border p-3"><legend>{ui('New library version')}</legend>
      <label>{ui('Name')}<input className={input} value={name} maxLength={180} onChange={e=>{changed();setName(e.target.value);}}/></label>
      <label>{ui('Library visibility')}<select value={practiceId} onChange={e=>{changed();setPracticeId(e.target.value);}}><option value="">{ui('Private to me')}</option>{practices.map(p=><option key={p.practice_id} value={p.practice_id}>{p.practice_name}</option>)}</select></label>
      {content.canadianReference&&<p>{ui('Canadian citation provenance is preserved when revising review metadata. To change the source or notes, create a new Canadian guidance reference in Research.')}</p>}
      {([['owner','Content owner'],['province','Geographic scope'],['revision','Revision'],['sourceUrl','Source URL'],['publishedOn','Publication date'],['reviewBy','Review by'],['approvalReference','Clinic approval reference']] as const).map(([key,label])=><label key={key} className="block">{ui(label)}<input className={input} disabled={!!content.canadianReference&&(key==='revision'||key==='sourceUrl')} type={key==='publishedOn'||key==='reviewBy'?'date':'text'} value={content[key]} onChange={e=>update({[key]:e.target.value})}/></label>)}
      <label>{ui('Permitted source text or instructions')}<textarea className={input} disabled={!!content.canadianReference} rows={5} maxLength={12000} value={content.body} onChange={e=>update({body:e.target.value})}/></label>
      {kind==='playbook' && <label className="block">{ui('Optional scribe template headings, one per line')}
        <textarea className={input} rows={4} maxLength={2000} value={content.noteHeadings ?? ''} onChange={e=>update({noteHeadings:e.target.value})}/>
      </label>}
      {kind==='recipe'&&<><p>{ui('Checked steps run in the order shown. No step sends, prescribes or files anything.')}</p>{workbenchSteps.map(([step,label])=><label key={step} className="block"><input type="checkbox" checked={content.steps.includes(step)} onChange={e=>update({steps:workbenchSteps.map(([s])=>s).filter(s=>s===step?e.target.checked:content.steps.includes(s))})}/> {ui(label)}</label>)}
        <p>{ui('Required source types')}</p>{[['note','Clinical note'],['document','Document'],['lab','Lab result'],['prescription','Prescription'],['referral','Referral']].map(([key,label])=><label key={key} className="mr-3"><input type="checkbox" checked={content.requiredSources.includes(key as never)} onChange={e=>update({requiredSources:e.target.checked?[...content.requiredSources,key as typeof content.requiredSources[number]]:content.requiredSources.filter(s=>s!==key)})}/> {ui(label)}</label>)}</>}
      <label className="block"><input type="checkbox" checked={approved} onChange={e=>{changed();setApproved(e.target.checked);}}/> {ui('Clinic approval recorded for this exact version')}</label>
      <label className="block"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> {ui('I checked content permissions, dates, visibility and absence of patient information.')}</label>
      <Button disabled={!confirmed||client.busy} onClick={()=>void save()}>{ui('Save library version')}</Button>
    </fieldset>}
    {client.error&&<p role="alert" lang="en">{client.error}</p>}
  </section>;
}
