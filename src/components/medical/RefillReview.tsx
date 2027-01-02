import {lazy,Suspense,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
import {renewalDecisions} from '@/lib/careCases';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useUnsavedWork} from '@/hooks/useUnsavedWork';
import {RefillOriginalPage,type RefillOriginal} from './RefillOriginalPage';
const Booking=lazy(()=>import('./BookAppointmentDialog').then(m=>({default:m.BookAppointmentDialog})));
type Decision=typeof renewalDecisions[number][0];
type Form={medication:string;dose:string;pharmacy:string;reason:string;decision:Decision;dueOn:string|null};
type Props={patientId:string;sourceId:string;kind:'document'|'portal'|'prescription'};
type Snapshot={reviewed?:boolean;recorded?:boolean;patient:{id:string;first_name:string;last_name:string;date_of_birth:string|null};stamp:string;version:number;closed:boolean;
  request:{label:string;content:string;date:string|null};medications:{current?:boolean;id:string;medication_name:string;dosage:string;frequency:string;status:string|null;refills_remaining:number|null;expiration_date:string|null}[];
  original:RefillOriginal|null;chart:{current_medications:string[]|null;allergies:string[]|null};visits:{id:string;chief_complaint:string|null;date:string}[];
  labs:{id:string;test_name:string;value:string|null;unit:string|null;date:string}[];limited:boolean;form:Form|null};
const empty:Form={medication:'',dose:'',pharmacy:'',reason:'',decision:'pending',dueOn:null};
export function RefillReview(props:Props){return <Review key={props.patientId+props.kind+props.sourceId} {...props}/>;}
function Review({patientId,sourceId,kind}:Props){
  const ui=useUiTranslation(),client=useWorkflowClient('refill:'+sourceId);
  const [data,setData]=useState<Snapshot|null>(null),[form,setForm]=useState<Form>(empty),[confirmed,confirm]=useState(false);
  const [notice,setNotice]=useState(''),[book,setBook]=useState(false),dirty=useRef(false),lock=useRef(false),retry=useRef('');
  useUnsavedWork('refill:'+sourceId,{dirty:()=>dirty.current||lock.current,save:async()=>false,discard:async()=>{dirty.current=false;},abandon:()=>{dirty.current=false;client.invalidate();}});
  async function load(){
    if(lock.current||dirty.current&&!window.confirm(ui('Reload and discard these unsaved changes?')))return;
    setData(null);confirm(false);setNotice('');dirty.current=false;
    const r=await client.run<Snapshot>('refill-review/prepare',{patientId,sourceId,kind});
    if(r&&r.patient.id===patientId){setData(r);setForm(r.form??empty);retry.current='';}
  }
  function edit(change:Partial<Form>){setForm({...form,...change});confirm(false);setNotice('');dirty.current=true;retry.current='';}
  const decisionLabels:Record<Decision,string>={pending:ui('Awaiting review'),clarification:ui('Needs clarification'),appointment:ui('Needs appointment'),declined:ui('Declined with reason'),prepared:ui('Prepared for external prescribing — not issued')};
  async function save(){
    if(!data||!confirmed||lock.current)return;
    lock.current=true;retry.current||=crypto.randomUUID();
    try{const r=await client.run<{version:number}>('refill-review/save',{patientId,sourceId,kind,form,confirmed:true,stamp:data.stamp,version:data.version,mutationId:retry.current});
      if(r){dirty.current=false;retry.current='';confirm(false);setData({...data,version:r.version,form,reviewed:true});setNotice(ui('Review saved. No prescription was issued or sent.'));}}
    finally{lock.current=false;}
  }
  return <section className="rounded border p-3 space-y-3" aria-label={ui('Refill review')}>
    <Button type="button" variant="outline" disabled={client.busy} onClick={()=>void load()}>{ui(data?'Reload refill review':kind==='prescription'?'Review prescription status':kind==='document'?'Use this document as a refill request':'Review this refill request')}</Button>
    {client.busy&&<p role="status">{ui('Working…')}</p>}{client.error&&<p role="alert">{client.error}</p>}
    {data&&<><h4 translate="no">{data.patient.first_name} {data.patient.last_name} · {data.patient.date_of_birth??ui('Date of birth not recorded')}</h4>
      <div className="grid gap-4 md:grid-cols-2"><section><h5>{ui(kind==='prescription'?'Prescription status only — not a refill request':'Original request')}</h5><strong translate="no">{data.request.label}</strong> · {data.request.date}
        {kind==='prescription'?<div>{ui('Chart refills remaining')}: {data.medications.find(m=>m.id===sourceId)?.refills_remaining??ui('Not recorded')}<br/>{ui('Recorded expiry date')}: {data.medications.find(m=>m.id===sourceId)?.expiration_date??ui('Not recorded')}</div>:<pre translate="no" className="max-h-60 overflow-auto whitespace-pre-wrap">{data.request.content}</pre>}
        {data.original&&<RefillOriginalPage key={data.stamp} patientId={patientId} documentId={sourceId} original={data.original}/>}</section>
      <section><h5>{ui('Chart prescriptions')}</h5><ul>{data.medications.map(m=><li key={m.id} translate="no">{m.medication_name} · {m.dosage} · {m.frequency} · {m.status??'—'}</li>)}</ul>{!data.medications.length&&<p>{ui('Not recorded')}</p>}
        <p>{ui('Medications')}: {data.chart.current_medications?.join('; ')||ui('Not recorded')}</p><p>{ui('Allergies')}: {data.chart.allergies?.join('; ')||ui('Not recorded')}</p></section></div>
      <div><h5>{ui('Recent signed visits and dated results')}</h5>{data.visits.map(n=><p key={n.id} translate="no">{n.date.slice(0,10)} · {n.chief_complaint||'—'}</p>)}{data.labs.map(l=><p key={l.id} translate="no">{l.date.slice(0,10)} · {l.test_name}: {l.value??'—'} {l.unit}</p>)}
        {!data.visits.length&&!data.labs.length&&<p>{ui('Not recorded')}</p>}<small>{ui('Recent records only; check relevance and missing monitoring yourself.')}{data.limited&&' '+ui('More records exist in the chart.')}</small></div>
      <fieldset disabled={data.closed||client.busy} className="grid gap-2">
        {([['medication','Requested medication'],['dose','Requested dose and directions'],['pharmacy','Pharmacy and contact details']] as const).map(([k,label])=><label key={k}>{ui(label)}<input className="block border w-full p-1" maxLength={k==='pharmacy'?500:200} value={form[k]} onChange={e=>edit({[k]:e.target.value,decision:'pending'})}/></label>)}
        <label>{ui('Renewal review decision')}<select className="block border p-1" value={form.decision} onChange={e=>edit({decision:e.target.value as Decision})}>{renewalDecisions.filter(([k])=>kind!=='prescription'||k!=='prepared').map(([k])=><option key={k} value={k}>{decisionLabels[k]}</option>)}</select></label>
        <label>{ui('Discrepancies, reason and next action')}<textarea className="block border w-full p-1" value={form.reason} maxLength={2000} onChange={e=>edit({reason:e.target.value})}/></label>
        <label>{ui('Follow-up due')}<input type="date" value={form.dueOn??''} onChange={e=>edit({dueOn:e.target.value||null})}/></label>
        <label><input type="checkbox" checked={confirmed} onChange={e=>confirm(e.target.checked)}/> {ui('I checked the patient, the original source and differences from the chart.')}</label>
        <Button type="button" disabled={!confirmed||form.reason.trim().length<5||(form.decision==='prepared'&&!form.medication.trim())} onClick={()=>void save()}>{ui('Save refill review')}</Button>
      </fieldset>{data.closed&&<p>{data.recorded?ui('Refill recorded and review closed.'):ui('Closed')}</p>}
      {kind!=='prescription'&&!data.closed&&!dirty.current&&data.form?.decision==='prepared'&&(data.reviewed?
        <RecordRefill key={data.version} data={data} busy={client.busy} onRecord={async (fields)=>{
          if(lock.current)return;
          lock.current=true;setNotice('');
          try {
            const r=await client.run<{version:number;recorded:true}>('refill-review/record',{kind,patientId,sourceId,version:data.version,stamp:data.stamp,...fields});
            if(r?.recorded)setData({...data,closed:true,recorded:true,version:r.version,medications:data.medications.map(m=>m.id===fields.prescriptionId?{...m,refills_remaining:(m.refills_remaining??1)-1}:m)});
          }finally{lock.current=false;}
        }}/>:<p>{ui('Check changes and save the review again.')}</p>)}
      {!dirty.current&&data.form?.decision==='appointment'&&<Button type="button" onClick={()=>setBook(true)}>{ui('Book appointment')}</Button>}
      {book&&<Suspense fallback={null}><Booking open onOpenChange={setBook} patients={[{id:patientId,firstName:data.patient.first_name,lastName:data.patient.last_name}]} presetPatientId={patientId} selectedDate={new Date()} onBooked={()=>{setBook(false);setNotice(ui('Appointment booked.'));}}/></Suspense>}
    </>}{notice&&<p role="status">{notice}</p>}
  </section>;
}

function RecordRefill({data,busy,onRecord}:{data:Snapshot;busy:boolean;onRecord:(fields:{prescriptionId:string;outcome:string;mutationId:string;confirmed:true})=>Promise<void>}){
 const ui=useUiTranslation(),[prescriptionId,choose]=useState(''),[outcome,setOutcome]=useState(''),[confirmed,confirm]=useState(false),retry=useRef('');
 const eligible=data.medications.filter(m=>m.current&&m.status==='active'&&(m.refills_remaining??0)>0&&m.medication_name.trim().toLowerCase()===data.form?.medication.trim().toLowerCase());
 function reset(){confirm(false);retry.current='';}
 if(!eligible.length)return <p>{ui('No matching active prescription with refills remaining in this review.')}</p>;
 return <fieldset disabled={busy} className="space-y-3 rounded-lg border p-3">
   <legend className="font-semibold">{ui('Record a refill already given')}</legend>
   <label className="block">{ui('Chart prescription')}
    <select className="block w-full rounded border bg-background p-2" value={prescriptionId} onChange={e=>{choose(e.target.value);reset();}}>
     <option value="">{ui('Select')}</option>
     {eligible.map(m=><option key={m.id} value={m.id}>{m.medication_name} · {m.dosage} · {m.frequency} · {ui('Chart refills remaining')} {m.refills_remaining} · {ui('Recorded expiry date')} {m.expiration_date??'—'}</option>)}
    </select>
   </label>
   <label className="block">{ui('Outcome')}<textarea className="block w-full rounded border bg-background p-2" value={outcome} maxLength={1200} onChange={e=>{setOutcome(e.target.value);reset();}}/></label>
   <label className="block"><input type="checkbox" checked={confirmed} disabled={!prescriptionId||outcome.trim().length<5} onChange={e=>confirm(e.target.checked)}/> {ui('I verified the prescription and directions. This refill was already given. Deduct one refill and close the review.')}</label>
   <Button type="button" disabled={!confirmed||!prescriptionId||outcome.trim().length<5} onClick={()=>{retry.current||=crypto.randomUUID();void onRecord({prescriptionId,outcome,mutationId:retry.current,confirmed:true});}}>{ui('Record refill and close review')}</Button>
 </fieldset>;
}
