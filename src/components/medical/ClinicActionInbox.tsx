import {lazy,Suspense,useState,useRef} from 'react';
import {Button} from '@/components/ui/button';
import {useAuth} from '@/hooks/useAuth';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
import {TaskLifecycleControls,type LifecycleTask} from './TaskLifecycleControls';
import {CoverageRequests} from './CoverageRequests';
import {coverageLabel} from '@/lib/continuityLabels';
import {ReferralExceptionPanel} from './ReferralExceptionPanel';
import {unsavedWork} from '@/lib/unsavedWork';
const Results=lazy(()=>import('./ResultFollowthroughPanel').then(m=>({default:m.ResultFollowthroughPanel})));
const Referral=lazy(()=>import('./LinkedReferral').then(m=>({default:m.LinkedReferral})));
const Handoffs=lazy(()=>import('./TeamHandoffPanel').then(m=>({default:m.TeamHandoffPanel})));
const Conversation=lazy(()=>import('./PatientConversationInbox').then(m=>({default:m.ConversationEditor})));
const Expected=lazy(()=>import('./ExpectedResultsPanel').then(m=>({default:m.ExpectedEditor})));
const Correction=lazy(()=>import('./CorrectionResolutionPanel').then(m=>({default:m.CorrectionEditor})));
const Document=lazy(()=>import('./DocumentTextReviewDialog').then(m=>({default:m.DocumentTextReviewDialog})));
const Care=lazy(()=>import('./CareCaseWorkspace').then(m=>({default:m.CareCaseWorkspace})));
const Practice=lazy(()=>import('./PracticeWorkPanel').then(m=>({default:m.PracticeWorkPanel})));
const Workbench=lazy(()=>import('./ClinicalWorkbench').then(m=>({default:m.ClinicalWorkbench})));
const Consult=lazy(()=>import('./WorkbenchConsultInbox').then(m=>({default:m.WorkbenchConsultInbox})));
interface Row {followup_gap?:boolean;linked_attention?:boolean;kind:'result'|'referral'|'task'|'handoff'|'conversation'|'expected'|'correction'|'document'|'note'|'care'|'practice'|'workbench'|'workbench_consult';id:string;patient_id:string|null;title:string;state:string;due_date:string|null;source_stamp:string|null;updated_at:string|null;letter_id:string|null;is_owner:boolean;handoff_id:string|null;linked_task_id:string|null;link_id:string|null;source_changed:boolean;needs_attention:boolean;needs_coverage:boolean;overdue:boolean;first_name?:string;last_name?:string}
interface Page {items:Row[];nextCursor:{rank?:number;due:string;kind:Row['kind'];id:string}|null}
interface Options {members:Array<{practice_id:string;practice_name:string;user_id:string;display_name:string}>;coverage:{practice_id:string;backup_id:string;starts_on:string;ends_on:string;version:number;enabled:boolean;response:string}|null}
type TaskDetail=LifecycleTask & {description:string;handoff_id:string|null;source_current:boolean};
type ReferralDetail={id:string;reason:string;notes:string|null;report_summary:string|null;source_stamp:string};
const stateLabels:Record<string,string>={completed:'Completed',cancelled:'Withdrawn',received:'Received — review needed',reviewed:'Reviewed — communication needed',communicated:'Communication recorded',follow_up:'Follow-up open','awaiting-review':'Awaiting review','awaiting-report':'Awaiting report','not-sent':'Not yet sent',pending:'Pending','in-progress':'In progress',assigned:'Handoff assigned',acknowledged:'Handoff acknowledged',needs_attention:'Clinician attention requested',submitted:'Ready for clinician confirmation',awaiting:'Awaiting result',needs_action:'Needs action',waiting_patient:'Waiting for patient',not_started:'Not extracted',draft:'Draft',extracting:'Extracting text',failed:'Extraction failed',open:'Open',transcript_pending:'Unfinished note',soap_pending:'Unfinished note'};
export function ClinicActionInbox({onOpenPatient,onOpenNote,daily=false}:{onOpenPatient?:(id:string)=>void;onOpenNote?:(id:string)=>void;daily?:boolean}) {
  const {user}=useAuth();return user?<Inbox key={user.id} owner={user.id} onOpenPatient={onOpenPatient} onOpenNote={onOpenNote} daily={daily}/>:null;
}
function Inbox({owner,onOpenPatient,onOpenNote,daily}:{owner:string;onOpenPatient?:(id:string)=>void;onOpenNote?:(id:string)=>void;daily:boolean}) {
  const ui=useUiTranslation(),client=useWorkflowClient(owner);
  const [prioritize,setPrioritize]=useState(false),[gapsOnly,setGapsOnly]=useState(false);
  const [page,setPage]=useState<Page|null>(null),[kind,setKind]=useState(''),[overdue,setOverdue]=useState(false),[attention,setAttention]=useState(false),[selected,setSelected]=useState<Row|null>(null);
  const [task,setTask]=useState<TaskDetail|null>(null),[taskTitle,setTaskTitle]=useState(''),[instructions,setInstructions]=useState(''),[due,setDue]=useState(''),[confirmed,setConfirmed]=useState(false);
  const [options,setOptions]=useState<Options|null>(null),[backup,setBackup]=useState(''),[starts,setStarts]=useState(''),[ends,setEnds]=useState(''),[coverageConfirmed,setCoverageConfirmed]=useState(false);
  const retry=useRef<{signature:string;id:string}|null>(null);
  const selection=useRef(0),[referral,setReferral]=useState<ReferralDetail|null>(null);
  const mutation=(body:unknown)=>{const signature=JSON.stringify(body);if(retry.current?.signature!==signature)retry.current={signature,id:crypto.randomUUID()};return retry.current.id;};
  async function load(cursor?:Page['nextCursor']){setPage(null);const data=await client.run<Page>('inbox/list',{...(kind?{kind}:{}),...(daily?{daily:true}:{}),overdueOnly:overdue,attentionOnly:attention,...(prioritize?{prioritize}:{}),...(gapsOnly?{gapsOnly}:{}),...(cursor?{cursor}:{})});if(data)setPage(data);}
  async function readTask(id:string){const data=await client.run<{task:TaskDetail}>('inbox/read-task',{id});if(data)setTask(data.task);}
  async function choose(row:Row){
    if(unsavedWork.hasDirty()&&!await unsavedWork.request(()=>{}))return;
    if(row.kind==='note'&&onOpenNote){onOpenNote(row.id);return;}
    const current=++selection.current;
    setSelected(row);setTask(null);setReferral(null);setTaskTitle('');setInstructions('');setDue(row.due_date ?? '');setConfirmed(false);
    if(row.kind==='referral'&&row.patient_id){
      const data=await client.run<{referral:ReferralDetail}>('inbox/read-referral',{id:row.id,patientId:row.patient_id});
      if(current!==selection.current)return;
      if(data)setReferral(data.referral);
    }
    const taskId=row.kind==='task'?row.id:row.linked_task_id;
    if(taskId){const data=await client.run<{task:TaskDetail}>('inbox/read-task',{id:taskId});if(data&&current===selection.current)setTask(data.task);}
  }
  async function coverage(){const data=await client.run<Options>('inbox/options',{});if(data){setOptions(data);setBackup(data.coverage?`${data.coverage.practice_id}:${data.coverage.backup_id}`:'');setStarts(data.coverage?.starts_on ?? '');setEnds(data.coverage?.ends_on ?? '');setCoverageConfirmed(false);}}
  return <details className="rounded border p-4 space-y-3" open={daily?true:undefined}><summary className="font-medium cursor-pointer">{ui(daily?'Daily worklist':'Clinic action inbox')}</summary>
    <p>{ui(daily?'Open app work across messages, expected results, document reviews, corrections, notes, referrals and tasks. Explicitly linked tasks appear under their source. This is not a complete EMR inbox.':'Your open results, referrals and tasks, plus instructions explicitly assigned to you. This is not a complete EMR inbox. Status changes do not prove that a message, order or clinical action happened.')}</p>
    <div className="flex flex-wrap gap-3 items-center"><label>{ui('Work type')}<select aria-label={ui('Work type')} disabled={client.busy} className="ml-2 border bg-background p-1" value={kind} onChange={e=>{setKind(e.target.value);setPage(null);}}><option value="">{ui('All types')}</option>{(['result','referral','task','handoff'] as const).map(k=><option key={k} value={k}>{ui({result:'Results',referral:'Referrals',task:'Tasks',handoff:'Team handoffs'}[k])}</option>)}{daily&&<><option value="conversation">{ui('Patient conversation inbox')}</option><option value="expected">{ui('Expected results register')}</option><option value="document">{ui('Document review inbox')}</option><option value="correction">{ui('Correction resolution')}</option><option value="note">{ui('Unfinished note')}</option><option value="care">{ui('Clinical workspaces')}</option><option value="workbench">{ui('Clinical workbench')}</option><option value="workbench_consult">{ui('Selected consultation packets')}</option><option value="practice">{ui('Practice follow-through')}</option></>}</select></label>
      <label><input type="checkbox" checked={overdue} onChange={e=>{setOverdue(e.target.checked);setPage(null);}}/> {ui('Overdue only')}</label>
      <label><input type="checkbox" checked={attention} onChange={e=>{setAttention(e.target.checked);setPage(null);}}/> {ui('Needs attention or coverage')}</label>
      <label><input type="checkbox" disabled={client.busy} checked={prioritize} onChange={e=>{setPrioritize(e.target.checked);setPage(null);}}/> {ui('Overdue first, then attention requests and reports')}</label>
      <label><input type="checkbox" disabled={client.busy} checked={gapsOnly} onChange={e=>{setGapsOnly(e.target.checked);setPage(null);}}/> {ui('Results and referrals without a linked task')}</label>
      <Button variant="outline" disabled={client.busy} onClick={()=>void load()}>{ui('Refresh clinic inbox')}</Button>
    </div>
    {page && !page.items.length && <p>{ui('No matching work on this page.')}</p>}
    {page?.items.map(row=><article key={`${row.kind}:${row.id}`} className="rounded border p-3 space-y-2"><h3 className="font-medium" translate={['note','correction'].includes(row.kind)?undefined:'no'}>{row.kind==='note'?ui('Unfinished note'):row.kind==='correction'?ui('Filing correction'):row.title}</h3>
      {row.is_owner && <p translate="no">{row.first_name} {row.last_name}</p>}
      <p>{ui(row.is_owner?'You are the accountable clinician':'Shared instructions only — no chart access')} · {ui(stateLabels[row.state] ?? row.state)}{row.due_date&&` · ${row.due_date}`}</p>
      {row.followup_gap && <p className="font-medium text-primary">{ui('Check whether follow-up is needed')}</p>}
      {prioritize && (row.needs_attention || row.linked_attention) && <p>{ui('Clinician attention requested')}</p>}
      {row.overdue&&<p>{ui('Overdue')}</p>}{row.needs_coverage&&<p>{ui('Assigned colleague has active away dates. Arrange coverage explicitly; nothing is reassigned automatically.')}</p>}
      {row.source_changed&&<p role="status">{ui('The linked source changed. Staff access is paused until you review the source, refresh the task and share it again.')}</p>}
      {daily&&row.linked_task_id&&<p>{ui('Linked task included in this action')}</p>}
      <Button variant="outline" disabled={client.busy} onClick={()=>void choose(row)}>{ui('Open action')}</Button>
      {row.is_owner&&row.patient_id&&onOpenPatient&&<Button variant="outline" onClick={()=>onOpenPatient(row.patient_id!)}>{ui('Open patient chart')}</Button>}
    </article>)}
    {page?.nextCursor&&<Button variant="outline" disabled={client.busy} onClick={()=>void load(page.nextCursor)}>{ui('Next page')}</Button>}
    {selected&&<section key={`${selected.kind}:${selected.id}`} className="rounded border p-3 space-y-3"><h3>{selected.title}</h3><Button variant="outline" onClick={()=>void unsavedWork.request(()=>{selection.current++;setSelected(null);setTask(null);setReferral(null);})}>{ui('Close action')}</Button>
      {selected.kind==='referral'&&referral&&<div className="space-y-2">
        <p className="whitespace-pre-wrap" translate="no">{referral.reason}</p>
        <p className="whitespace-pre-wrap" translate="no">{referral.notes}</p>
        <p className="whitespace-pre-wrap" translate="no">{referral.report_summary}</p>
        {referral.source_stamp!==selected.source_stamp&&<p role="alert">{ui('Review and refresh the changed source before progressing this task.')}</p>}
      </div>}
      <Suspense fallback={<p>{ui('Loading…')}</p>}>
        {selected.kind==='workbench'&&selected.patient_id&&<Workbench patientId={selected.patient_id} initialId={selected.id}/>}
        {selected.kind==='workbench_consult'&&<Consult initialId={selected.id}/>}
        {selected.kind==='practice'&&selected.patient_id&&<Practice key={selected.id} patientId={selected.patient_id}/>}
        {selected.kind==='care'&&selected.patient_id&&<Care key={selected.id} patientId={selected.patient_id} initialId={selected.id}/>}
        {selected.kind==='conversation'&&selected.patient_id&&<Conversation key={selected.id} row={{id:selected.id,patient_id:selected.patient_id}} onChanged={()=>setPage(null)}/>}
        {selected.kind==='expected'&&selected.patient_id&&<Expected key={selected.id} selection={{id:selected.id,patientId:selected.patient_id}} onChanged={()=>setPage(null)}/>}
        {selected.kind==='correction'&&selected.patient_id&&<Correction key={selected.id} id={selected.id} patientId={selected.patient_id} onChanged={()=>setPage(null)}/>}
        {selected.kind==='document'&&selected.patient_id&&<Document key={selected.id} patientId={selected.patient_id} documentId={selected.id} fileName={selected.title} filePath="" onClose={()=>setSelected(null)} onReviewed={()=>setPage(null)}/>}
        {selected.kind==='result'&&selected.patient_id&&<Results key={selected.id} patientId={selected.patient_id} initialId={selected.id} showLinkedTask={false}/>}
        {selected.kind==='referral'&&selected.patient_id&&selected.letter_id&&<Referral key={selected.id} patientId={selected.patient_id} letterId={selected.letter_id}/>}
        {selected.kind==='referral'&&selected.patient_id&&!selected.letter_id&&<ReferralExceptionPanel key={selected.id} patientId={selected.patient_id} referralId={selected.id} onUpdated={()=>void choose(selected)}/>}
        {selected.kind==='handoff'&&<Handoffs key={selected.id} initialHandoffId={selected.id}/>}
        {task&&<div className="space-y-2"><h4>{task.title}</h4><p className="whitespace-pre-wrap" translate="no">{task.description}</p>
          {!task.source_current&&<p role="alert">{ui('Review and refresh the changed source before progressing this task.')}</p>}
          <TaskLifecycleControls key={`${task.id}:${task.source_current}`} task={task} allowedActions={task.source_current?undefined:['cancel']} onChanged={()=>{void readTask(task.id);setPage(null);}}/>
          {task.source_current&&<Handoffs key={`${task.id}:${task.handoff_id}`} initialTaskId={task.id} initialHandoffId={task.handoff_id ?? undefined}/>}</div>}
      </Suspense>
      {selected.kind==='result'&&!selected.source_stamp&&<p role="alert">{ui('The result source is unavailable or no longer approved. Review the original source before linking or refreshing a task.')}</p>}
      {(selected.kind==='result'||selected.kind==='referral')&&selected.source_stamp&&selected.patient_id&&(!selected.linked_task_id||selected.source_changed)&&<fieldset disabled={client.busy||(selected.kind==='referral'&&referral?.source_stamp!==selected.source_stamp)} className="space-y-2">
        <legend>{ui(selected.linked_task_id?'Refresh linked task after source review':'Create a linked follow-up task')}</legend>
        {selected.is_owner && !selected.linked_task_id && <Button type="button" variant="outline" disabled={!!taskTitle || !!instructions}
          onClick={()=>{
            setConfirmed(false);
            setTaskTitle(selected.kind==='result' ? ui('Review result and confirm follow-up') : ui('Verify referral and report status'));
            setInstructions(selected.kind==='result' ? ui('Check the source, record contact and review any remaining actions.') : ui('Confirm receipt and check for outstanding reports before closure.'));
          }}>{ui('Prepare follow-up draft')}</Button>}
        <label className="block">{ui('Task title')}<input className="block w-full border bg-background p-2" maxLength={180} value={taskTitle} onChange={e=>{setTaskTitle(e.target.value);setConfirmed(false);}}/></label>
        <label className="block">{ui('Task instructions')}<textarea className="block w-full border bg-background p-2" maxLength={3000} value={instructions} onChange={e=>{setInstructions(e.target.value);setConfirmed(false);}}/></label>
        {!selected.linked_task_id&&<label className="block">{ui('Due date')}<input className="ml-2 border bg-background p-1" type="date" value={due} onChange={e=>{setDue(e.target.value);setConfirmed(false);}}/></label>}
        <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{ui('I reviewed the current source and these task instructions. Creating or refreshing a task does not complete the source workflow or share it with staff.')}</label>
        <Button disabled={!confirmed||!taskTitle.trim()} onClick={async()=>{const body={patientId:selected.patient_id,kind:selected.kind,sourceId:selected.id,sourceStamp:selected.source_stamp,title:taskTitle,instructions,dueDate:due||null,confirmed:true};const data=await client.run<{taskId:string}>(`inbox/${selected.linked_task_id?'refresh-link':'link-task'}`,{...body,id:selected.link_id ?? mutation(body)});if(data){await readTask(data.taskId);setSelected({...selected,linked_task_id:data.taskId,link_id:data.taskId,source_changed:false});setConfirmed(false);setPage(null);}}}>{ui('Save linked task')}</Button>
      </fieldset>}
    </section>}
    <details className="rounded border p-3 space-y-2"><summary>{ui('Away dates and backup colleague')}</summary><p>{ui('Coverage records a preferred backup, not a transfer of chart access. Reassign each shared task explicitly before leaving.')}</p><Button variant="outline" disabled={client.busy} onClick={()=>void coverage()}>{ui('Load coverage settings')}</Button>
      {options&&<fieldset disabled={client.busy} className="space-y-2">
        {options.coverage&&<p role="status">{coverageLabel(options.coverage.response,ui)}</p>}
        {options.coverage&&!options.coverage.enabled&&<p role="status">{ui('Away dates are cleared. No automatic reassignment occurred.')}</p>}
        <label className="block">{ui('Backup colleague')}<select className="block border bg-background p-1" value={backup} onChange={e=>{setBackup(e.target.value);setCoverageConfirmed(false);}}><option value="">{ui('Choose an existing colleague')}</option>{options.members.map(m=><option key={`${m.practice_id}:${m.user_id}`} value={`${m.practice_id}:${m.user_id}`}>{m.practice_name} — {m.display_name}</option>)}</select></label>
        <label>{ui('Away from')}<input className="ml-2 border bg-background p-1" type="date" value={starts} onChange={e=>{setStarts(e.target.value);setCoverageConfirmed(false);}}/></label>
        <label>{ui('Away through')}<input className="ml-2 border bg-background p-1" type="date" value={ends} onChange={e=>{setEnds(e.target.value);setCoverageConfirmed(false);}}/></label>
        <label className="flex gap-2"><input type="checkbox" checked={coverageConfirmed} onChange={e=>setCoverageConfirmed(e.target.checked)}/>{ui('Request these dates from this colleague. New or changed dates require their acceptance.')}</label>
        <Button disabled={!backup||!starts||!ends||ends<starts||!coverageConfirmed} onClick={async()=>{const [practiceId,backupId]=backup.split(':');const body={practiceId,backupId,startsOn:starts,endsOn:ends,version:options.coverage?.version ?? 0,confirmed:true};const data=await client.run('inbox/save-coverage',{...body,mutationId:mutation(body)});if(data)await coverage();}}>{ui('Save away dates')}</Button>
        {options.coverage?.enabled&&<Button variant="outline" onClick={async()=>{if(!window.confirm(ui('Clear your away dates? Existing handoff assignments will not change.')))return;const body={version:options.coverage!.version,confirmed:true};const data=await client.run('inbox/clear-coverage',{...body,mutationId:mutation({clear:true,...body})});if(data)await coverage();}}>{ui('Clear away dates')}</Button>}
      </fieldset>}
    </details>
    <CoverageRequests owner={owner} onReviewSource={row=>{void choose({...row,updated_at:null,is_owner:true,needs_attention:false,needs_coverage:false});}}/>
    {client.error&&<p role="alert">{ui(client.error)}</p>}
  </details>;
}
