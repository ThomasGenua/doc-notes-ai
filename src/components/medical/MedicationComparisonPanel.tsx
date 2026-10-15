import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useWorkflowClient, type ClinicalSource } from '@/lib/connectedWorkflows';
import { ConnectedSourcePicker } from './ConnectedSourcePicker';
interface Change { action: 'add'|'change'|'stop'; before: string | null; after: string | null; quote: string }
interface Comparison { current: string[]; source: { content: string; label: string }; sourceHash: string; chartHash: string; changes?: Change[] }
export function MedicationComparisonPanel({ patientId, documentId, documentLabel }: { patientId: string; documentId?:string; documentLabel?:string }) {
  const ui=useUiTranslation();
  const client = useWorkflowClient(patientId), [sources, setSources] = useState<ClinicalSource[]>([]), [comparison, setComparison] = useState<Comparison | null>(null), [changes, setChanges] = useState<Change[]>([]), [selected, setSelected] = useState<number[]>([]), [confirmed, setConfirmed] = useState(false), [reviewId, setReviewId] = useState(() => crypto.randomUUID()), [done, setDone] = useState(false);
  const resetApproval = () => { setConfirmed(false); setDone(false); setReviewId(crypto.randomUUID()); };
  const edit = (index: number, update: Partial<Change>) => { setChanges(rows => rows.map((row, i) => i === index ? { ...row, ...update } : row)); setSelected(values => values.filter(v => v !== index)); resetApproval(); };
  async function prepare(suggest: boolean) {
    if (!documentId && !sources[0]) return;
    const data = await client.run<Comparison>(`medications/${suggest ? 'suggest' : 'prepare'}`, { patientId, documentId: documentId ?? sources[0].id });
    if (data) { setComparison(data); setChanges(data.changes ?? []); setSelected([]); resetApproval(); }
  }
  return <section className="space-y-4" aria-label={ui("Medication comparison")}>
    <p>{ui("Compare a reviewed discharge summary or specialist letter with the chart medication summary. This does not create, change or discontinue prescriptions, or reconcile an external EMR.")}</p>
    {documentId ? <p translate="no">{documentLabel}</p> : <ConnectedSourcePicker patientId={patientId} selected={sources} documentsOnly disabled={client.busy} onChange={value => { setSources(value); setComparison(null); setChanges([]); resetApproval(); }} />}
    <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={client.busy || (!documentId && !sources.length)} onClick={() => void prepare(false)}>{ui("Compare manually")}</Button><Button disabled={client.busy || (!documentId && !sources.length)} onClick={() => void prepare(true)}>{ui("Suggest documented medication changes")}</Button></div>
    {comparison && <fieldset disabled={client.busy || done} className="space-y-3">
      <div className="grid gap-3 md:grid-cols-2"><div className="rounded border p-3"><h3 className="font-medium">{ui("Chart summary as last recorded")}</h3>{comparison.current.length ? <ul>{comparison.current.map((med, i) => <li key={i}>{med}</li>)}</ul> : <p>{ui("No medications recorded in this summary.")}</p>}</div><div className="rounded border p-3"><h3 className="font-medium">{comparison.source.label}</h3><pre className="max-h-72 overflow-auto whitespace-pre-wrap text-sm">{comparison.source.content}</pre></div></div>
      {changes.map((change, index) => <fieldset className="rounded border p-3 space-y-2" key={index}>
        <legend>{ui("Proposed change {number}",{number:index+1})}</legend>
        <label>{ui("Action")}<select className="ml-2 rounded border bg-background p-2" value={change.action} onChange={e => edit(index, { action: e.target.value as Change['action'], before: e.target.value === 'add' ? null : change.before ?? comparison.current[0] ?? '', after: e.target.value === 'stop' ? null : change.after ?? '' })}><option value="add">{ui("Add to summary")}</option><option value="change">{ui("Change summary entry")}</option><option value="stop">{ui("Remove from summary")}</option></select></label>
        {change.action !== 'add' && <label className="block">{ui("Existing entry")}<select className="block w-full rounded border bg-background p-2" value={change.before ?? ''} onChange={e => edit(index, { before: e.target.value })}><option value="">{ui("Choose an exact chart entry")}</option>{comparison.current.map(m => <option key={m} value={m}>{m}</option>)}</select></label>}
        {change.action !== 'stop' && <label className="block">{ui("New summary entry")}<input className="block w-full rounded border bg-background p-2" maxLength={500} value={change.after ?? ''} onChange={e => edit(index, { after: e.target.value })} /></label>}
        <label className="block">{ui("Exact supporting passage from the reviewed document")}<textarea className="block w-full rounded border bg-background p-2" value={change.quote} maxLength={2500} onChange={e => edit(index, { quote: e.target.value })} /></label>
        <label><input type="checkbox" checked={selected.includes(index)} onChange={e => { setSelected(e.target.checked ? [...selected, index] : selected.filter(i => i !== index)); resetApproval(); }} />{ui("I verified this specific change and want to apply it.")}</label>
      </fieldset>)}
      <Button variant="outline" disabled={changes.length >= 30} onClick={() => { setChanges([...changes, { action: 'add', before: null, after: '', quote: '' }]); resetApproval(); }}>{ui("Add clinician-entered comparison")}</Button>
      <label className="flex items-start gap-2"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />{ui("I reviewed the selected changes against the original. Update only this chart’s medication summary; prescriptions remain unchanged.")}</label>
      <Button disabled={!confirmed || !selected.length} onClick={async () => { const result = await client.run('medications/apply', { id: reviewId, patientId, documentId: documentId ?? sources[0].id, chartHash: comparison.chartHash, sourceHash: comparison.sourceHash, changes: selected.map(i => changes[i]), confirmed }); if (result) setDone(true); }}>{ui("Apply {count} reviewed changes to chart summary",{count:selected.length})}</Button>
    </fieldset>}
    {client.error && <p role="alert">{ui(client.error)}</p>}{done && <p role="status">{ui("Chart medication summary updated; the review was saved. Prescriptions were not changed. Reload the chart before making further medication edits.")}</p>}
  </section>;
}
