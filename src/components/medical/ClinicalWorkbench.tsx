import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useUnsavedWork } from '@/hooks/useUnsavedWork';
import { unsavedWork } from '@/lib/unsavedWork';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import type { CareSource } from '@/lib/careCases';
import { emptyWorkbench, linkWorkbenchSource, reviewColumns, type LibraryItem, type ReviewRow, type WorkbenchPayload, type WorkbenchRead } from '@/lib/clinicalWorkbench';
import { WorkbenchLibrary } from './WorkbenchLibrary';
import { WorkbenchConsultInbox } from './WorkbenchConsultInbox';
import { WorkbenchSuggestions } from './WorkbenchSuggestions';
import { WorkbenchReconcile } from './WorkbenchReconcile';
const TranslatedInstructionsButton=lazy(()=>import('./TranslatedInstructionsButton').then(m=>({default:m.TranslatedInstructionsButton})));
import type { WorkbenchEditorSeed } from '@/lib/clinicalWorkbench';
const input='block w-full rounded border bg-background p-2';
interface Context {patient:{first_name:string;last_name:string;date_of_birth:string|null};patientIdentityHash:string;items:Pick<CareSource,'id'|'kind'|'label'|'date'>[];nextCursor:{id:string;kind:CareSource['kind']}|null}
interface Member {practice_id:string;user_id:string;display_name:string;member_role:string}
interface Props {patientId:string;initialId?:string;onOpenDraft?:(seed:WorkbenchEditorSeed)=>void}
export function ClinicalWorkbench(props:Props) {
  const {user}=useAuth();return <WorkbenchEditor key={`${user?.id}:${props.patientId}:${props.initialId??''}`} {...props}/>;
}
function WorkbenchEditor({patientId,initialId,onOpenDraft}:Props) {
  const {user}=useAuth();
  const [instructionSeed,setInstructionSeed]=useState<WorkbenchEditorSeed|null>(null);
  const ui=useUiTranslation(),client=useWorkflowClient(`workbench:${patientId}`);
  const [list,setList]=useState<{items:{id:string;title:string;version:number}[];nextCursor:string|null}>({items:[],nextCursor:null});
  const [context,setContext]=useState<Context|null>(null),[members,setMembers]=useState<Member[]>([]),[recordId,setRecordId]=useState(''),[title,setTitle]=useState(''),[payload,setPayload]=useState<WorkbenchPayload>(emptyWorkbench),[read,setRead]=useState<WorkbenchRead|null>(null);
  const [query,setQuery]=useState(''),[opened,setOpened]=useState<CareSource|null>(null),[sourceConfirmed,setSourceConfirmed]=useState(false),[confirmed,setConfirmed]=useState(false),[dirtyState,setDirtyState]=useState(false),[notice,setNotice]=useState('');
  const [library,setLibrary]=useState<LibraryItem[]>([]),[member,setMember]=useState(''),[shareRows,setShareRows]=useState<string[]>([]),[shareConfirmed,setShareConfirmed]=useState(false);
  const [history,setHistory]=useState<{version:number;operation:string;created_at:string;snapshot:unknown}[]>([]),[historyBefore,setHistoryBefore]=useState<number|null>(null);
  const dirty=useRef(false),retry=useRef({signature:'',id:''}),shareRetry=useRef({signature:'',id:''});
  function changed(next:WorkbenchPayload){setPayload(next);dirty.current=true;setDirtyState(true);setConfirmed(false);setShareConfirmed(false);setNotice('');}
  async function loadList(cursor?:string){const data=await client.run<typeof list>('workbench/list',{patientId,...(cursor?{cursor}:{})});if(data)setList(data);}
  async function sourceContext(next?:Context['nextCursor']){setOpened(null);setSourceConfirmed(false);setConfirmed(false);setShareConfirmed(false);const data=await client.run<Context>('care-cases/context',{patientId,query,...(next?{cursor:next}:{})});if(data)setContext(data);}
  async function reload(id=recordId){setRecordId(id);setRead(null);setPayload(emptyWorkbench());setTitle('');setLibrary([]);setHistory([]);setHistoryBefore(null);setOpened(null);setShareConfirmed(false);
    const data=await client.run<WorkbenchRead>('workbench/read',{patientId,id});
    if(!data)return false;setRead(data);
    if(!data.item){setPayload(emptyWorkbench());setTitle('');setLibrary([]);return false;}
    setRecordId(id);setPayload(data.item.payload);setTitle(data.item.title);setLibrary(data.library);dirty.current=false;setDirtyState(false);setConfirmed(false);return true;
  }
  async function start(id?:string){setRead(null);setPayload(emptyWorkbench());setTitle('');setRecordId('');setLibrary([]);setHistory([]);setHistoryBefore(null);setShareRows([]);setShareConfirmed(false);setNotice('');setOpened(null);setContext(null);setMembers([]);
    const current=await client.run<Context>('care-cases/context',{patientId});if(!current)return;setContext(current);
    const practice=await client.run<{members:Member[]}>('practice-work/context',{patientId});if(practice)setMembers(practice.members.filter(m=>['owner','admin','provider'].includes(m.member_role)));
    if(id)await reload(id);else{setRecordId(crypto.randomUUID());dirty.current=false;setDirtyState(false);setConfirmed(false);}
  }
  async function save(){if(!recordId||!context||!confirmed)return false;
    const body={id:recordId,patientId,version:read?.item?.version??0,patientIdentityHash:context.patientIdentityHash,title,payload:{...payload,questions:payload.questions.map(q=>q.trim()).filter(Boolean)},confirmed:true};
    const signature=JSON.stringify(body);if(retry.current.signature!==signature)retry.current={signature,id:crypto.randomUUID()};
    const data=await client.run('workbench/save',{...body,mutationId:retry.current.id});if(!data)return false;
    dirty.current=false;setDirtyState(false);await reload();setNotice(ui('Workbench saved. No clinical action was sent or filed.'));return true;
  }
  const startRef=useRef(start);startRef.current=start;
  useEffect(()=>{if(initialId)void startRef.current(initialId);},[initialId]);
  useUnsavedWork(`workbench:${patientId}`,{dirty:()=>dirty.current,save,discard:async()=>{
    dirty.current=false;setDirtyState(false);setPayload(read?.item?.payload??emptyWorkbench());setTitle(read?.item?.title??'');setLibrary(read?.library??[]);setConfirmed(false);setShareConfirmed(false);setOpened(null);
  },abandon:()=>{dirty.current=false;client.invalidate();}});
  const safe=Boolean(read?.item)&&!dirtyState&&!read?.stale.length&&!read?.unavailable;
  async function action(operation:string,extra:Record<string,unknown>){if(!safe||!context)return;
    if(!window.confirm(ui('I reviewed this exact saved version and patient identity. Continue?')))return;
    const data=await client.run('workbench/'+operation,{id:recordId,patientId,version:read!.item!.version,patientIdentityHash:context.patientIdentityHash,mutationId:crypto.randomUUID(),confirmed:true,...extra});if(data)await reload();
  }
  function linkLibrary(item:LibraryItem){if(client.busy)return;setLibrary([...library.filter(l=>l.id!==item.id),item]);changed({...payload,library:[...payload.library.filter(l=>l.id!==item.id),{id:item.id,hash:item.hash}],recipeId:item.kind==='recipe'?item.id:payload.recipeId});}
  function updateRow(id:string,patch:Partial<ReviewRow>){changed({...payload,rows:payload.rows.map(r=>r.id===id?{...r,...patch}:r)});}
  function addRow(){if(!opened||!payload.sources.some(s=>s.id===opened.id))return;changed({...payload,rows:[...payload.rows,{id:crypto.randomUUID(),date:null,problem:'',treatment:'',response:'',recommendation:'',question:'',conflict:false,sourceId:opened.id,quote:''}]});}
  return <section className="min-w-0 max-w-full space-y-4 break-words" aria-label={ui('Clinical workbench')}>
    <h3 className="text-lg font-semibold">{ui('Clinical workbench')}</h3><p>{ui('Selected sources only. Missing information is not a negative finding. Nothing here signs, prescribes, sends or files in an EMR.')}</p>
    <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={client.busy} onClick={()=>void loadList()}>{ui('Load workbenches')}</Button><Button disabled={client.busy} onClick={()=>void unsavedWork.request(()=>void start())}>{ui('New workbench')}</Button></div>
    {list.items.map(w=><Button key={w.id} variant="outline" disabled={client.busy} onClick={()=>void unsavedWork.request(()=>void start(w.id))}><span translate="no">{w.title}</span> · v{w.version}</Button>)}
    {list.nextCursor&&<Button disabled={client.busy} onClick={()=>void loadList(list.nextCursor!)}>{ui('Next page')}</Button>}
    {read?.unavailable&&<p role="alert">{ui('A source is unavailable. Copied content and history are withheld.')}</p>}
    {recordId&&context&&read&&(read.unavailable||read.stale.length>0)&&<fieldset disabled={dirtyState||client.busy}><WorkbenchReconcile key={`${recordId}:${read.item?.version??'unavailable'}`} id={recordId} patientId={patientId} identityHash={context.patientIdentityHash} onDone={()=>void reload()}/></fieldset>}
    {recordId&&context&&!read?.unavailable&&<>
      <p translate="no">{context.patient.first_name} {context.patient.last_name} · {context.patient.date_of_birth}</p>
      <fieldset disabled={client.busy} className="min-w-0 space-y-3"><legend className="sr-only">{ui('Workbench preparation')}</legend>
        <label>{ui('Workspace title')}<input className={input} value={title} maxLength={180} onChange={e=>{setTitle(e.target.value);changed(payload);}}/></label>
        {!!read?.stale.length&&<p role="alert">{ui('Sources changed. Reopen sources and review all affected content before approval.')}</p>}
        <details open className="rounded border p-3"><summary>{ui('Review table')}</summary>
          <label>{ui('Search record names')}<input className={input} value={query} onChange={e=>setQuery(e.target.value)}/></label><Button variant="outline" onClick={()=>void sourceContext()}>{ui('Search')}</Button>
          {context.items.map(s=><div key={s.id} className="flex gap-2 p-1"><span translate="no">{s.label} · {s.date}</span><Button variant="outline" onClick={async()=>{setOpened(null);setSourceConfirmed(false);const data=await client.run<{source:CareSource}>('care-cases/source',{patientId,id:s.id,kind:s.kind});if(data)setOpened(data.source);}}>{ui('Open source')}</Button></div>)}
          {context.nextCursor&&<Button variant="outline" onClick={()=>void sourceContext(context.nextCursor)}>{ui('Next page')}</Button>}
          {opened&&<div className="space-y-2 border p-2"><h4 translate="no">{opened.label}</h4><pre className="max-h-72 overflow-auto whitespace-pre-wrap" translate="no">{opened.content}</pre>
            <label className="block"><input type="checkbox" checked={sourceConfirmed} onChange={e=>setSourceConfirmed(e.target.checked)}/> {ui('I opened this record and checked its relevance to this patient.')}</label>
            <Button variant="outline" disabled={!sourceConfirmed} onClick={()=>{changed(linkWorkbenchSource(payload,opened));setSourceConfirmed(false);}}>{ui('Link or refresh reviewed source')}</Button>
            <Button variant="outline" disabled={payload.rows.length>=60||!payload.sources.some(s=>s.id===opened.id&&s.hash===opened.hash)} onClick={addRow}>{ui('Add review row')}</Button>
          </div>}
          <p>{ui('Each row needs an exact source passage. Leave undocumented fields blank; contradictions remain visible.')}</p>
          <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th>{ui('Date')}</th>{reviewColumns.map(([key,label])=><th key={key}>{ui(label)}</th>)}<th>{ui('Exact passage')}</th><th>{ui('Conflict flagged')}</th></tr></thead><tbody>
            {payload.rows.map((row,index)=><tr key={row.id} className="align-top border-t"><td><span>{index+1}</span><input aria-label={`${ui('Date')} ${index+1}`} type="date" value={row.date??''} onChange={e=>updateRow(row.id,{date:e.target.value||null})}/></td>
              {reviewColumns.map(([key,label])=><td key={key}><textarea className="min-w-36 border bg-background p-2" aria-label={`${ui(label)} ${index+1}`} value={row[key]} maxLength={2000} onChange={e=>updateRow(row.id,{[key]:e.target.value})}/></td>)}
              <td><small translate="no">{row.sourceId}</small><textarea className="min-w-48 border bg-background p-2" aria-label={`${ui('Exact passage')} ${index+1}`} value={row.quote} maxLength={2500} onChange={e=>updateRow(row.id,{quote:e.target.value})}/></td>
              <td><input aria-label={`${ui('Conflict flagged')} ${index+1}`} type="checkbox" checked={row.conflict} onChange={e=>updateRow(row.id,{conflict:e.target.checked})}/><Button variant="outline" onClick={()=>changed({...payload,rows:payload.rows.filter(r=>r.id!==row.id),documents:payload.documents.map(d=>({...d,rowIds:d.rowIds.filter(id=>id!==row.id)}))})}>{ui('Remove')}</Button></td></tr>)}
          </tbody></table></div>
          <WorkbenchSuggestions patientId={patientId} identityHash={context.patientIdentityHash} payload={payload} onChange={changed}/>
        </details>
        <details className="space-y-3 rounded border p-3"><summary>{ui('Linked drafts')}</summary>
          <p>{ui('Shared rows produce proposed changes. Apply and review each draft separately; signed records are untouched.')}</p>
          <Button variant="outline" disabled={payload.documents.length>=6} onClick={()=>changed({...payload,documents:[...payload.documents,{id:crypto.randomUUID(),kind:'note',title:'',body:'',rowIds:[]}]})}>{ui('Add linked draft')}</Button>
          {payload.documents.map((doc,index)=><article key={doc.id} className="space-y-2 rounded border p-3" aria-label={`${ui('Linked draft')} ${index+1}`}>
            <Button variant="outline" onClick={()=>changed({...payload,documents:payload.documents.filter(d=>d.id!==doc.id)})}>{ui('Remove')}</Button>
            <label>{ui('Document type')}<select value={doc.kind} onChange={e=>changed({...payload,documents:payload.documents.map(d=>d.id===doc.id?{...d,kind:e.target.value as typeof doc.kind}:d)})}>{[['note','Clinical note'],['referral','Referral'],['instructions','Patient instructions']].map(([value,label])=><option key={value} value={value}>{ui(label)}</option>)}</select></label>
            <label>{ui('Draft title')}<input className={input} value={doc.title} maxLength={180} onChange={e=>changed({...payload,documents:payload.documents.map(d=>d.id===doc.id?{...d,title:e.target.value}:d)})}/></label>
            <label>{ui('Clinician-authored draft text')}<textarea className={input} value={doc.body} maxLength={6000} onChange={e=>changed({...payload,documents:payload.documents.map(d=>d.id===doc.id?{...d,body:e.target.value}:d)})}/></label>
            {payload.rows.map((row,i)=><label key={row.id} className="block"><input type="checkbox" checked={doc.rowIds.includes(row.id)} onChange={e=>changed({...payload,documents:payload.documents.map(d=>d.id===doc.id?{...d,rowIds:e.target.checked?[...d.rowIds,row.id]:d.rowIds.filter(id=>id!==row.id)}:d)})}/> {ui('Link review row')} {i+1}</label>)}
            {!dirtyState&&read?.candidates[doc.id]&&<div className="grid gap-2 md:grid-cols-2"><div className="min-w-0"><h5>{ui('Previously applied text')}</h5><pre className="whitespace-pre-wrap break-words border p-2" translate="no">{read.item?.prepared[doc.id]?.text??'—'}</pre></div><div className="min-w-0"><h5>{ui('Proposed text')}</h5><pre className="whitespace-pre-wrap break-words border p-2" translate="no">{read.candidates[doc.id].text}</pre></div></div>}
            <p>{ui(read?.item?.approvals[doc.id]&&safe?'Draft reviewed, still unsigned':'Review required')}</p>
            <Button variant="outline" disabled={!safe||!read?.item?.approvals[doc.id]||(doc.kind!=='instructions'&&!onOpenDraft)} onClick={()=>{
              if(!user||!read?.item||!read.candidates[doc.id])return;
              const seed:WorkbenchEditorSeed={ownerId:user.id,patientId,id:recordId,version:read.item.version,documentId:doc.id,candidateHash:read.candidates[doc.id].hash,patientIdentityHash:context.patientIdentityHash,kind:doc.kind};
              void unsavedWork.request(()=>{if(doc.kind==='instructions')setInstructionSeed(seed);else onOpenDraft?.(seed);});
            }}>{ui('Open in unsigned editor')}</Button>
            <Button variant="outline" disabled={!safe} onClick={()=>void action('apply',{documentId:doc.id,candidateHash:read?.candidates[doc.id]?.hash})}>{ui('Apply proposed draft')}</Button>
            <Button variant="outline" disabled={!safe||read?.item?.prepared[doc.id]?.hash!==read?.candidates[doc.id]?.hash} onClick={()=>void action('approve',{documentId:doc.id,candidateHash:read?.candidates[doc.id]?.hash})}>{ui('Mark draft reviewed')}</Button>
            <Button variant="outline" disabled={!safe||!read?.item?.approvals[doc.id]} onClick={async()=>{const data=await client.run<{text:string}>('workbench/export-draft',{id:recordId,patientId,version:read!.item!.version,documentId:doc.id,candidateHash:read!.candidates[doc.id].hash,confirmed:true});if(data){const url=URL.createObjectURL(new Blob([data.text],{type:'text/plain;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='unsigned-workbench-draft.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}}}>{ui('Download unsigned draft')}</Button>
          </article>)}
        </details>
        <details className="space-y-3 rounded border p-3"><summary>{ui('Evidence brief')}</summary><p>{ui('External evidence is not patient-chart fact. Use permitted, clinic-approved sources and record uncertainty; this is not a treatment recommendation.')}</p>
          <label>{ui('Focused question')}<textarea className={input} value={payload.brief.question} onChange={e=>changed({...payload,brief:{...payload.brief,question:e.target.value}})}/></label>
          {library.filter(l=>l.kind==='evidence').map(item=><Button key={item.id} variant="outline" onClick={()=>changed({...payload,brief:{...payload.brief,entries:[...payload.brief.entries,{id:crypto.randomUUID(),libraryId:item.id,quote:'',summary:''}]}})}>{ui('Cite evidence')} <span translate="no">{item.name}</span></Button>)}
          {payload.brief.entries.map(entry=><fieldset key={entry.id} className="space-y-2 border p-2"><legend translate="no">{library.find(l=>l.id===entry.libraryId)?.name}</legend><p translate="no">{library.find(l=>l.id===entry.libraryId)?.content.publishedOn}</p>
            <Button variant="outline" onClick={()=>changed({...payload,brief:{...payload.brief,entries:payload.brief.entries.filter(e=>e.id!==entry.id)}})}>{ui('Remove')}</Button>
            <label>{ui('Exact evidence passage')}<textarea className={input} value={entry.quote} onChange={e=>changed({...payload,brief:{...payload.brief,entries:payload.brief.entries.map(i=>i.id===entry.id?{...i,quote:e.target.value}:i)}})}/></label>
            <label>{ui('Clinician evidence summary')}<textarea className={input} value={entry.summary} onChange={e=>changed({...payload,brief:{...payload.brief,entries:payload.brief.entries.map(i=>i.id===entry.id?{...i,summary:e.target.value}:i)}})}/></label>
          </fieldset>)}
          <label>{ui('Disagreements between sources')}<textarea className={input} value={payload.brief.disagreements} onChange={e=>changed({...payload,brief:{...payload.brief,disagreements:e.target.value}})}/></label>
          <label>{ui('Evidence limitations')}<textarea className={input} value={payload.brief.limitations} onChange={e=>changed({...payload,brief:{...payload.brief,limitations:e.target.value}})}/></label>
        </details>
        <details className="space-y-3 rounded border p-3"><summary>{ui('Preparation recipe')}</summary><p>{ui('Link an approved recipe in the library. Completion records preparation, never execution of clinical care.')}</p>
          {read?.recipeSteps.map(step=><div key={step.index}><strong>{step.step==='review'?ui('Review table'):step.step==='documents'?ui('Linked drafts'):step.step==='evidence'?ui('Evidence brief'):ui('Consultation packet')}</strong> · {step.reviewed?ui('Reviewed'):ui('Review required')}
            {step.blockers.map(b=><p key={b} lang="en">{b}</p>)}<Button variant="outline" disabled={!safe||step.blockers.length>0||step.reviewed} onClick={()=>void action('review-step',{step:step.index})}>{ui('Complete preparation step')}</Button></div>)}
        </details>
        <details className="space-y-3 rounded border p-3"><summary>{ui('Consultation packet')}</summary><p>{ui('Only selected rows, exact passages, patient identifiers and questions are shared. No chart access or notifications are granted.')}</p>
          <label>{ui('Consultation questions — one per line')}<textarea className={input} value={payload.questions.join('\n')} onChange={e=>changed({...payload,questions:e.target.value.split('\n')})}/></label>
          <label>{ui('Practice colleague')}<select value={member} onChange={e=>{setMember(e.target.value);setShareConfirmed(false);}}><option value="">{ui('Choose a colleague')}</option>{members.map(m=><option key={`${m.practice_id}:${m.user_id}`} value={`${m.practice_id}:${m.user_id}`}>{m.display_name}</option>)}</select></label>
          {payload.rows.map((row,i)=><label key={row.id} className="block"><input type="checkbox" checked={shareRows.includes(row.id)} onChange={e=>{setShareRows(e.target.checked?[...shareRows,row.id]:shareRows.filter(id=>id!==row.id));setShareConfirmed(false);}}/> {ui('Share review row')} {i+1}</label>)}
          <p>{ui('Access expires in seven days. A changed workspace requires a new share.')}</p><label className="block"><input type="checkbox" checked={shareConfirmed} onChange={e=>setShareConfirmed(e.target.checked)}/> {ui('I verified the recipient, authority to share and exact selected packet.')}</label>
          <Button disabled={!safe||!member||!shareRows.length||!shareConfirmed} onClick={async()=>{const body={workbenchId:recordId,patientId,version:read!.item!.version,patientIdentityHash:context.patientIdentityHash,recipientId:member.split(':')[1],practiceId:member.split(':')[0],rowIds:shareRows,days:7,confirmed:true};const signature=JSON.stringify(body);if(shareRetry.current.signature!==signature)shareRetry.current={signature,id:crypto.randomUUID()};const data=await client.run('workbench-consults/create',{...body,id:shareRetry.current.id});if(data){shareRetry.current={signature:'',id:''};setShareConfirmed(false);setNotice(ui('Selected packet shared. No notification was sent.'));}}}>{ui('Share selected packet')}</Button>
        </details>
        <label className="block"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> {ui('I verified patient identity, exact source passages and the proposed preparation content.')}</label>
        <Button disabled={!confirmed} onClick={()=>void save()}>{ui('Save workbench')}</Button>
        <Button variant="outline" disabled={!read?.item||dirtyState} onClick={async()=>{const data=await client.run<{history:typeof history;before:number|null;unavailable:boolean}>('workbench/history',{patientId,id:recordId,...(historyBefore?{before:historyBefore}:{})});if(data){setHistory(data.unavailable?[]:[...history,...data.history]);setHistoryBefore(data.before);if(data.unavailable)await reload();}}}>{ui('Load version history')}</Button>
      </fieldset>
      {history.map(h=><details key={h.version}><summary>v{h.version} · {h.created_at} · {h.operation}</summary>{h.snapshot===null?<p>{ui('A source is unavailable. Copied content and history are withheld.')}</p>:<pre className="overflow-auto whitespace-pre-wrap" translate="no">{JSON.stringify(h.snapshot,null,2)}</pre>}</details>)}
      <WorkbenchLibrary onLink={linkLibrary}/>
      {library.map(item=><details key={item.id}><summary translate="no">{item.name} · v{item.version}</summary><a href={item.content.sourceUrl} target="_blank" rel="noopener noreferrer">{ui('Open reference')}</a><pre className="whitespace-pre-wrap" translate="no">{item.content.body}</pre></details>)}
    </>}
    {notice&&<p role="status">{notice}</p>}{client.error&&<p role="alert" lang="en">{client.error}</p>}
    <WorkbenchConsultInbox/>
    {instructionSeed&&context&&<Suspense fallback={<p>{ui('Loading…')}</p>}><TranslatedInstructionsButton key={JSON.stringify(instructionSeed)} patientId={patientId} patientName={`${context.patient.first_name} ${context.patient.last_name}`} workbenchSeed={instructionSeed} open onOpenChange={open=>{if(!open)setInstructionSeed(null);}}/></Suspense>}
  </section>;
}
