import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useUnsavedWork } from '@/hooks/useUnsavedWork';
import { useAuth } from '@/hooks/useAuth';
import type { PdfTemplate } from '@/lib/pdfForms';
import { CareDelegatePanel } from './CareDelegatePanel';
import { PracticeConfigPanel } from './PracticeConfigPanel';
import { unsavedWork } from '@/lib/unsavedWork';
import {ReferralPackagePanel} from './ReferralPackagePanel';
import {TeamHandoffPanel} from './TeamHandoffPanel';
import {MedicationUseCheckin,medicationQuestionLabel,type MedicationSnapshot} from './MedicationUseCheckin';
type Kind='checkin'|'recall'|'form'|'referral'|'pharmacy';
const labels:Record<Kind,string>={checkin:'Patient check-in',recall:'Clinician-directed recall',form:'Staff form preparation',referral:'Staff referral preparation',pharmacy:'Pharmacy request'};
const detailLabels:Record<string,string>={requestType:'Request type',medication:'Medication requested',pharmacy:'Pharmacy',receivedOn:'Received on',reference:'Request reference',outcome:'Review outcome or contact note',decision:'Decision',duplicateId:'Original request ID',closedOutcome:'Review outcome or contact note',cancelledReason:'Cancel with reason',lastContact:'Review outcome or contact note',manualTransmission:'Record manual transmission evidence',transmissionStatus:'Manual evidence is not a delivery receipt. Live pharmacy transmission is disabled.',draftId:'PDF draft ID'};
const operationLabels:Record<string,string>={create:'open',respond:'submitted',review:'reviewed',close:'closed',cancel:'cancelled',contact:'Record contact attempt','manual-transmission':'Record manual transmission evidence','import-form':'Create PDF draft for final review'};
// The server's fixed values, as literal maps so the translation check can hold
// every one of them against the catalog. A value missing from a map is shown as is.
type State='open'|'submitted'|'reviewed'|'closed'|'cancelled';
type Reporter='clinician-entered'|'staff-prepared'|'patient-reported'|'caregiver-reported';
const stateLabels:Record<State,string>={open:'open',submitted:'submitted',reviewed:'reviewed',closed:'closed',cancelled:'cancelled'};
const reporterLabels:Record<Reporter,string>={'clinician-entered':'clinician-entered','staff-prepared':'staff-prepared','patient-reported':'patient-reported','caregiver-reported':'caregiver-reported'};
const requestTypeLabels:Record<string,string>={renewal:'renewal',clarification:'clarification',duplicate:'duplicate'};
const decisionLabels:Record<string,string>={reviewed:'reviewed',clarification:'clarification',appointment:'appointment',declined:'declined',prepared:'prepared',duplicate:'duplicate'};
const has=(map:Record<string,string>,key:string)=>Object.prototype.hasOwnProperty.call(map,key);
export interface WorkQuestion {key:string;label:string}
export interface PracticeWork {id:string;patient_id:string;kind:Kind;title:string;patient_label:string;due_on:string;version:number;state:State;audience:string;isOwner:boolean;overdue?:boolean;openings?:Array<{reporter:string;at:string}>;
  content:{instructions:string;questions:WorkQuestion[];templateId:string|null;medicationUse?:MedicationSnapshot|null;pharmacy:{requestType:string;medication:string;pharmacy:string;receivedOn:string;reference:string}|null};
  response:{answers:Record<string,string>;reportedBy:Reporter;at:string}|null;disposition:Record<string,unknown>|null}
interface Page {items:PracticeWork[];nextCursor:string|null}
interface Context {patient:{first_name:string;last_name:string;date_of_birth:string|null};patientIdentityHash:string;members:Array<{practice_id:string;user_id:string;practice_name:string;display_name:string}>;templates:PdfTemplate[];packs:Array<{id:string;name:string;version:number;content:{status:string;instructions:string;questions:WorkQuestion[];reviewBy:string}}>}
const input='block w-full rounded border bg-background p-2';

export function PracticeWorkPanel({patientId}:{patientId?:string}) {
  const {user}=useAuth();
  return <PracticeWorkContent key={`${user?.id}:${patientId??'shared'}`} patientId={patientId}/>;
}
function PracticeWorkContent({patientId}:{patientId?:string}) {
  const ui=useUiTranslation(),client=useWorkflowClient(`practice:${patientId??'shared'}`);
  const [page,setPage]=useState<Page|null>(null),[context,setContext]=useState<Context|null>(null),[history,setHistory]=useState(false);
  const [filter,setFilter]=useState('all');
  async function load(cursor?:string,includeClosed=history) {
    const data=await client.run<Page>('practice-work/list',{...(patientId?{patientId}:{}),...(cursor?{cursor}:{}),history:includeClosed,filter});if(data)setPage(data);
  }
  return <section className="space-y-4 rounded border p-4" aria-label={ui('Practice follow-through')}>
    <h3 className="font-semibold">{ui('Practice follow-through')}</h3>
    <p>{ui('Shared instructions only. This does not grant chart access, prescribe, send a referral or file in an EMR.')}</p>
    <p role="note">{ui('Not monitored for emergencies. Contact your clinic for urgent concerns; do not wait for a reply here.')}</p>
    <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={client.busy} onClick={()=>void unsavedWork.request(()=>void load())}>{ui('Load shared work')}</Button>
      <label>{ui('Work type')}<select value={filter} disabled={client.busy} onChange={e=>{const value=e.target.value;void unsavedWork.request(()=>{setFilter(value);setPage(null);});}}>{[['all','All types'],['unanswered','Unanswered check-ins'],['overdue','Overdue only'],['review','Awaiting review']].map(([value,label])=><option key={value} value={value}>{ui(label)}</option>)}</select></label>
      <label><input type="checkbox" checked={history} onChange={e=>{const checked=e.target.checked;void unsavedWork.request(()=>{setHistory(checked);void load(undefined,checked);});}}/> {ui('Include closed work')}</label>
      {patientId&&<Button variant="outline" disabled={client.busy} onClick={async()=>{const data=await client.run<Context>('practice-work/context',{patientId});if(data)setContext(data);}}>{ui('Prepare new work')}</Button>}
    </div>
    {page&&!page.items.length&&<p>{ui('No shared work on this page.')}</p>}
    {page?.items.map(row=><WorkCard key={`${row.id}:${row.version}`} row={row} onChanged={()=>load()}/>)}
    {page?.nextCursor&&<Button disabled={client.busy} variant="outline" onClick={()=>void unsavedWork.request(()=>void load(page.nextCursor!))}>{ui('Next page')}</Button>}
    {patientId&&context&&<CreateWork patientId={patientId} context={context} onChanged={()=>load()}/>}
    {patientId&&<CheckinTimeline patientId={patientId}/>}
    {patientId&&<MedicationUseCheckin patientId={patientId} onChanged={()=>load()}/>}
    <CareDelegatePanel patientId={patientId} identity={context?.patientIdentityHash} onChanged={()=>load()}/>
    {patientId&&context&&<PracticeConfigPanel templates={context.templates}/>}
    {client.error&&<p role="alert" lang="en">{client.error}</p>}
  </section>;
}
function CheckinTimeline({patientId}:{patientId:string}) {
  const ui=useUiTranslation(),client=useWorkflowClient(`timeline:${patientId}`);
  const [items,setItems]=useState<Array<{id:string;title:string;state:string;questions:WorkQuestion[];response:NonNullable<PracticeWork['response']>}>>([]),[before,setBefore]=useState<{at:string;id:string}|null>(null);
  return <details className="rounded border p-3 space-y-2"><summary>{ui('Compare reported changes over time')}</summary>
    <p>{ui('Reports remain attributed and unscored. Different questions or reporters are not interchangeable measurements.')}</p>
    <Button variant="outline" disabled={client.busy} onClick={async()=>{const data=await client.run<{items:typeof items;before:typeof before}>('practice-work/timeline',{patientId,...(before?{before}:{})});if(data){setItems(before?[...items,...data.items]:data.items);setBefore(data.before);}}}>{ui(before?'Older versions':'Load reports')}</Button>
    {items.map(item=><article key={item.id} className="rounded border p-2"><h4 translate="no">{item.title}</h4><p>{new Date(item.response.at).toLocaleString()} · {ui(reporterLabels[item.response.reportedBy])} · {ui(stateLabels[item.state])}</p>{item.questions.map(q=><p key={q.key} className="whitespace-pre-wrap" translate="no">{q.label}: {item.response.answers[q.key]}</p>)}</article>)}
    {client.error&&<p role="alert" lang="en">{client.error}</p>}
  </details>;
}
function CreateWork({patientId,context,onChanged}:{patientId:string;context:Context;onChanged:()=>Promise<void>}) {
  const ui=useUiTranslation(),client=useWorkflowClient(`create-work:${patientId}`),[kind,setKind]=useState<Kind>('checkin');
  const [title,setTitle]=useState(''),[due,setDue]=useState(''),[instructions,setInstructions]=useState(''),[lines,setLines]=useState(''),[member,setMember]=useState(''),[templateId,setTemplateId]=useState(''),[packId,setPackId]=useState('');
  const [pharmacy,setPharmacy]=useState(''),[medication,setMedication]=useState(''),[reference,setReference]=useState(''),[receivedOn,setReceivedOn]=useState(''),[requestType,setRequestType]=useState('renewal');
  const [confirmed,setConfirmed]=useState(false);const dirty=useRef(false),retry=useRef({signature:'',id:''});
  function changed(){dirty.current=true;setConfirmed(false);}
  const template=context.templates.find(t=>t.id===templateId),pack=context.packs.find(p=>p.id===packId);
  const questions=kind==='form'?(template?.fields.filter(f=>f.answerKind==='factual').map(f=>({key:f.name,label:f.label}))??[]):pack?pack.content.questions:lines.split('\n').map(v=>v.trim()).filter(Boolean).map((label,i)=>({key:`q${i+1}`,label}));
  async function save(){
    if(!confirmed){client.setError('Confirm patient identity, recipient and the exact shared wording first.');return false;}
    const body={patientId,patientIdentityHash:context.patientIdentityHash,kind,title,dueOn:due,audience:kind==='checkin'||kind==='recall'?'patient':kind==='form'||kind==='referral'?'staff':'owner',
      assigneeId:kind==='form'||kind==='referral'?member.split(':')[1]??null:null,practiceId:kind==='form'||kind==='referral'?member.split(':')[0]||null:null,
      content:{instructions,questions,templateId:kind==='form'?templateId||null:null,packId:packId||null,packVersion:pack?.version??null,
        pharmacy:kind==='pharmacy'?{requestType,medication,pharmacy,receivedOn,reference}:null},confirmed};
    const signature=JSON.stringify(body);if(retry.current.signature!==signature)retry.current={signature,id:crypto.randomUUID()};
    if(!await client.run('practice-work/create',{...body,id:retry.current.id}))return false;
    dirty.current=false;setTitle('');setInstructions('');setLines('');setConfirmed(false);setPackId('');await onChanged();return true;
  }
  useUnsavedWork(`practice-create:${patientId}`,{dirty:()=>dirty.current,save,discard:async()=>{dirty.current=false;},abandon:()=>{dirty.current=false;client.invalidate();}});
  return <details open className="rounded border p-3"><summary>{ui('Prepare new work')}</summary><fieldset disabled={client.busy} className="space-y-3">
    <p translate="no">{context.patient.first_name} {context.patient.last_name} · {context.patient.date_of_birth}</p>
    <label>{ui('Workflow')}<select className={input} value={kind} onChange={e=>{if(dirty.current&&!window.confirm(ui('Reload and discard these unsaved changes?')))return;setKind(e.target.value as Kind);setPackId('');setLines('');setInstructions('');changed();}}>{(Object.keys(labels) as Kind[]).map(key=><option key={key} value={key}>{ui(labels[key])}</option>)}</select></label>
    <label>{ui('Title')}<input className={input} value={title} maxLength={180} onChange={e=>{setTitle(e.target.value);changed();}}/></label>
    <label>{ui('Clinician-selected due date')}<input className={input} type="date" value={due} onChange={e=>{setDue(e.target.value);changed();}}/></label>
    {kind!=='form'&&kind!=='pharmacy'&&<label>{ui('Specialty workflow pack')}<select className={input} value={packId} onChange={e=>{const p=context.packs.find(p=>p.id===e.target.value);setPackId(e.target.value);setInstructions(p?.content.instructions??'');changed();}}><option value="">{ui('Custom questions')}</option>{context.packs.filter(p=>p.content.status==='validated'&&p.content.reviewBy>=new Date().toISOString().slice(0,10)).map(p=><option key={p.id} value={p.id}>{p.name} · v{p.version}</option>)}</select></label>}
    {(kind==='form'||kind==='referral')&&<label>{ui('Assigned colleague')}<select className={input} value={member} onChange={e=>{setMember(e.target.value);changed();}}><option value="">{ui('Choose an existing colleague')}</option>{context.members.map(m=><option key={`${m.practice_id}:${m.user_id}`} value={`${m.practice_id}:${m.user_id}`}>{m.practice_name} — {m.display_name}</option>)}</select></label>}
    {kind==='form'&&<label>{ui('Reviewed mapped template')}<select className={input} value={templateId} onChange={e=>{setTemplateId(e.target.value);changed();}}><option value="">{ui('Choose a template')}</option>{context.templates.map(t=><option value={t.id} key={t.id}>{t.name}</option>)}</select></label>}
    {kind==='pharmacy'&&<>
      <label>{ui('Request type')}<select className={input} value={requestType} onChange={e=>{setRequestType(e.target.value);changed();}}>{['renewal','clarification','duplicate'].map(v=><option key={v} value={v}>{ui(v)}</option>)}</select></label>
      {[[ui('Medication requested'),medication,setMedication],[ui('Pharmacy'),pharmacy,setPharmacy],[ui('Request reference'),reference,setReference]].map(([label,value,setter])=><label className="block" key={String(label)}>{String(label)}<input className={input} maxLength={180} value={String(value)} onChange={e=>{(setter as (v:string)=>void)(e.target.value);changed();}}/></label>)}
      <label>{ui('Received on')}<input type="date" className={input} value={receivedOn} onChange={e=>{setReceivedOn(e.target.value);changed();}}/></label>
    </>}
    <label>{ui('Exact shared instructions')}<textarea className={input} readOnly={Boolean(pack)} maxLength={6000} value={instructions} onChange={e=>{setInstructions(e.target.value);changed();}}/></label>
    {kind!=='form'&&!pack&&<label>{ui('Questions — one per line')}<textarea className={input} maxLength={5400} value={lines} onChange={e=>{setLines(e.target.value);changed();}}/></label>}
    <ul>{questions.map(q=><li key={q.key} translate="no">{q.label}</li>)}</ul>
    <p>{ui('Dates and clinical questions are chosen by the clinician. No screening schedule or treatment recommendation is generated automatically.')}</p>
    <label className="block"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> {ui('I verified this patient, recipient, due date and minimum necessary shared content. Nothing is sent outside this portal.')}</label>
    <Button disabled={!confirmed||!title.trim()||!due||!instructions.trim()} onClick={()=>void save()}>{ui('Assign reviewed work')}</Button>
    {client.error&&<p role="alert" lang="en">{client.error}</p>}
  </fieldset></details>;
}
function WorkCard({row,onChanged}:{row:PracticeWork;onChanged:()=>Promise<void>}) {
  const ui=useUiTranslation(),client=useWorkflowClient(row.id),[answers,setAnswers]=useState<Record<string,string>>(row.response?.answers??{}),[confirmed,setConfirmed]=useState(false),[outcome,setOutcome]=useState(''),[decision,setDecision]=useState('reviewed'),[duplicateId,setDuplicateId]=useState('');
  const [destination,setDestination]=useState(''),[occurredAt,setOccurredAt]=useState(''),[reference,setReference]=useState('');
  const [followUpOn,setFollowUpOn]=useState(''),[channel,setChannel]=useState('phone'),[opened,setOpened]=useState(false);
  const [medications,setMedications]=useState<MedicationSnapshot|null>(null);
  const [events,setEvents]=useState<Array<{id:string;operation:string;version:number;created_at:string;payload:{response?:PracticeWork['response'];disposition?:Record<string,unknown>;state?:string}}>>([]),[before,setBefore]=useState<number|null>(null);
  const retry=useRef({signature:'',id:''}),dirty=useRef(false);
  function changed(){dirty.current=true;setConfirmed(false);}
  async function mutate(action:string){
    const body={id:row.id,version:row.version,confirmed,...(action==='respond'?{answers}:{outcome,decision,medicationHash:medications?.sourceHash??null,duplicateId:decision==='duplicate'?duplicateId||null:null,followUpOn:followUpOn||null,channel,
      transmission:action==='manual-transmission'?{destination,reference,occurredAt:occurredAt?new Date(occurredAt).toISOString():''}:null})};
    const signature=JSON.stringify({action,body});if(signature!==retry.current.signature)retry.current={signature,id:crypto.randomUUID()};
    if(await client.run(`practice-work/${action}`,{...body,mutationId:retry.current.id})){dirty.current=false;await onChanged();return true;}return false;
  }
  useUnsavedWork(`practice-response:${row.id}`,{dirty:()=>dirty.current,save:async()=>{client.setError('Choose the explicit submit or review action to save this work.');return false;},discard:async()=>{dirty.current=false;},abandon:()=>{dirty.current=false;client.invalidate();}});
  const closed=['closed','cancelled'].includes(row.state);
  return <article className="space-y-3 rounded border p-3">
    <h4 translate="no">{row.patient_label} — {row.title}</h4><p>{ui(labels[row.kind])} · {ui(stateLabels[row.state])} · {row.due_on} · v{row.version}</p>
    {row.overdue&&<p>{ui('Overdue')}</p>}
    <div><p>{ui('Available in portal is not proof of reading or understanding.')}</p>{row.openings?.map((o,i)=><p key={i}>{ui('Acknowledged opening by {reporter}: {time}',{reporter:o.reporter,time:new Date(o.at).toLocaleString()})}</p>)}
      {!row.isOwner&&!closed&&<Button variant="outline" disabled={client.busy||opened} onClick={async()=>{if(await client.run('practice-work/opened',{id:row.id,confirmed:true}))setOpened(true);}}>{ui(opened?'Opening acknowledged':'Acknowledge I opened this assignment')}</Button>}</div>
    <p className="whitespace-pre-wrap" translate="no">{row.content.instructions}</p>
    {row.content.pharmacy&&<dl>{Object.entries(row.content.pharmacy).map(([key,value])=><div key={key}><dt>{has(detailLabels,key)?ui(detailLabels[key]!):key}</dt><dd translate="no">{key==='requestType'&&has(requestTypeLabels,value)?ui(requestTypeLabels[value]!):value}</dd></div>)}</dl>}
    {row.response&&<p>{ui(reporterLabels[row.response.reportedBy])} · {new Date(row.response.at).toLocaleString()}</p>}
    <fieldset disabled={client.busy||closed} className="space-y-2">
      {row.content.questions.map(q=>{const label=medicationQuestionLabel(q,row.content.medicationUse);return <label className="block" key={q.key}><span translate="no">{label}</span>{row.content.medicationUse&&q.key.endsWith(':status')?<select aria-label={label} className={input} disabled={!['open','submitted'].includes(row.state)} value={answers[q.key]??''} onChange={e=>{setAnswers({...answers,[q.key]:e.target.value});changed();}}><option value="">{ui('Choose an answer')}</option>{([['as-listed','As listed'],['different','Taking differently'],['not-taking','Not taking'],['unsure','Not sure']] as const).map(([value,label])=><option key={value} value={value}>{ui(label)}</option>)}</select>:<textarea className={input} maxLength={3000} readOnly={!['open','submitted'].includes(row.state)} value={answers[q.key]??''} onChange={e=>{setAnswers({...answers,[q.key]:e.target.value});changed();}}/>}</label>;})}
      {row.isOwner&&!closed&&<>
        {row.content.medicationUse&&<section className="rounded border p-3 space-y-2"><p>{ui('Patient reports remain attributed. Compare with the current chart before review; chart reconciliation is a separate action.')}</p>
          <Button variant="outline" onClick={async()=>{setConfirmed(false);const data=await client.run<MedicationSnapshot>('practice-work/medication-context',{patientId:row.patient_id});if(data)setMedications(data);}}>{ui('Compare current medication list')}</Button>
          {medications&&<><p>{ui(medications.sourceHash===row.content.medicationUse.sourceHash?'Recorded list unchanged since assignment.':'Recorded list changed since assignment. Review every difference before confirming.')}</p>{medications.items.map(m=><p key={m.key} translate="no">{m.label}</p>)}</>}
        </section>}
        <label>{ui('Review outcome or contact note')}<textarea className={input} maxLength={3000} value={outcome} onChange={e=>{setOutcome(e.target.value);changed();}}/></label>
        <div className="space-y-2"><label>{ui('Next contact date')}<input type="date" className={input} value={followUpOn} onChange={e=>{setFollowUpOn(e.target.value);changed();}}/></label>
          <label>{ui('Contact channel')}<select className={input} value={channel} onChange={e=>{setChannel(e.target.value);changed();}}>{['phone','portal','in-person','other'].map(v=><option key={v} value={v}>{ui(v)}</option>)}</select></label>
          <p>{ui('Document agreed contact preferences, opt-out or unsuccessful attempts in the contact note. This does not send a reminder.')}</p>
          {!row.disposition?.followupTaskId&&<Button variant="outline" disabled={!confirmed||!outcome.trim()||!followUpOn} onClick={()=>void mutate('followup-task')}>{ui('Create follow-up task for optional staff handoff')}</Button>}
        </div>
        {row.kind==='pharmacy'&&<><label>{ui('Decision')}<select className={input} value={decision} onChange={e=>{setDecision(e.target.value);changed();}}>{['reviewed','clarification','appointment','declined','prepared','duplicate'].map(v=><option key={v} value={v}>{ui(v)}</option>)}</select></label>
          {decision==='duplicate'&&<label>{ui('Original request ID')}<input className={input} value={duplicateId} onChange={e=>{setDuplicateId(e.target.value);changed();}}/></label>}
          {row.state==='reviewed'&&row.disposition?.decision==='prepared'&&<details><summary>{ui('Record manual transmission evidence')}</summary>
            <p>{ui('Manual evidence is not a delivery receipt. Live pharmacy transmission is disabled.')}</p>
            <label>{ui('Destination')}<input className={input} value={destination} maxLength={180} onChange={e=>{setDestination(e.target.value);changed();}}/></label>
            <label>{ui('Transmission time')}<input type="datetime-local" className={input} value={occurredAt} onChange={e=>{setOccurredAt(e.target.value);changed();}}/></label>
            <label>{ui('Evidence reference')}<input className={input} value={reference} maxLength={180} onChange={e=>{setReference(e.target.value);changed();}}/></label>
            <Button variant="outline" disabled={!confirmed||!outcome.trim()||!destination||!occurredAt||!reference} onClick={()=>void mutate('manual-transmission')}>{ui('Record manual transmission evidence')}</Button>
          </details>}
        </>}
      </>}
      {!closed&&<label className="block"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> {ui('I reviewed these exact answers and this action.')}</label>}
      <div className="flex flex-wrap gap-2">
        {['open','submitted'].includes(row.state)&&row.content.questions.length>0&&<Button disabled={!confirmed||row.content.questions.some(q=>!answers[q.key]?.trim())} onClick={()=>void mutate('respond')}>{ui('Submit for clinician review')}</Button>}
        {row.isOwner&&!closed&&<>
          {(row.state==='submitted'||row.kind==='pharmacy')&&<Button disabled={!confirmed||!outcome.trim()||!!row.content.medicationUse&&!medications} onClick={()=>void mutate('review')}>{ui('Confirm clinician review')}</Button>}
          {row.state==='reviewed'&&<Button disabled={!confirmed||!outcome.trim()} onClick={()=>void mutate('close')}>{ui('Close reviewed work')}</Button>}
          {row.state==='reviewed'&&row.kind==='form'&&<Button disabled={!confirmed||!outcome.trim()} onClick={()=>void mutate('import-form')}>{ui('Create PDF draft for final review')}</Button>}
          <Button variant="outline" disabled={!confirmed||!outcome.trim()} onClick={()=>void mutate('contact')}>{ui('Record contact attempt')}</Button>
          <Button variant="outline" disabled={!confirmed||!outcome.trim()} onClick={()=>void mutate('cancel')}>{ui('Cancel with reason')}</Button>
        </>}
      </div>
    </fieldset>
    {row.isOwner&&typeof row.disposition?.followupTaskId==='string'&&<TeamHandoffPanel initialTaskId={row.disposition.followupTaskId}/>}
    {row.isOwner&&row.kind==='referral'&&['reviewed','closed'].includes(row.state)&&<ReferralPackagePanel key={row.id} patientId={row.patient_id} workId={row.id}/>}
    {row.disposition&&<dl>{Object.entries(row.disposition).filter(([,v])=>v!=null).map(([key,value])=><div key={key}><dt>{has(detailLabels,key)?ui(detailLabels[key]!):key}</dt>{key!=='transmissionStatus'&&<dd className="whitespace-pre-wrap" translate="no">{typeof value==='object'?Object.values(value as Record<string,string>).join(' · '):key==='decision'&&has(decisionLabels,String(value))?ui(decisionLabels[String(value)]!):String(value)}</dd>}</div>)}</dl>}
    <Button variant="outline" disabled={client.busy} onClick={async()=>{const data=await client.run<{items:typeof events;before:number|null}>('practice-work/history',{id:row.id,...(before?{before}:{})});if(data){setEvents(before?[...events,...data.items]:data.items);setBefore(data.before);}}}>{ui(events.length&&before?'Older versions':'Review history')}</Button>
    {events.map(e=><details key={e.id}><summary>{has(operationLabels,e.operation)?ui(operationLabels[e.operation]!):e.operation} · v{e.version} · {new Date(e.created_at).toLocaleString()}</summary><p>{e.payload.response?ui(reporterLabels[e.payload.response.reportedBy]):''}</p>{Object.entries(e.payload.response?.answers??{}).map(([key,value])=><p key={key} translate="no">{row.content.questions.find(q=>q.key===key)?.label}: {value}</p>)}{e.payload.disposition&&<p translate="no">{String(e.payload.disposition.outcome??e.payload.disposition.lastContact??'')}</p>}</details>)}
    {client.error&&<p role="alert" lang="en">{client.error}</p>}
  </article>;
}
