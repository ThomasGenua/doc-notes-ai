import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Button } from '@/components/ui/button';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import {ReportCatalog,type ReportOption} from './ReportCatalog';
import {ResultNextActions} from './ResultNextActions';
import {ResultCallback} from './ResultCallback';
import {unsavedWork} from '@/lib/unsavedWork';
import {useUnsavedWork} from '@/hooks/useUnsavedWork';
interface Item { id: string; patient_id: string; title: string; state: string; plan: string; communication: string; due_date: string | null; version: number; overdue?: boolean; first_name?: string; last_name?: string }
interface Source { title: string; hash: string; content: string; existingId?: string | null }
interface Detail { item: Item; source: Source; sourceCurrent: boolean; events: Array<{ state: string; version: number; created_at: string; details: { plan?: string; communication?: string } }> }
const labels: Record<string, string> = { received: 'Received — review needed', reviewed: 'Reviewed — communication needed', communicated: 'Communication recorded', follow_up: 'Follow-up open', completed: 'Completed' };
export function ResultFollowthroughPanel({ patientId, initialId, initialSource, onClose, showLinkedTask=true, singleSource=false }: { patientId?: string; initialId?: string; initialSource?: ReportOption; onClose?: () => void; singleSource?:boolean; showLinkedTask?:boolean }) {
  const ui=useUiTranslation();
  const client = useWorkflowClient(patientId ?? 'my-results'), [page, setPage] = useState<{ items: Item[]; nextCursor: string | null; scope: string } | null>(null), [openOnly, setOpenOnly] = useState(true), [detail, setDetail] = useState<Detail | null>(null);
  const [report,setReport]=useState<ReportOption|null>(null), [source, setSource] = useState<{ kind: 'lab'|'document'; id: string; value: Source } | null>(null);
  const [plan, setPlan] = useState(''), [communication, setCommunication] = useState(''), [due, setDue] = useState(''), [confirmed, setConfirmed] = useState(false), [notice, setNotice] = useState('');
  const context = singleSource ? { fromReview: true } : {};
  const savedFields = useRef({ plan: '', communication: '', due: '' });
  const retry = useRef<{ signature: string; id: string } | null>(null), startId = useRef(crypto.randomUUID());
  function mutation(body: unknown) { const signature = JSON.stringify(body); if (retry.current?.signature !== signature) retry.current = { signature, id: crypto.randomUUID() }; return retry.current.id; }
  async function load(cursor?: string) { setPage(null); const data = await client.run<typeof page>('results/list', { ...(patientId ? { patientId } : {}), ...(cursor ? { cursor } : {}), openOnly }); if (data) setPage(data); }
  async function read(item: Pick<Item,'id'|'patient_id'>) { if(unsavedWork.hasDirty()&&!await unsavedWork.request(()=>{}))return;setDetail(null); setConfirmed(false); const data = await client.run<Detail>('results/read', { ...context, patientId: item.patient_id, id: item.id }); if (data) { const fields={plan:data.item.plan,communication:data.item.communication,due:data.item.due_date?.slice(0, 10)??''};savedFields.current=fields;setDetail(data);setPlan(fields.plan);setCommunication(fields.communication);setDue(fields.due); } }
  useUnsavedWork(`result-followthrough:${patientId??'all'}`,{
    dirty:()=>plan!==savedFields.current.plan||communication!==savedFields.current.communication||due!==savedFields.current.due,
    save:async()=>{client.setError('Record the confirmed workflow step before leaving, or discard these unsaved changes.');return false;},
    // The controller checks for new edits immediately after discard resolves.
    discard: async () => {
      flushSync(() => {
        setPlan(savedFields.current.plan);
        setCommunication(savedFields.current.communication);
        setDue(savedFields.current.due);
        setConfirmed(false);
      });
    },
  });
  async function loadSource(selection: ReportOption) {
    if (!patientId) return;
    if (unsavedWork.hasDirty() && !await unsavedWork.request(() => {})) return;
    setReport(selection); setDetail(null); setSource(null); setConfirmed(false);
    const value = await client.run<Source>('results/source', { ...context, patientId, kind: selection.kind, sourceId: selection.id });
    if (!value) return;
    if (value.existingId) { await read({ id: value.existingId, patient_id: patientId }); return; }
    setSource({ kind: selection.kind, id: selection.id, value });
    startId.current = crypto.randomUUID();
  }
  async function startTracking() {
    if (!patientId || !source) return;
    const body = { ...context, id: startId.current, patientId, version: 0, kind: source.kind, sourceId: source.id, sourceHash: source.value.hash, confirmed };
    const data = await client.run<{ item: Item }>('results/start', { ...body, mutationId: mutation(body) });
    if (data) { setSource(null); setConfirmed(false); setNotice('Result added as received. Clinical review is still required.'); await read(data.item); }
  }
  useEffect(()=>{if(initialId&&patientId)void read({id:initialId,patient_id:patientId});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[initialId,patientId]);
  useEffect(()=>{if(initialSource)void loadSource(initialSource);
  // The keyed source identity controls this one-time initial load.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[initialSource?.id,initialSource?.kind,patientId]);
  async function change(state: string, reopen = false) {
    if (!detail) return;
    const body = { ...context, patientId: detail.item.patient_id, id: detail.item.id, version: detail.item.version, sourceHash: detail.source.hash, state, plan, communication, dueDate: due || null, confirmed };
    const data = await client.run<{ item: Item }>(`results/${reopen ? 'reopen' : 'advance'}`, { ...body, mutationId: mutation({ reopen, ...body }) });
    if (data) { savedFields.current={plan,communication,due};setConfirmed(false); setNotice('Workflow status saved. This did not send a message, place an order or contact a patient.'); await read(data.item); }
  }
  const sourceConfirmation = source && <>
    <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded bg-muted p-3 text-sm">{source.value.content}</pre>
    <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />{ui("This source belongs to this patient and I want to track its follow-up.")}</label>
    <Button disabled={!confirmed || client.busy} onClick={() => void startTracking()}>{ui("Add result to worklist")}</Button>
  </>;
  return <section className="space-y-4" aria-label={ui("Results follow-up")}>
    <p>{ui("Track review, communication and follow-up for results explicitly added here. You remain the accountable clinician. This is not a complete results feed from the clinic’s EMR.")}</p>
    {onClose && <Button type="button" variant="outline" disabled={client.busy} onClick={() => void unsavedWork.request(onClose)}>{ui("Close result follow-up")}</Button>}
    {!singleSource && <>
    <label><input type="checkbox" checked={openOnly} disabled={client.busy} onChange={e => { setOpenOnly(e.target.checked); setPage(null); }} /> {ui("Show unfinished results only")}</label>
    <Button variant="outline" disabled={client.busy} onClick={() => void load()}>{ui("Refresh result worklist")}</Button>
    {page && <div className="space-y-2"><p className="text-sm">{ui(page.scope)}</p>{!page.items.length && <p>{ui("No tracked results on this page.")}</p>}{page.items.map(item => <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-3"><div><p>{item.first_name} {item.last_name} · {item.title}</p><p>{ui(labels[item.state])}{item.due_date ? ` · ${ui('Due {date}',{date:item.due_date})}` : ''}{item.overdue ? ` · ${ui('Overdue')}` : ''}</p></div><Button variant="outline" disabled={client.busy} onClick={() => void read(item)}>{ui("Open workflow")}</Button></div>)}{page.nextCursor && <Button variant="outline" disabled={client.busy} onClick={() => void load(page.nextCursor!)}>{ui("Next 20 tracked results")}</Button>}</div>}
    </>}
    {patientId && initialSource && !detail && <fieldset disabled={client.busy} className="space-y-3 rounded border p-3">
      <legend className="font-medium">{ui("Track follow-up for {title}",{title:report?.label??initialSource.label})}</legend>
      {client.busy && !source && <p role="status">{ui("Opening current result…")}</p>}
      {sourceConfirmation}
    </fieldset>}
    {patientId && !initialSource && <details className="rounded border p-3"><summary className="cursor-pointer font-medium">{ui("Track another result for this patient")}</summary><fieldset disabled={client.busy} className="space-y-3 pt-3">
      <ReportCatalog patientId={patientId} disabled={client.busy} onChange={value=>{setReport(value);setSource(null);setConfirmed(false);}}/>
      <Button disabled={!report || client.busy} onClick={() => report && void loadSource(report)}>{ui("Open current result before tracking")}</Button>
      {sourceConfirmation}
    </fieldset></details>}
    {detail && <fieldset className="space-y-3 rounded border p-4" disabled={client.busy}><legend className="font-semibold">{detail.item.title} · {ui(labels[detail.item.state])}</legend>
      {!detail.sourceCurrent && <p role="alert">{ui("The result changed since this workflow started. Restart its review before recording further actions.")}</p>}
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded bg-muted p-3 text-sm">{detail.source.content}</pre>
      <label className="block">{ui("Communication record (method, date and outcome; or reason communication was inappropriate)")}<textarea className="block w-full rounded border bg-background p-2" maxLength={2000} value={communication} onChange={e => { setCommunication(e.target.value); setConfirmed(false); }} /></label>
      <label className="block">{ui("Follow-up plan or completion outcome")}<textarea className="block w-full rounded border bg-background p-2" maxLength={3000} value={plan} onChange={e => { setPlan(e.target.value); setConfirmed(false); }} /></label>
      <label className="block">{ui("Follow-up due date")}<input className="block rounded border bg-background p-2" type="date" value={due} onChange={e => { setDue(e.target.value); setConfirmed(false); }} /></label>
      <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />{ui("I confirm the selected next step reflects work actually performed. Recording a status does not perform that work.")}</label>
      <div className="flex flex-wrap gap-2">
        {detail.sourceCurrent && detail.item.state === 'received' && <Button disabled={!confirmed} onClick={() => void change('reviewed')}>{ui("Record clinician review")}</Button>}
        {detail.sourceCurrent && detail.item.state === 'reviewed' && <Button disabled={!confirmed || !communication.trim()} onClick={() => void change('communicated')}>{ui("Record communication outcome")}</Button>}
        {detail.sourceCurrent && ['communicated','follow_up'].includes(detail.item.state) && <><Button disabled={!confirmed || !due || !plan.trim()} onClick={() => void change('follow_up')}>{ui("Save follow-up plan")}</Button><Button disabled={!confirmed || !plan.trim()} onClick={() => void change('completed')}>{ui("Record completion")}</Button></>}
        <Button variant="outline" disabled={!confirmed} onClick={() => void change('received', true)}>{ui("Restart review of current result")}</Button>
      </div>
      <details><summary>{ui("Recorded history (latest 100 events)")}</summary>{detail.events.map(event => <div key={event.version} className="border-t py-2"><p>{new Date(event.created_at).toLocaleString()} · {ui(labels[event.state])} {ui("· version")} {event.version}</p><p className="whitespace-pre-wrap">{event.details.communication}</p><p className="whitespace-pre-wrap">{event.details.plan}</p></div>)}</details>
    </fieldset>}
    {!singleSource&&detail&&<ResultCallback key={detail.item.patient_id+detail.item.id} id={detail.item.id} patientId={detail.item.patient_id}/>}
    {!singleSource&&detail&&<ResultNextActions key={detail.item.id} id={detail.item.id} patientId={detail.item.patient_id} showLinkedTask={showLinkedTask}/>}
    {client.error && <p role="alert">{ui(client.error)}</p>}{notice && <p role="status">{ui(notice)}</p>}
  </section>;
}
