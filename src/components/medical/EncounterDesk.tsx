import {lazy,Suspense,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useAuth} from '@/hooks/useAuth';
import {useUnsavedWork} from '@/hooks/useUnsavedWork';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
import {unsavedWork} from '@/lib/unsavedWork';
import {setLetterHandoff} from '@/lib/letterHandoff';
import type {EncounterBoard,EncounterPack,EncounterPayload,EncounterRead,EncounterSource} from '@/lib/encounterWork';
import {EncounterCorrection} from './EncounterCorrection';
import type {PdfTemplate} from '@/lib/pdfForms';
const PracticeConfigPanel=lazy(()=>import('./PracticeConfigPanel').then(m=>({default:m.PracticeConfigPanel})));
const OriginalPdfForms=lazy(()=>import('./OriginalPdfForms').then(m=>({default:m.OriginalPdfForms})));

interface Props {patientId:string;noteId:string;disabled:boolean;signed:boolean;onInsert:(text:string)=>void;onInstructions:()=>void;onPacket:()=>void;onTasks?:()=>void;onOpenLetter?:(kind:'referral_letter'|'work_note')=>void}
const field='block w-full rounded border bg-background p-2';
export function EncounterDesk(p:Props){const {user}=useAuth();return <Desk key={`${user?.id}:${p.patientId}:${p.noteId}`} {...p}/>;}
function Desk(p:Props){
  const ui=useUiTranslation();
  const client=useWorkflowClient(`encounter:${p.patientId}:${p.noteId}`),boardClient=useWorkflowClient(`board:${p.noteId}`);
  const [data,setData]=useState<EncounterRead|null>(null),[payload,setPayload]=useState<EncounterPayload|null>(null),[dirty,setDirty]=useState(false),[confirmed,setConfirmed]=useState(false),[label,setLabel]=useState('');
  const [priorList,setPriorList]=useState<Array<{id:string;chief_complaint:string;created_at:string}>>([]),[cursor,setCursor]=useState<string|null>(null),[prior,setPrior]=useState<EncounterSource|null>(null);
  const [packs,setPacks]=useState<EncounterPack[]>([]),[board,setBoard]=useState<EncounterBoard|null>(null),[notice,setNotice]=useState(''),[insertion,setInsertion]=useState<string|null>(null),[packInsertion,setPackInsertion]=useState<string|null>(null),[showForms,setShowForms]=useState(false);
  const [templates,setTemplates]=useState<PdfTemplate[]|null>(null),[task,setTask]=useState<{agendaId:string;title:string;description:string;dueOn:string;confirmed:boolean}|null>(null);
  const taskRetry=useRef({signature:'',id:''});
  const dirtyRef=useRef(false),taskRef=useRef(task);taskRef.current=task;
  const retry=useRef({signature:'',id:''}),latest=useRef(p);latest.current=p;
  async function load(){const result=await client.run<EncounterRead>('encounter-work/read',{patientId:p.patientId,noteId:p.noteId});if(result){setData(result);setPayload(result.workspace.payload);dirtyRef.current=false;setDirty(false);setConfirmed(false);setPrior(null);setInsertion(null);setPackInsertion(null);}}
  async function refreshSource(){
    if(!data)return;
    const result=await client.run<EncounterRead>('encounter-work/read',{patientId:p.patientId,noteId:p.noteId});
    if(result){
      // Keep the edited preparation and its original concurrency version.
      // Updating a note must not force the clinician to discard an unfinished agenda.
      setData({...data,source:result.source,identity:result.identity,patientIdentityHash:result.patientIdentityHash});
      setConfirmed(false);setInsertion(null);setPackInsertion(null);
      setNotice(result.workspace.version!==data.workspace.version?ui('Another session changed the saved preparation. Your local entries are preserved; reconcile them before reloading.'):ui('Latest saved note loaded. Your preparation is preserved; review the source and confirm again before saving.'));
    }
  }
  function change(next:EncounterPayload){setPayload(next);dirtyRef.current=true;setDirty(true);setConfirmed(false);setInsertion(null);setPackInsertion(null);}
  async function save(){
    if(!data||!payload||!confirmed||latest.current.disabled)return false;
    const body={patientId:p.patientId,noteId:p.noteId,version:data.workspace.version,sourceHash:data.source.hash,payload,patientIdentityHash:data.patientIdentityHash,confirmed:true};
    const signature=JSON.stringify(body);if(retry.current.signature!==signature)retry.current={signature,id:crypto.randomUUID()};
    const result=await client.run<{version:number}>('encounter-work/save',{...body,mutationId:retry.current.id});
    if(!result)return false;
    setData({...data,workspace:{version:result.version,payload}});dirtyRef.current=false;setDirty(false);setConfirmed(false);setNotice(ui('Encounter preparation saved on the server. The clinical note has not been changed.'));return true;
  }
  useUnsavedWork(`encounter:${p.noteId}`,{dirty:()=>dirtyRef.current,save,discard:async()=>{setPayload(data?.workspace.payload??null);dirtyRef.current=false;setDirty(false);setConfirmed(false);setInsertion(null);setPackInsertion(null);},abandon:()=>{client.invalidate();dirtyRef.current=false;setDirty(false);}});
  useUnsavedWork(`encounter-task:${p.noteId}`,{dirty:()=>taskRef.current!==null,save:async()=>false,discard:async()=>{taskRef.current=null;setTask(null);},abandon:()=>{taskRef.current=null;setTask(null);}});
  async function listPrior(next?:string){const result=await client.run<{items:typeof priorList;nextCursor:string|null}>('encounter-work/prior-list',{patientId:p.patientId,noteId:p.noteId,...(next?{cursor:next}:{})});if(result){setPriorList(rows=>next?[...rows,...result.items]:result.items);setCursor(result.nextCursor);}}
  async function openPrior(priorId:string){setPrior(null);const result=await client.run<EncounterSource>('encounter-work/prior-read',{patientId:p.patientId,noteId:p.noteId,priorId});if(result&&payload){setPrior(result);change({...payload,followup:{...payload.followup,priorId,priorHash:result.hash}});}}
  async function refreshBoard(){setBoard(null);const result=await boardClient.run<EncounterBoard>('encounter-work/board',{patientId:p.patientId,noteId:p.noteId});if(result)setBoard(result);}
  async function previewInsertion(apply=false){
    if(!data||!payload||dirty||p.disabled)return;
    const result=await client.run<{text:string}>('encounter-work/insert-followup',{patientId:p.patientId,noteId:p.noteId,version:data.workspace.version,sourceHash:data.source.hash,payload,patientIdentityHash:data.patientIdentityHash,confirmed:true,mutationId:crypto.randomUUID()});
    if(result&&!latest.current.disabled&&!latest.current.signed){if(apply&&result.text===insertion){p.onInsert(result.text);setInsertion(null);}else setInsertion(result.text);}
  }
  async function selectPack(item:EncounterPack){
    const result=await client.run<EncounterPack>('practice-config/encounter-pack',{id:item.id,version:item.version});
    if(result&&payload){setPacks(rows=>rows.map(r=>r.id===result.id?result:r));change({...payload,pack:{id:result.id,version:result.version}});}
  }
  async function previewPack(apply=false){
    if(!data||!payload||dirty||p.disabled||p.signed)return;
    const result=await client.run<{text:string}>('encounter-work/insert-pack',{patientId:p.patientId,noteId:p.noteId,version:data.workspace.version,sourceHash:data.source.hash,payload,patientIdentityHash:data.patientIdentityHash,confirmed:true,mutationId:crypto.randomUUID()});
    if(result&&!latest.current.disabled&&!latest.current.signed){if(apply&&result.text===packInsertion){p.onInsert(result.text);setPackInsertion(null);}else setPackInsertion(result.text);}
  }
  async function createTask(){
    if(!task?.confirmed||!data||dirtyRef.current||latest.current.disabled)return;
    const body={patientId:p.patientId,noteId:p.noteId,version:data.workspace.version,agendaId:task.agendaId,title:task.title,description:task.description,dueOn:task.dueOn,patientIdentityHash:data.patientIdentityHash,confirmed:true};
    const signature=JSON.stringify(body);if(taskRetry.current.signature!==signature)taskRetry.current={signature,id:crypto.randomUUID()};
    const result=await client.run<{taskId:string;existing:boolean}>('encounter-work/agenda-task',{...body,mutationId:taskRetry.current.id});
    if(result){taskRef.current=null;setTask(null);setNotice(result.existing?ui('A task is already linked to this concern. Open Tasks to review it.'):ui('One pending task created. The concern remains open; task completion is separate.'));void refreshBoard();}
  }
  const pack=packs.find(v=>v.id===payload?.pack?.id&&v.version===payload.pack.version);
  return <section className="rounded border p-4 space-y-3 break-words [&_button]:max-w-full [&_button]:whitespace-normal [&_button]:h-auto [&_button]:min-h-10" aria-label={ui('Encounter follow-through')}>
    <h2 className="font-semibold">{ui('Encounter follow-through')}</h2>
    <p className="text-sm">{ui('Preparation is separate from the signed record. Save note edits before using source-linked actions.')}</p>
    <Button variant="outline" disabled={client.busy||p.disabled} onClick={()=>void unsavedWork.request(load)}>{data?ui('Reload saved encounter preparation'):ui('Open encounter preparation')}</Button>
    {p.disabled&&<p role="alert">{ui('Save or discard note edits first. These tools use the saved source.')}</p>}
    {data&&payload&&<>
      <p className="font-medium" translate="no">{data.identity.first_name} {data.identity.last_name} · {data.identity.date_of_birth??ui('Birth date not recorded')}</p>
      <details><summary>{ui('Review latest saved source without discarding preparation')}</summary>
        <Button variant="outline" disabled={client.busy||p.disabled} onClick={()=>void refreshSource()}>{ui('Refresh source, keep my preparation')}</Button>
        <pre className="whitespace-pre-wrap break-words">{data.source.note.notes}</pre>{data.source.addenda.map(a=><p key={a.id}>{a.body}</p>)}
      </details>
      <fieldset disabled={client.busy||p.disabled} className="space-y-3">
        <details open><summary>{ui('Visit agenda and unfinished concerns')}</summary>
          <div className="flex gap-2"><input className={field} aria-label={ui('New agenda concern')} maxLength={180} value={label} onChange={e=>setLabel(e.target.value)}/><Button variant="outline" disabled={!label.trim()||payload.agenda.length>=20} onClick={()=>{change({...payload,agenda:[...payload.agenda,{id:crypto.randomUUID(),label:label.trim(),state:'open',outcome:''}]});setLabel('');}}>{ui('Add concern')}</Button></div>
          {payload.agenda.map((a,index)=><article key={a.id} className="rounded border p-3 my-2 space-y-2"><h4>{a.label}</h4>
            <label>{ui('Concern status')}<select className={field} value={a.state} onChange={e=>change({...payload,agenda:payload.agenda.map((r,i)=>i===index?{...r,state:e.target.value as typeof a.state}:r)})}><option value="open">{ui('Open')}</option><option value="discussed">{ui('Discussed')}</option><option value="deferred">{ui('Deferred')}</option><option value="follow-up">{ui('Follow-up needed')}</option></select></label>
            <label>{ui('Outcome, deferral reason or next step')}<textarea className={field} maxLength={3000} value={a.outcome} onChange={e=>change({...payload,agenda:payload.agenda.map((r,i)=>i===index?{...r,outcome:e.target.value}:r)})}/></label>
            {(a.state==='deferred'||a.state==='follow-up')&&<Button variant="outline" disabled={dirty||task!==null||!a.outcome.trim()} onClick={()=>setTask({agendaId:a.id,title:a.label,description:a.outcome,dueOn:'',confirmed:false})}>{ui('Prepare follow-up task')}</Button>}
            <Button variant="ghost" onClick={()=>change({...payload,agenda:payload.agenda.filter(r=>r.id!==a.id)})}>{ui('Remove concern')}</Button>
          </article>)}
          <p>{ui('Nothing is automatically marked discussed. Future tasks do not need to be completed to finish documenting this visit.')}</p>
          {task&&<div className="rounded border p-3 space-y-2"><h4>{ui('Review pending follow-up task')}</h4>
            <label>{ui('Task title')}<input className={field} maxLength={180} value={task.title} onChange={e=>setTask({...task,title:e.target.value,confirmed:false})}/></label>
            <label>{ui('Task instructions')}<textarea className={field} maxLength={3000} value={task.description} onChange={e=>setTask({...task,description:e.target.value,confirmed:false})}/></label>
            <label>{ui('Clinician-selected due date')}<input type="date" className={field} value={task.dueOn} onChange={e=>setTask({...task,dueOn:e.target.value,confirmed:false})}/></label>
            <label><input type="checkbox" checked={task.confirmed} onChange={e=>setTask({...task,confirmed:e.target.checked})}/> {ui('I reviewed the patient, instructions and date. This creates a pending task, not completed care.')}</label>
            <p>{ui('Use Create pending task to save this reviewed action; navigation’s Save option does not create tasks.')}</p>
            <Button disabled={!task.confirmed||dirty||!task.title.trim()||!task.description.trim()||!task.dueOn} onClick={()=>void createTask()}>{ui('Create pending task')}</Button><Button variant="outline" onClick={()=>{taskRef.current=null;setTask(null);}}>{ui('Cancel task preparation')}</Button>
          </div>}
        </details>
        <details><summary>{ui('Follow-up visit mode')}</summary>
          <Button variant="outline" onClick={()=>void listPrior()}>{ui('Choose an earlier signed note')}</Button>
          {priorList.map(n=><Button key={n.id} variant="ghost" onClick={()=>void openPrior(n.id)}>{n.created_at.slice(0,10)} · {n.chief_complaint||ui('Signed note')}</Button>)}
          {cursor&&<Button variant="outline" onClick={()=>void listPrior(cursor)}>{ui('More prior notes')}</Button>}
          {payload.followup.priorId&&!prior&&<p>{ui('Historical source linked. Reopen it to review its current text and addenda.')}</p>}
          {prior&&<aside className="rounded bg-muted p-3"><h4>{ui('Historical record — not today’s findings')}</h4><pre className="whitespace-pre-wrap break-words">{prior.note.notes}</pre>{prior.addenda.map(a=><p key={a.id}>{a.body}</p>)}</aside>}
          <div className="grid gap-3 md:grid-cols-3">
            <label>{ui('What happened since')}<textarea className={field} maxLength={3000} value={payload.followup.since} onChange={e=>change({...payload,followup:{...payload.followup,since:e.target.value}})}/></label>
            <label>{ui('Today’s findings')}<textarea className={field} maxLength={3000} value={payload.followup.findings} onChange={e=>change({...payload,followup:{...payload.followup,findings:e.target.value}})}/></label>
            <label>{ui('Next steps')}<textarea className={field} maxLength={3000} value={payload.followup.next} onChange={e=>change({...payload,followup:{...payload.followup,next:e.target.value}})}/></label>
          </div>
          <Button variant="outline" onClick={()=>{setPrior(null);change({...payload,followup:{...payload.followup,priorId:null,priorHash:null}});}}>{ui('Clear prior reference')}</Button>
          <Button variant="outline" disabled={dirty||p.signed||!payload.followup.priorId} onClick={()=>void previewInsertion()}>{ui('Preview insertion into unsigned note')}</Button>
          {insertion&&<div><pre className="whitespace-pre-wrap break-words">{insertion}</pre><Button disabled={p.signed||p.disabled} onClick={()=>void previewInsertion(true)}>{ui('Append reviewed follow-up text')}</Button></div>}
        </details>
        <details><summary>{ui('Clinic specialty pack')}</summary>
          <p>{ui('Current clinician-attested packs are listed (up to 100). Linked form qualifications are rechecked when selecting, saving and inserting. These are clinic-authored preparations, not certified clinical protocols.')}</p>
          <Button variant="outline" onClick={async()=>{const result=await client.run<{items:EncounterPack[]}>('practice-config/encounter-packs',{});if(result)setPacks(result.items);}}>{ui('Load clinic-approved packs')}</Button>
          <Button variant="outline" onClick={async()=>{const result=await client.run<{items:PdfTemplate[]}>('pdf/list',{});if(result)setTemplates(result.items);}}>{ui('Configure specialty packs')}</Button>
          {templates&&<Suspense fallback={<p>{ui('Loading pack configuration…')}</p>}><PracticeConfigPanel templates={templates}/></Suspense>}
          {packs.map(item=><Button key={item.id} variant="ghost" onClick={()=>void selectPack(item)}>{item.name} · v{item.version}</Button>)}
          {payload.pack&&<Button variant="outline" onClick={()=>change({...payload,pack:null})}>{ui('Clear linked pack')}</Button>}
          {pack&&<article className="space-y-2"><h4>{pack.name} · {ui('review by {date}',{date:pack.content.reviewBy})}</h4><p>{pack.content.instructions}</p>
            <h5>{ui('Intake questions')}</h5><ul>{pack.content.questions.map(q=><li key={q.key}>{q.label}</li>)}</ul>
            <h5>{ui('Note structure')}</h5><ul>{pack.content.noteSections?.map(s=><li key={s}>{s}</li>)}</ul>
            <h5>{ui('Letter checklist')}</h5><ul>{pack.content.letterChecklist?.map(s=><li key={s}>{s}</li>)}</ul>
            <p>{ui('{count} linked forms. Each still requires separate review and export.',{count:pack.content.formTemplateIds?.length??0})}</p>
            <ul>{pack.forms?.map(form=><li key={form.id}>{form.name}</li>)}</ul>
            <Button variant="outline" onClick={()=>setShowForms(true)}>{ui('Open original PDF forms for this patient')}</Button>
            <Button variant="outline" disabled={dirty||p.signed||!pack.content.noteSections?.length} onClick={()=>void previewPack()}>{ui('Preview note headings')}</Button>
            {packInsertion&&<div><pre className="whitespace-pre-wrap break-words">{packInsertion}</pre><p>{ui('Headings only — add your findings; no clinical text is inferred.')}</p><Button disabled={dirty||p.signed} onClick={()=>void previewPack(true)}>{ui('Append reviewed note headings')}</Button></div>}
            <Button variant="outline" disabled={payload.agenda.length+pack.content.questions.length>20} onClick={()=>change({...payload,agenda:[...payload.agenda,...pack.content.questions.map(q=>({id:crypto.randomUUID(),label:q.label,state:'open' as const,outcome:''}))]})}>{ui('Add questions to agenda')}</Button>
          </article>}
        </details>
        <label className="block"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> {ui('I confirmed this patient and reviewed these preparation entries.')}</label>
        <Button disabled={!dirty||!confirmed} onClick={()=>void save()}>{ui('Save encounter preparation')}</Button>
      </fieldset>
      {showForms&&<Suspense fallback={<p>{ui('Loading original forms…')}</p>}><OriginalPdfForms patientId={p.patientId}/></Suspense>}
      <EncounterCorrection key={data.source.hash} patientId={p.patientId} noteId={p.noteId} identityHash={data.patientIdentityHash} disabled={p.disabled||dirty} onApplied={()=>void refreshBoard()}/>
      <details><summary>{ui('Encounter completion board')}</summary>
        <Button variant="outline" disabled={boardClient.busy} onClick={()=>void refreshBoard()}>{ui('Refresh linked visit work')}</Button>
        <p>{ui('Only explicitly linked records are listed. An empty list is not proof that care is complete. Saved/downloaded is not sent; portal release is not read or understood.')}</p>
        {board&&<div className="space-y-2">
          <p>{board.signed?ui('Note signed'):ui('Note awaiting signing')}</p>
          <p>{ui('{count} concerns open, deferred or needing follow-up.',{count:board.agenda.filter(a=>a.state!=='discussed').length})}</p>
          {board.drafts.map(d=><div key={d.id}>{d.label} — {ui('unsigned draft')} · {d.review==='current'?ui('Correction reviewed against current source'):d.review==='changed'?ui('Source or draft changed — review again'):ui('Source correction not checked')} <Button variant="link" onClick={()=>{if(d.kind==='instructions')p.onInstructions();else if(d.letterKind){setLetterHandoff({patientId:p.patientId,kind:d.letterKind,draftId:d.id});p.onOpenLetter?.(d.letterKind);}}}>{ui('Resume draft')}</Button></div>)}
          {board.letters.map(l=><div key={l.id}>{l.title||ui('Saved letter')} — {ui('saved copy')} · {l.recipient_confirmed_at?ui('Recipient receipt confirmed'):l.provider_confirmed_at?ui('Delivery provider confirmation recorded; recipient receipt unknown'):l.sent_at?ui('Transmission recorded; recipient receipt unknown'):ui('No transmission recorded')} · {l.report_received_at?ui('Report arrived'):ui('No report arrival recorded')} · {l.acknowledged_at?ui('Report reviewed'):ui('No report review recorded')} <Button variant="link" onClick={()=>{setLetterHandoff({patientId:p.patientId,kind:l.kind,letterId:l.id});p.onOpenLetter?.(l.kind);}}>{ui('Open saved copy')}</Button></div>)}
          {board.instructions.map(i=><div key={i.id}>{i.title} — {i.reviewed?ui('Reviewed'):ui('Needs review')} · {i.released_to_patient?ui('Released in portal'):ui('Not released')} <Button variant="link" onClick={p.onInstructions}>{ui('Open instructions')}</Button></div>)}
          {board.packets.map(v=><p key={v.id}>{ui('Visit packet: {status} · {count} recorded download requests (not delivery receipts)',{status:v.status,count:v.download_count})}</p>)}
          {board.tasks.map(t=><p key={t.id}>{ui('Linked task: {title}',{title:t.title})} · {t.status} · {t.due_date!=null?ui('due {date}',{date:t.due_date.slice(0,10)}):ui('due not recorded')}</p>)}
          {p.onTasks&&<Button variant="outline" onClick={p.onTasks}>{ui('Open tasks to review or complete')}</Button>}
          <Button variant="outline" onClick={p.onPacket}>{ui('Open visit packet and export history')}</Button>
          {board.limited&&<p role="alert">{ui('More linked records remain. This board shows at most 100 in each category.')}</p>}
        </div>}
        {boardClient.error&&<p role="alert"><span lang="en">{boardClient.error}</span> {ui('Status is unknown, not complete.')}</p>}
      </details>
    </>}
    {notice&&<p role="status">{notice}</p>}{client.error&&<p role="alert" lang="en">{client.error}</p>}
  </section>;
}
