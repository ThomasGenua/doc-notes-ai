import {useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
import {useUnsavedWork} from '@/hooks/useUnsavedWork';
import {useAuth} from '@/hooks/useAuth';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {unsavedWork} from '@/lib/unsavedWork';
import {PilotRehearsal} from './PilotRehearsal';
const input='block w-full border rounded bg-background p-2';
interface Protocol {id:string;name:string;content:{syntheticOnly:boolean;startsOn:string;endsOn:string}}
interface Report {scope:string;stopped:boolean;rows:Array<{workflow:string;phase:string;observations:number;completed:number;mean_minutes:number|null;median_minutes:number|null;corrected:number;abandoned:number;rework:number;safety_stops:number}>}
export function ClinicPilotPanel(){const {user}=useAuth();return <PilotContent key={user?.id}/>;}
function PilotContent(){
  const ui=useUiTranslation(),client=useWorkflowClient('clinic-pilot'),[protocols,setProtocols]=useState<Protocol[]>([]),[selected,setSelected]=useState(''),[report,setReport]=useState<Report|null>(null);
  const [values,setValues]=useState<Record<string,string>>({participants:'3',targetMinutesSaved:'5',maxCorrectionRate:'10'}),[synthetic,setSynthetic]=useState(true),[confirmed,setConfirmed]=useState(false);
  const [phase,setPhase]=useState('baseline'),[workflow,setWorkflow]=useState('referral'),[day,setDay]=useState(''),[minutes,setMinutes]=useState(''),[corrections,setCorrections]=useState('0'),[abandoned,setAbandoned]=useState(false),[rework,setRework]=useState(false),[stop,setStop]=useState(false),[observationConfirmed,setObservationConfirmed]=useState(false);
  const dirty=useRef(false),observationDirty=useRef(false),retry=useRef({signature:'',id:''});
  const mutation=(body:unknown)=>{const signature=JSON.stringify(body);if(signature!==retry.current.signature)retry.current={signature,id:crypto.randomUUID()};return retry.current.id;};
  const change=(key:string,value:string)=>{setValues({...values,[key]:value});dirty.current=true;setConfirmed(false);};
  const observationChanged=()=>{observationDirty.current=true;setObservationConfirmed(false);};
  async function load(){const data=await client.run<{items:Protocol[]}>('clinic-pilot/list',{});if(data)setProtocols(data.items);}
  async function summary(id=selected){const data=await client.run<Report>('clinic-pilot/report',{pilotId:id});if(data)setReport(data);}
  useUnsavedWork('clinic-pilot',{dirty:()=>dirty.current||observationDirty.current,save:async()=>{client.setError('Choose Save pilot protocol or Record observation explicitly.');return false;},discard:async()=>{dirty.current=false;observationDirty.current=false;},abandon:()=>{dirty.current=false;observationDirty.current=false;client.invalidate();}});
  const resetObservation=()=>{setDay('');setMinutes('');setCorrections('0');setAbandoned(false);setRework(false);setStop(false);setObservationConfirmed(false);};
  return <details className="space-y-3 border rounded p-4"><summary>{ui('Clinic pilot setup and measurements')}</summary>
    <PilotRehearsal/>
    <p>{ui('Prepare a 3–5-clinician pilot with your clinic contact. No invitations are sent. No patient identifiers or clinical content belong here. Every clinician records their own observations; this is not a practice-wide performance ranking.')}</p>
    <p>{ui('Before real use: obtain clinic/privacy authorization, participant consent and clinical validation; run synthetic wrong-patient, revoked-access, stale-source and failed-transfer checks. Stop for unauthorized access, incorrect factual output, lost work, false completion or patient confusion about urgent monitoring.')}</p>
    <Button variant="outline" disabled={client.busy} onClick={()=>void unsavedWork.request(load)}>{ui('Load pilot protocols')}</Button>
    <fieldset disabled={client.busy} className="space-y-3"><legend>{ui('New immutable protocol')}</legend>
      {[['name','Protocol name'],['clinicApprovalReference','Clinic approval reference'],['privacyReference','Privacy and hosting approval reference'],['consentReference','Participant consent reference'],['clinicalValidationReference','Forms, content and safety-check validation reference']].map(([key,label])=><label className="block" key={key}>{ui(label)}<input className={input} value={values[key]??''} maxLength={180} onChange={e=>change(key,e.target.value)}/></label>)}
      <p>{ui('For synthetic rehearsal, label references “Synthetic rehearsal only.” Real-patient approval cannot be inferred from this form.')}</p>
      {['startsOn','endsOn'].map(key=><label className="block" key={key}>{ui(key==='startsOn'?'Start date':'End date')}<input type="date" className={input} value={values[key]??''} onChange={e=>change(key,e.target.value)}/></label>)}
      {[['participants','Participating clinicians',3,5],['targetMinutesSaved','Target minutes saved per completed workflow',0,120],['maxCorrectionRate','Maximum acceptable percentage needing correction',0,100]].map(([key,label,min,max])=><label className="block" key={String(key)}>{ui(label as string)}<input type="number" className={input} min={Number(min)} max={Number(max)} value={values[String(key)]??''} onChange={e=>change(String(key),e.target.value)}/></label>)}
      <label className="block"><input type="checkbox" checked={synthetic} onChange={e=>{setSynthetic(e.target.checked);dirty.current=true;setConfirmed(false);}}/> {ui('Synthetic rehearsal only')}</label>
      <label className="block"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> {ui('I confirmed the stated evidence and agreed these thresholds before measurement. No patient data or credentials are included.')}</label>
      <Button disabled={!confirmed} onClick={async()=>{const body={...values,participants:Number(values.participants),targetMinutesSaved:Number(values.targetMinutesSaved),maxCorrectionRate:Number(values.maxCorrectionRate),syntheticOnly:synthetic,confirmed:true};const data=await client.run<{id:string}>('clinic-pilot/setup',{...body,id:mutation(body)});if(data){dirty.current=false;setConfirmed(false);await load();if(!observationDirty.current){setSelected(data.id);await summary(data.id);}}}}>{ui('Save pilot protocol')}</Button>
    </fieldset>
    <label className="block">{ui('Selected protocol')}<select className={input} disabled={client.busy} value={selected} onChange={e=>{const id=e.target.value;void unsavedWork.request(()=>{setSelected(id);setReport(null);resetObservation();if(id)void summary(id);});}}><option value="">{ui('Choose protocol')}</option>{protocols.map(p=><option key={p.id} value={p.id}>{p.name} · {ui(p.content.syntheticOnly?'synthetic':'clinic-authorized attestation')}</option>)}</select></label>
    {selected&&<fieldset disabled={client.busy||report?.stopped} className="space-y-2"><legend>{ui('One manually timed workflow observation')}</legend>
      <label>{ui('Phase')}<select className={input} value={phase} onChange={e=>{setPhase(e.target.value);observationChanged();}}><option value="baseline">{ui('Baseline')}</option><option value="assisted">{ui('Assisted')}</option></select></label>
      <label>{ui('Workflow')}<select className={input} value={workflow} onChange={e=>{setWorkflow(e.target.value);observationChanged();}}>{['referral','checkin','form','pharmacy','note'].map(v=><option key={v} value={v}>{ui(v)}</option>)}</select></label>
      <label>{ui('Observation date')}<input className={input} type="date" value={day} onChange={e=>{setDay(e.target.value);observationChanged();}}/></label>
      <label>{ui('Active minutes')}<input className={input} type="number" min="0.01" max="480" step="0.01" value={minutes} onChange={e=>{setMinutes(e.target.value);observationChanged();}}/></label>
      <label>{ui('Corrections made')}<input className={input} type="number" min="0" max="100" value={corrections} onChange={e=>{setCorrections(e.target.value);observationChanged();}}/></label>
      {([['Abandoned',abandoned,setAbandoned],['Handoff rework',rework,setRework],['Safety stop',stop,setStop]] as const).map(([label,checked,setter])=><label className="block" key={label}><input type="checkbox" checked={checked} onChange={e=>{setter(e.target.checked);observationChanged();}}/>{ui(label)}</label>)}
      <label className="block"><input type="checkbox" checked={observationConfirmed} onChange={e=>setObservationConfirmed(e.target.checked)}/> {ui('These are actual measurements for the selected protocol, not estimates of clinical benefit. A safety stop blocks further observations.')}</label>
      <Button disabled={!observationConfirmed||!day||!minutes} onClick={async()=>{const body={pilotId:selected,phase,workflow,observedOn:day,minutes:Number(minutes),corrections:Number(corrections),abandoned,rework,safetyStop:stop,confirmed:true};if(await client.run('clinic-pilot/record',{...body,id:mutation(body)})){observationDirty.current=false;resetObservation();await summary();}}}>{ui('Record observation')}</Button>
    </fieldset>}
    {report&&<><p lang="en">{report.scope}</p>{report.stopped&&<p role="alert">{ui('Pilot stopped. Arrange clinic safety review before a new protocol; do not continue patient use on this evidence.')}</p>}
      <div className="overflow-x-auto"><table className="w-full text-sm"><caption>{ui('Descriptive observations — compare like workflows and report sample sizes')}</caption><thead><tr>{['Workflow','Phase','Count','Completed','Mean minutes','Median minutes','Corrected','Abandoned','Rework','Safety stops'].map(label=><th className="p-2 text-left" key={label}>{ui(label)}</th>)}</tr></thead><tbody>{report.rows.map(r=><tr key={`${r.workflow}:${r.phase}`}>{[r.workflow,r.phase,r.observations,r.completed,r.mean_minutes??'—',r.median_minutes??'—',r.corrected,r.abandoned,r.rework,r.safety_stops].map((v,i)=><td className="p-2" key={i}>{v}</td>)}</tr>)}</tbody></table></div>
      <p>{ui('No threshold is automatically passed. Compare baseline and assisted observations with your clinic contact, including correction and abandonment rates. Small, unmatched samples cannot establish causation.')}</p></>}
    {client.error&&<p role="alert" lang="en">{client.error}</p>}
  </details>;
}
