import {useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
type Report={state:string;canFile:boolean;original:string;name:string;dob:string;reference:string;status:string;observations:{name:string;value:string;unit:string;range:string;flag:string;date:string}[]};
type Chart={id:string;name:string;dob:string;confirmation:string};
export function HeldLabReview({id,onFiled}:{id:string;onFiled:()=>void}) {
  const ui=useUiTranslation(),client=useWorkflowClient(id);
  const [report,setReport]=useState<Report|null>(null),[chart,setChart]=useState<Chart|null>(null),[identifier,setIdentifier]=useState(''),[confirmed,setConfirmed]=useState(false);
  async function read(){setChart(null);setConfirmed(false);setReport(await client.run<Report>('held-lab/read',{id}));}
  async function lookup(){setChart(null);setConfirmed(false);setChart(await client.run<Chart>('held-lab/identify',{id,identifier}));}
  async function file(){if(!chart||!confirmed)return;const ok=await client.run<{filed:boolean}>('held-lab/file',{id,identifier,patientId:chart.id,confirmation:chart.confirmation,confirmed:true});
    setConfirmed(false);setChart(null);if(ok?.filed){setReport(old=>old&&({...old,state:'filed'}));setIdentifier('');onFiled();}}
  return <fieldset className="grid gap-2 rounded border p-3" disabled={client.busy}><legend>{ui('Review incoming lab')}</legend>
    <Button onClick={()=>void read()}>{ui('Show source report')}</Button>
    {report&&<><p translate="no">{report.name} · {report.dob} · {report.reference} · {report.status}</p><ul translate="no">{report.observations.map((o,i)=><li key={i}><time>{o.date}</time> · {o.name}: {o.value} {o.unit} ({o.range}) {o.flag}</li>)}</ul>
      <details><summary>{ui('Original HL7 message')}</summary><pre translate="no" className="max-h-64 overflow-auto whitespace-pre-wrap break-all">{report.original.replace(/\r\n?/g,'\n')}</pre></details>
      {report.state==='filed'?<p role="status">{ui('Filed to chart. Patient contact is not recorded.')}</p>:
        report.state!=='held'||!report.canFile?<p>{ui('Keep held, duplicate or unsupported report. Reconcile with the sender.')}</p>:
          <><label>{ui('Independently verified full health card or chart ID')}<input className="block border" autoComplete="off" maxLength={48} value={identifier} onChange={e=>{setIdentifier(e.target.value);setChart(null);setConfirmed(false);}}/></label>
          <Button disabled={identifier.trim().length<6} onClick={()=>void lookup()}>{ui('Verify destination chart')}</Button>
          {chart&&<><p>{chart.name} · {chart.dob} · {chart.id}</p><label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> {ui('I independently verified this patient and these final results.')}</label>
          <Button disabled={!confirmed} onClick={()=>void file()}>{ui('File these lab results')}</Button></>}</>}</>}
    {client.error&&<p role="alert" lang="en">{client.error}</p>}
  </fieldset>;
}
