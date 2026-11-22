import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { useUnsavedWork } from '@/hooks/useUnsavedWork';
import { unsavedWork } from '@/lib/unsavedWork';
import { careLabels, careCategories, careDecisions, renewalDecisions, emptyCarePayload, careWorksheet, measurementGroups, refreshCareSource, type CareKind, type CarePayload, type CareSource, type CareItem } from '@/lib/careCases';
import { DecisionConsultFields } from './DecisionConsultFields';
import {EapFollowupFields,initialEap,eapStateLabels} from './EapFollowupFields';
import { CareDraftSuggestions } from './CareDraftSuggestions';
import { MedicationComparisonPanel } from './MedicationComparisonPanel';
import { CareCatalog } from './CareCatalog';
import { TaskLifecycleControls, type LifecycleTask } from './TaskLifecycleControls';
import { VisitPacketPanel } from './VisitPacketPanel';
import {LongitudinalReviewFields} from './LongitudinalReviewFields';
import {emptyTreatmentResponse} from '@/lib/careCases';
interface Row { id: string; kind: CareKind; title: string; state: 'open' | 'closed'; due_on: string | null; version: number }
interface Context {
  patient: { first_name: string; last_name: string; date_of_birth: string | null };
  patientIdentityHash: string; summary: { current_medications: string[] | null; allergies: string[] | null };
  items: Pick<CareSource, 'id' | 'kind' | 'label' | 'date'>[];
  nextCursor: { kind: CareSource['kind']; id: string } | null;
}
interface Detail { item: Row & { payload: CarePayload | null }; sources: CareSource[]; stale: string[]; unavailable: boolean; tasks: (LifecycleTask & { item_id: string; source_current: boolean })[];
  history: { id: string; created_at: string; details: { version: number; state: string; title: string; payload?: CarePayload } }[]; nextCursor: string | null }
export function CareCaseWorkspace({ patientId, kind, initialId }: { patientId: string; kind?: CareKind; initialId?: string }) {
  const ui = useUiTranslation(), client = useWorkflowClient(`care-queue:${patientId}:${kind}`);
  const [page, setPage] = useState<{ items: Row[]; nextCursor: string | null } | null>(null);
  const [selected, setSelected] = useState<{ id: string; kind: CareKind } | null>(initialId ? { id: initialId, kind: kind ?? 'discharge' } : null);
  const [all, setAll] = useState(false);
  async function load(cursor?: string) { const result = await client.run<typeof page>('care-cases/list', { patientId, ...(kind ? { kind } : {}), openOnly: !all, ...(cursor ? { cursor } : {}) }); if (result) setPage(result); }
  return <section className="space-y-4">
    <h3 className="font-medium">{ui(kind ? careLabels[kind] : 'Clinical workspaces')}</h3>
    <p>{ui('These workspaces organize app records and clinician decisions. They do not prescribe, place orders, send referrals or prove external care occurred.')}</p>
    <div className="flex flex-wrap gap-3">
      <Button variant="outline" disabled={client.busy} onClick={() => void load()}>{ui('Refresh workspaces')}</Button>
      <label><input type="checkbox" checked={all} onChange={e => { setAll(e.target.checked); setPage(null); }}/>{ui('Include closed')}</label>
      {kind && <Button onClick={() => void unsavedWork.request(() => setSelected({ id: crypto.randomUUID(), kind }))}>{ui('New workspace')}</Button>}
    </div>
    {page && <><ul>{page.items.map(row => <li key={row.id} className="flex flex-wrap gap-3 border-b py-2"><span translate="no">{row.title}</span><span>{ui(row.state === 'open' ? 'Open' : 'Closed')} · {row.due_on}</span><Button variant="outline" onClick={() => void unsavedWork.request(() => setSelected({ id: row.id, kind: row.kind }))}>{ui('Open workspace')}</Button></li>)}</ul>{!page.items.length && <p>{ui('No matching work on this page.')}</p>}{page.nextCursor && <Button onClick={() => void load(page.nextCursor!)}>{ui('Next page')}</Button>}</>}
    {selected && <CareCaseEditor key={selected.id} patientId={patientId} id={selected.id} kind={selected.kind} existing={!!initialId || !!page?.items.some(r => r.id === selected.id)} onSaved={() => setPage(null)}/>}
    {client.error && <p role="alert" lang="en">{client.error}</p>}
  </section>;
}
export function CareCaseEditor({ patientId, id, kind: initialKind, existing, onSaved,drug }: { patientId: string; id: string; kind: CareKind; existing: boolean; onSaved: () => void; drug?:{din:string;product:string} }) {
  const ui = useUiTranslation(), client = useWorkflowClient(`care-editor:${patientId}:${id}`);
  const [kind, setKind] = useState(initialKind), [title, setTitle] = useState(drug?('EAP · '+drug.product).slice(0,180):''), [state, setState] = useState<'open' | 'closed'>('open'), [due, setDue] = useState('');
  const [payload, setPayload] = useState<CarePayload>(()=>({...emptyCarePayload(),...(initialKind==='eap'?{eap:initialEap(drug?.din,drug?.product)}:initialKind==='discrepancy'?{discrepancies:[]}:initialKind==='response'?{treatmentResponse:emptyTreatmentResponse()}:{})})), [version, setVersion] = useState(0), [context, setContext] = useState<Context | null>(null);
  const [sources, setSources] = useState<CareSource[]>([]), [detail, setDetail] = useState<Detail | null>(null), [query, setQuery] = useState('');
  const [preview, setPreview] = useState<CareSource | null>(null), [linkConfirmed, setLinkConfirmed] = useState(false), [confirmed, setConfirmed] = useState(false);
  const [worksheet, setWorksheet] = useState(''), [notice, setNotice] = useState(''), [medicationDocument, setMedicationDocument] = useState<CareSource | null>(null);
  const [reconciliation, setReconciliation] = useState('');
  const dirty = useRef(false), abandoned = useRef(false), retry = useRef({ signature: '', id: '' }), saved = useRef(existing);
  const pending = useRef<Promise<boolean> | null>(null);
  function changed() { dirty.current = true; setConfirmed(false); setWorksheet(''); setNotice(''); }
  function editPayload(next: CarePayload) { changed(); setPayload(next); }
  function updateItem(itemId: string, patch: Partial<CareItem>) {
    editPayload({ ...payload, items: payload.items.map(item => item.id === itemId ? { ...item, ...patch, ...(('text' in patch || 'quote' in patch || 'sourceId' in patch) ? { decision: 'pending' as const, outcome: '' } : {}) } : item) });
  }
  async function contextPage(cursor?: Context['nextCursor']) {
    const result = await client.run<Context>('care-cases/context', { patientId, query, ...(['response','discrepancy'].includes(kind)?{includeCheckins:true}:{}), ...(cursor ? { cursor } : {}) });
    if (result) { setContext(result); setConfirmed(false); }
  }
  async function load() {
    if (saved.current) {
      const value = await client.run<Detail>('care-cases/read', { id, patientId }); if (!value || abandoned.current) return;
      setDetail(value); setKind(value.item.kind); setVersion(value.item.version); setTitle(value.item.title); setState(value.item.state); setDue(value.item.due_on ?? '');
      if (value.item.payload) setPayload(value.item.payload);
      setSources(value.sources); setWorksheet(''); dirty.current = false;
    }
    await contextPage(); setConfirmed(false);
  }
  async function write() {
    if (!context || abandoned.current || !confirmed) { client.setError('Review the workspace and confirm the patient before applying decisions.'); return false; }
    const body = { id, patientId, kind, title, state, dueOn: due || null, version, payload, patientIdentityHash: context.patientIdentityHash, confirmed };
    const signature = JSON.stringify(body); if (signature !== retry.current.signature) retry.current = { signature, id: crypto.randomUUID() };
    const result = await client.run<{ version: number }>('care-cases/save', { ...body, mutationId: retry.current.id });
    if (!result || abandoned.current) return false;
    setVersion(result.version); saved.current = true; dirty.current = false; setConfirmed(false); await load(); setNotice(ui('Workspace saved. No prescription, order, referral or message was sent.')); onSaved(); return true;
  }
  function save() { if (pending.current) return pending.current; pending.current = write().finally(() => { pending.current = null; }); return pending.current; }
  useUnsavedWork(`care-case:${id}`, { dirty: () => dirty.current || !!pending.current, save, discard: async () => { await pending.current; dirty.current = false; }, abandon: () => { abandoned.current = true; dirty.current = false; client.invalidate(); } });
  useEffect(() => { abandoned.current = false; void load(); return () => { abandoned.current = true; };
    // This editor is keyed to one immutable patient/workspace.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (detail?.unavailable) return <section className="space-y-3">
    <p role="alert">{ui('A linked source is unavailable or withdrawn. Copied content is withheld. Reconcile the source before continuing; nothing was deleted.')}</p>
    {context && <p translate="no">{context.patient.first_name} {context.patient.last_name} · {context.patient.date_of_birth}</p>}
    {detail.tasks.map(task => <div key={task.id}><span>{ui('Task with unavailable source')} · {task.id}</span><TaskLifecycleControls task={task} allowedActions={['cancel']} onChanged={() => void load()}/></div>)}
    {state === 'open' && <fieldset disabled={client.busy} className="space-y-2">
      <label>{ui('Reconciliation outcome — do not copy withdrawn content')}<textarea className="block w-full border bg-background p-2" maxLength={2000} value={reconciliation} onChange={e=>{setReconciliation(e.target.value);changed();}}/></label>
      <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{ui('I verified the patient and the reconciliation outcomes actually performed.')}</label>
      <Button disabled={!confirmed || reconciliation.trim().length<5 || !context || detail.tasks.some(t=>!['completed','cancelled'].includes(t.status))} onClick={async()=>{
        const body={id,patientId,version,outcome:reconciliation,patientIdentityHash:context!.patientIdentityHash,confirmed:true};
        const signature=JSON.stringify(body);if(signature!==retry.current.signature)retry.current={signature,id:crypto.randomUUID()};
        const result=await client.run('care-cases/close-unavailable',{...body,mutationId:retry.current.id});if(result){dirty.current=false;await load();onSaved();}
      }}>{ui('Close reconciled unavailable workspace')}</Button>
    </fieldset>}
    <Button onClick={() => { if(!dirty.current || window.confirm(ui('Reload and discard these unsaved changes?'))) void load(); }}>{ui('Reload')}</Button>
    {client.error && <p role="alert" lang="en">{client.error}</p>}
  </section>;
  return <article className="space-y-4 rounded border p-4" aria-label={ui(careLabels[kind])}>
    {context && <div className="rounded bg-muted p-3"><p translate="no">{context.patient.first_name} {context.patient.last_name} · {context.patient.date_of_birth ?? ui('Date of birth not recorded')}</p>
      <details><summary>{ui('Chart summary as last recorded')}</summary><p>{ui('Medications')}: {context.summary.current_medications?.join('; ') || ui('Not recorded')}</p><p>{ui('Allergies')}: {context.summary.allergies?.join('; ') || ui('Not recorded')}</p><p>{ui('Recorded summaries are not proof of current use or a completed medication reconciliation.')}</p></details></div>}
    <fieldset disabled={client.busy} className="space-y-4">
      <label className="block">{ui('Workspace title')}<input className="w-full border bg-background p-2" maxLength={180} value={title} onChange={e => { setTitle(e.target.value); changed(); }}/></label>
      <div className="flex flex-wrap gap-4"><label>{ui('Relevant clinical date')}<input type="date" className="block border bg-background p-2" value={payload.details.date ?? ''} onChange={e => editPayload({ ...payload, details: { ...payload.details, date: e.target.value || null } })}/></label>
        <label>{ui('Workspace follow-up date')}<input type="date" className="block border bg-background p-2" value={due} onChange={e => { setDue(e.target.value); changed(); }}/></label></div>
      {kind==='eap'&&<EapFollowupFields value={payload.eap??initialEap()} sources={sources} existing={existing||version>0} onChange={eap=>editPayload({...payload,eap})}/>}
      {kind === 'renewal' && <div className="grid gap-3 md:grid-cols-2">
        {(['medication', 'dose', 'pharmacy'] as const).map(field => <label key={field}>{ui({ medication: 'Requested medication', dose: 'Requested dose and directions', pharmacy: 'Pharmacy and contact details' }[field])}<input className="block w-full border bg-background p-2" maxLength={field === 'pharmacy' ? 500 : 200} value={payload.details[field]} onChange={e => editPayload({ ...payload, details: { ...payload.details, [field]: e.target.value, decision: 'pending' } })}/></label>)}
        <label>{ui('Renewal review decision')}<select aria-label={ui('Renewal review decision')} className="block border bg-background p-2" value={payload.details.decision} onChange={e => editPayload({ ...payload, details: { ...payload.details, decision: e.target.value as CarePayload['details']['decision'] } })}>{renewalDecisions.map(([value, label]) => <option key={value} value={value}>{ui(label)}</option>)}</select></label>
        <label className="md:col-span-2">{ui('Reason and communication record')}<textarea className="w-full border bg-background p-2" maxLength={2000} value={payload.details.decisionReason} onChange={e => editPayload({ ...payload, details: { ...payload.details, decisionReason: e.target.value } })}/></label>
      </div>}
      {kind === 'referral' && <div className="grid gap-3 md:grid-cols-2">
        <label>{ui('Destination')}<input className="w-full border bg-background p-2" maxLength={300} value={payload.details.destination} onChange={e => editPayload({ ...payload, details: { ...payload.details, destination: e.target.value } })}/></label>
        <label>{ui('Requirements source and version')}<input className="w-full border bg-background p-2" maxLength={1000} value={payload.details.requirementSource} onChange={e => editPayload({ ...payload, details: { ...payload.details, requirementSource: e.target.value } })}/></label>
        <label>{ui('Requirements last verified')}<input type="date" className="block border bg-background p-2" value={payload.details.verifiedOn ?? ''} onChange={e => editPayload({ ...payload, details: { ...payload.details, verifiedOn: e.target.value || null } })}/></label>
        <p>{ui('Requirements are clinic-maintained. Verify them with the destination; preparing a packet does not send or acknowledge a referral.')}</p>
      </div>}
      {kind === 'referral' && <CareCatalog kind="referral" onChoose={entry=>{
        if(payload.items.length+entry.requirements.length>60){client.setError('This workspace cannot fit every requirement. Nothing was imported.');return;}
        editPayload({...payload,details:{...payload.details,destination:entry.name,requirementSource:`${entry.source_url} · ${entry.revision} · v${entry.version}`,verifiedOn:entry.verified_on},items:[...payload.items,...entry.requirements.map(text=>({id:crypto.randomUUID(),category:'requirement' as const,text,sourceId:null,quote:'',decision:'pending' as const,responsible:'',dueOn:null,outcome:''}))]});
      }}/>}
      <section className="space-y-2 border-t pt-3">
        <h4 className="font-medium">{ui('Link reviewed chart records')}</h4>
        <p>{ui('Open each record and explicitly confirm its relevance. Record dates are not necessarily event dates. No external EMR records are included.')}</p>
        <label>{ui('Search record names')}<input className="ml-2 border bg-background p-2" maxLength={100} value={query} onChange={e => setQuery(e.target.value)}/></label><Button variant="outline" onClick={() => void contextPage()}>{ui('Search')}</Button>
        <ul>{context?.items.map(source => <li key={`${source.kind}:${source.id}`} className="flex flex-wrap items-center gap-2 py-1"><span translate="no">{source.label} · {source.kind} · {source.date}</span><Button variant="outline" onClick={async () => { setPreview(null); setLinkConfirmed(false); const result = await client.run<{ source: CareSource }>('care-cases/source', { patientId, id: source.id, kind: source.kind }); if (result) setPreview(result.source); }}>{ui('Open source')}</Button></li>)}</ul>
        {context?.nextCursor && <Button variant="outline" onClick={() => void contextPage(context.nextCursor)}>{ui('Next page')}</Button>}
        {preview && <div className="rounded border p-3 space-y-2"><h5 translate="no">{preview.label}</h5><pre translate="no" className="max-h-64 overflow-auto whitespace-pre-wrap text-sm">{preview.content}</pre>
          <label className="flex gap-2"><input type="checkbox" checked={linkConfirmed} onChange={e => setLinkConfirmed(e.target.checked)}/>{ui('I opened this record and verified that it belongs to this patient and this workspace.')}</label>
          <Button disabled={!linkConfirmed} onClick={() => { editPayload(refreshCareSource(payload, preview)); setSources([...sources.filter(s => !(s.id === preview.id && s.kind === preview.kind)), preview]); setPreview(null); }}>{ui('Link or refresh reviewed source')}</Button>
        </div>}
        <ul>{sources.map(source => <li key={`${source.kind}:${source.id}`}><span translate="no">{source.label} · {source.date}</span>{payload.sources.find(r => r.id === source.id)?.hash !== source.hash && <strong> · {ui('Source changed — re-link and review')}</strong>}
          {kind === 'discharge' && source.kind === 'document' && <Button variant="outline" onClick={() => setMedicationDocument(source)}>{ui('Open medication comparison')}</Button>}</li>)}</ul>
      </section>
      <DecisionConsultFields kind={kind} payload={payload} sources={sources} onChange={editPayload} saved={version>0}/>
      <LongitudinalReviewFields kind={kind} payload={payload} sources={sources} onChange={editPayload}/>
      {context&&(kind==='decision'||kind==='consultation'||kind==='discrepancy')&&<CareDraftSuggestions patientId={patientId} identityHash={context.patientIdentityHash} kind={kind} payload={payload} sources={sources} onChange={editPayload}/>}
      {kind === 'condition' && <section><h4>{ui('Selected measurement history')}</h4><p>{ui('Only identical test names, units and reference ranges are grouped. No conversions or clinical interpretation; confirm comparability yourself.')}</p>
        {measurementGroups(sources).map(group => <table key={group[0].id} className="w-full text-left border"><caption>{group[0].measurement!.name} · {group[0].measurement!.unit} · {group[0].measurement!.range}</caption><thead><tr><th>{ui('Date')}</th><th>{ui('Value')}</th><th>{ui('Source')}</th></tr></thead><tbody>{group.map(source => <tr key={source.id}><td>{source.date}</td><td>{source.measurement!.value}</td><td translate="no">{source.label}</td></tr>)}</tbody></table>)}
      </section>}
      <section className="space-y-3"><h4 className="font-medium">{ui('Reviewed actions and observations')}</h4>
        {payload.items.map((item, index) => <div key={item.id} className="rounded border p-3 space-y-2">
          <h5>{ui('Item')} {index + 1}</h5>
          <label>{ui('Category')}<select className="ml-2 border bg-background p-2" value={item.category} onChange={e => updateItem(item.id, { category: e.target.value as CareItem['category'] })}>{careCategories.map(([value, label]) => <option key={value} value={value}>{ui(label)}</option>)}</select></label>
          <label className="block">{ui('Documented action or observation')}<textarea className="w-full border bg-background p-2" maxLength={2000} value={item.text} onChange={e => updateItem(item.id, { text: e.target.value })}/></label>
          <label className="block">{ui('Supporting source')}<select className="w-full border bg-background p-2" value={item.sourceId ?? ''} onChange={e => updateItem(item.id, { sourceId: e.target.value || null, quote: '' })}><option value="">{ui('Clinician-entered; no source corroboration claimed')}</option>{sources.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}</select></label>
          {item.sourceId && <label className="block">{ui('Exact supporting passage')}<textarea className="w-full border bg-background p-2" maxLength={2500} value={item.quote} onChange={e => updateItem(item.id, { quote: e.target.value })}/></label>}
          <div className="grid gap-2 md:grid-cols-3">
            <label>{ui('Responsible person or service')}<input className="w-full border bg-background p-2" maxLength={200} value={item.responsible} onChange={e => updateItem(item.id, { responsible: e.target.value })}/></label>
            <label>{ui('Due date')}<input type="date" className="w-full border bg-background p-2" value={item.dueOn ?? ''} onChange={e => updateItem(item.id, { dueOn: e.target.value || null })}/></label>
            <label>{ui('Review decision')}<select aria-label={ui('Review decision')} className="w-full border bg-background p-2" value={item.decision} onChange={e => updateItem(item.id, { decision: e.target.value as CareItem['decision'] })}>{careDecisions.map(([value, label]) => <option key={value} value={value}>{ui(label)}</option>)}</select></label>
          </div>
          <label className="block">{ui('Actual outcome or reason')}<textarea className="w-full border bg-background p-2" maxLength={2000} value={item.outcome} onChange={e => updateItem(item.id, { outcome: e.target.value })}/></label>
          <Button variant="outline" onClick={() => editPayload({ ...payload, items: payload.items.filter(i => i.id !== item.id) })}>{ui('Remove from this draft')}</Button>
        </div>)}
        <Button variant="outline" disabled={payload.items.length >= 60} onClick={() => editPayload({ ...payload, items: [...payload.items, { id: crypto.randomUUID(), category: kind === 'referral' ? 'requirement' : 'question', text: '', sourceId: null, quote: '', decision: 'pending', responsible: '', dueOn: null, outcome: '' }] })}>{ui('Add review item')}</Button>
      </section>
      <label className="block">{ui('Clinician notes and overall outcome')}<textarea className="w-full border bg-background p-2" rows={5} maxLength={6000} value={payload.notes} onChange={e => editPayload({ ...payload, notes: e.target.value })}/></label>
      <label>{ui('Workspace status')}<select className="ml-2 border bg-background p-2" value={state} onChange={e => { setState(e.target.value as 'open' | 'closed'); changed(); }}><option value="open">{ui('Open')}</option><option value="closed">{ui('Closed — all items reconciled')}</option></select></label>
      <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)}/>{ui('I verified the patient, source links, responsibility and each recorded decision. This does not perform external actions or share chart access.')}</label>
      <div className="flex flex-wrap gap-2"><Button disabled={!confirmed || !title.trim() || !context} onClick={() => void save()}>{ui('Save reviewed workspace')}</Button>
        <Button variant="outline" onClick={() => { if (!dirty.current || window.confirm(ui('Reload and discard these unsaved changes?'))) void load(); }}>{ui('Reload')}</Button>
        {kind!=='eap'&&<Button variant="outline" disabled={dirty.current || !version || sources.some(s => payload.sources.find(r => r.id === s.id)?.hash !== s.hash)} onClick={async () => {
          setWorksheet('');
          const current=await client.run<Detail>('care-cases/read',{id,patientId});
          if(!current)return;
          if(current.unavailable||current.stale.length||current.item.version!==version||!current.item.payload){client.setError('A linked source or workspace changed. Reload and review before preparing a worksheet.');return;}
          setWorksheet(careWorksheet(current.item.title,current.item.payload,current.sources));
        }}>{ui('Prepare source-linked worksheet')}</Button>}</div>
    </fieldset>
    {!!version && <section className="space-y-3"><h4>{ui('Linked follow-up tasks')}</h4>
      <p>{ui('Save decisions first. Create or refresh each accepted task explicitly. Naming a responsible person does not share chart access.')}</p>
      {payload.items.filter(item=>item.decision==='accept').map(item=>{
        const task=detail?.tasks.find(t=>t.item_id===item.id);
        return <div key={item.id} className="rounded border p-2"><p translate="no">{item.text}</p>
          {(!task||!task.source_current)&&<Button variant="outline" disabled={client.busy||dirty.current||!context||state!=='open'} onClick={async()=>{
            if(!window.confirm(ui('Create or refresh this task from the saved, reviewed workspace? No work is completed or shared.')))return;
            const body={id,patientId,version,itemId:item.id,patientIdentityHash:context!.patientIdentityHash,confirmed:true};
            const signature=JSON.stringify(body);if(signature!==retry.current.signature)retry.current={signature,id:crypto.randomUUID()};
            const result=await client.run('care-cases/link-task',{...body,mutationId:retry.current.id});if(result)await load();
          }}>{ui(task?'Refresh reviewed task':'Create reviewed task')}</Button>}
        </div>;
      })}
      {detail?.tasks.map(task=><div key={task.id} className="rounded border p-2"><p translate="no">{task.title} · {task.due_date}</p>
        {!task.source_current&&<p role="alert">{ui('Source changed — re-link and review')}</p>}
        {!dirty.current&&<TaskLifecycleControls task={task} allowedActions={task.source_current?undefined:['cancel']} onChanged={()=>void load()}/>}
      </div>)}
    </section>}
    {kind==='referral' && sources.filter(s=>s.kind==='note').map(source=><section key={source.id}><p translate="no">{source.label}</p><VisitPacketPanel noteId={source.id} refreshKey={source.hash}/></section>)}
    {worksheet && <section><h4>{ui('Unapproved worksheet — review before reuse')}</h4><pre className="whitespace-pre-wrap rounded bg-muted p-3" translate="no">{worksheet}</pre></section>}
    {medicationDocument && <details open><summary>{ui('Separate medication comparison')}</summary><MedicationComparisonPanel key={medicationDocument.id} patientId={patientId} documentId={medicationDocument.id} documentLabel={medicationDocument.label}/></details>}
    {detail?.history.map(event => <details key={event.id}><summary>{event.created_at} · {ui('Version')} {event.details.version} · {event.details.state} · <span translate="no">{event.details.title}</span></summary>
      {event.details.payload&&(kind==='decision'||kind==='consultation')&&<><p>{ui('Historical reviewed snapshot — not current instructions')}</p><pre className="whitespace-pre-wrap rounded bg-muted p-3" lang="en" translate="no">{careWorksheet(event.details.title,event.details.payload,[])}</pre></>}
      {kind==='eap'&&event.details.payload?.eap&&<><p>{ui('Historical reviewed snapshot — not current instructions')}</p><p>{ui(eapStateLabels[event.details.payload.eap.status])} · {event.details.payload.eap.recordedOn}</p><p>{event.details.payload.eap.nextAction}</p></>}
    </details>)}
    {detail?.nextCursor && <Button variant="outline" onClick={async () => { const page = await client.run<Detail>('care-cases/history', { id, patientId, cursor: detail.nextCursor }); if (page) setDetail({ ...detail, history: [...detail.history, ...page.history], nextCursor: page.nextCursor }); }}>{ui('Load more history')}</Button>}
    {notice && <p role="status">{notice}</p>}{client.error && <p role="alert" lang="en">{client.error}</p>}
  </article>;
}
