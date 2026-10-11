import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { intakeKeys, intakeLabels, useWorkflowClient, type IntakeKey, type IntakeSelection } from '@/lib/connectedWorkflows';
interface Intake { id: string; appointment_id: string; hash: string; answers: Record<IntakeKey, string>; language: string; created_at: string; scheduled_at: string }
export function VisitIntakeReview({ patientId, appointmentId, selection, onSelect, disabled = false }: { patientId: string; appointmentId?: string; selection?: IntakeSelection | null; onSelect?: (v: IntakeSelection | null) => void; disabled?: boolean }) {
  const client = useWorkflowClient(`${patientId}:${appointmentId}`), [rows, setRows] = useState<Intake[] | null>(null), [limited, setLimited] = useState(false), [choice, setChoice] = useState<{ id: string; fields: IntakeKey[] }>({ id: '', fields: [] });
  return <section className="space-y-3 rounded border p-3" aria-label="Pre-visit intake">
    <h3 className="font-medium">Pre-visit patient report</h3>
    <p className="text-sm">Patient-reported answers are separate from the recording and reviewed chart facts. Selecting fields does not confirm their accuracy.</p>
    <Button variant="outline" disabled={client.busy || disabled} onClick={async () => { const page = await client.run<{ items: Intake[]; limited: boolean }>('intake/list', { patientId, ...(appointmentId ? { appointmentId } : {}) }); if (page) { setRows(page.items); setLimited(page.limited); } }}>Load submitted intake</Button>
    {client.error && <p role="alert">{client.error}</p>}
    {rows?.length === 0 && <p>No submitted intake for this selection.</p>}{limited && <p>Showing the 20 most recent reports.</p>}
    {rows?.map(row => <fieldset key={row.id} className="space-y-2 rounded border p-3" disabled={client.busy || disabled}>
      <legend>Visit {new Date(row.scheduled_at).toLocaleString()} · report language {row.language}</legend>
      {intakeKeys.filter(k => row.answers[k]).map(key => <div key={key}>
        <label className="font-medium">{onSelect && appointmentId && <input type="checkbox" className="mr-2" checked={choice.id === row.id && choice.fields.includes(key)} onChange={e => setChoice({ id: row.id, fields: e.target.checked ? [...(choice.id === row.id ? choice.fields : []), key] : choice.fields.filter(k => k !== key) })} />}{intakeLabels[key]}</label>
        <p className="whitespace-pre-wrap">{row.answers[key]}</p>
      </div>)}
      {onSelect && appointmentId && <Button disabled={choice.id !== row.id || !choice.fields.length} onClick={async () => {
        const chosen = { id: row.id, appointmentId: row.appointment_id, hash: row.hash, fields: choice.fields };
        const result = await client.run<{ selection: IntakeSelection }>('intake/select', { patientId, selection: chosen }); if (result) onSelect(result.selection);
      }}>Include selected patient-reported fields in the next draft</Button>}
    </fieldset>)}
    {selection && <div role="status"><p>{selection.fields.length} patient-reported fields selected for this visit’s final draft and revisions. Live previews are paused while intake is selected.</p><Button disabled={disabled} variant="outline" onClick={() => onSelect?.(null)}>Remove intake from next draft</Button></div>}
    {onSelect && !appointmentId && <p>Start the scribe from a scheduled appointment to include that visit’s intake.</p>}
  </section>;
}
