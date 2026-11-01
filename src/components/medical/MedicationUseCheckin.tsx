import {useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useUnsavedWork} from '@/hooks/useUnsavedWork';
import {medicationCheckinQuestions} from '@/lib/medicationCheckinQuestions';
export interface MedicationSnapshot {sourceHash:string;items:Array<{key:string;label:string}>}
/** Stored question labels are compact; recipients must still see the full snapshotted entry, including dose/frequency suffixes. */
export function medicationQuestionLabel(question:{key:string;label:string},snapshot?:MedicationSnapshot|null){
  const item=snapshot?.items.find(item=>question.key===`${item.key}:status`||question.key===`${item.key}:details`);
  return item?`${question.key.endsWith(':status')?'Reported use':'Actual dose, frequency, barriers or uncertainty'}: ${item.label}`:question.label;
}
interface Context extends MedicationSnapshot {patient:{first_name:string;last_name:string;date_of_birth:string|null};patientIdentityHash:string}
const input='block w-full rounded border bg-background p-2';
export function MedicationUseCheckin({patientId,onChanged}:{patientId:string;onChanged:()=>Promise<void>}){
  const ui=useUiTranslation(),client=useWorkflowClient(`medication-checkin:${patientId}`),[context,setContext]=useState<Context|null>(null),[keys,setKeys]=useState<string[]>([]),[due,setDue]=useState(''),[instructions,setInstructions]=useState(''),[confirmed,setConfirmed]=useState(false);
  const dirty=useRef(false),retry=useRef({signature:'',id:''});
  const selectedItems=context?.items.filter(item=>keys.includes(item.key))??[];
  const questions=medicationCheckinQuestions(selectedItems);
  const changed=()=>{dirty.current=true;setConfirmed(false);};
  useUnsavedWork(`medication-checkin:${patientId}`,{dirty:()=>dirty.current,save:async()=>{client.setError('Use the explicit medication check-in assignment action.');return false;},discard:async()=>{dirty.current=false;setContext(null);},abandon:()=>{dirty.current=false;client.invalidate();}});
  return <details className="rounded border p-3 space-y-3"><summary>{ui('Medication-use check-in')}</summary>
    <p>{ui('Ask what is actually taken, including uncertainty and non-prescription products. Reports do not change the chart or prescribe treatment.')}</p>
    <Button variant="outline" disabled={client.busy||dirty.current} onClick={async()=>{const data=await client.run<Context>('practice-work/medication-context',{patientId});if(data){setContext(data);setKeys([]);setConfirmed(false);}}}>{ui('Load recorded medication list')}</Button>
    {context&&<><p translate="no">{context.patient.first_name} {context.patient.last_name} · {context.patient.date_of_birth??'—'}</p><p>{ui('Select up to 12 entries. Chart summaries and active prescriptions may overlap; review duplicates before sharing.')}</p>
      {context.items.map(item=><label className="block" key={item.key}><input type="checkbox" checked={keys.includes(item.key)} disabled={client.busy||(!keys.includes(item.key)&&keys.length>=12)} onChange={e=>{setKeys(e.target.checked?[...keys,item.key]:keys.filter(k=>k!==item.key));changed();}}/> <span translate="no">{item.label}</span> · {ui(item.key.startsWith('chart:')?'Chart summary':'Active prescription')}</label>)}
      {!context.items.length&&<p>{ui('No recorded medications available.')}</p>}
      <label>{ui('Instructions')}<textarea className={input} maxLength={6000} value={instructions} onChange={e=>{setInstructions(e.target.value);changed();}}/></label>
      <label>{ui('Due date')}<input type="date" className={input} value={due} onChange={e=>{setDue(e.target.value);changed();}}/></label>
      <p>{ui('Recipients choose as listed, taking differently, not taking or not sure for every entry, then describe actual use and any barriers. Additional products are a separate question.')}</p>
      <p>{ui('These medication questions are sent in English. Review the wording before assigning.')}</p>
      <ul lang="en" translate="no" className="list-disc pl-5">{questions.map(question=><li key={question.key}>{medicationQuestionLabel(question,context)}</li>)}</ul>
      <label className="block"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> {ui('I confirmed the patient, selected entries and patient-facing instructions.')}</label>
      <Button disabled={client.busy||!confirmed||!keys.length||!due||!instructions.trim()} onClick={async()=>{
        const items=selectedItems;
        const body={patientId,patientIdentityHash:context.patientIdentityHash,kind:'checkin',title:'Medication-use check-in',dueOn:due,audience:'patient',assigneeId:null,practiceId:null,content:{instructions,questions,medicationUse:{sourceHash:context.sourceHash,items}},confirmed:true};
        const signature=JSON.stringify(body);if(retry.current.signature!==signature)retry.current={signature,id:crypto.randomUUID()};
        if(await client.run('practice-work/create',{...body,id:retry.current.id})){dirty.current=false;setContext(null);setKeys([]);setInstructions('');setDue('');setConfirmed(false);await onChanged();}
      }}>{ui('Assign medication-use check-in')}</Button>
    </>}{client.error&&<p role="alert" lang="en">{client.error}</p>}
  </details>;
}
