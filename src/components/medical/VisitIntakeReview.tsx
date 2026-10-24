import { useState } from 'react';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { Button } from '@/components/ui/button';
import { intakeKeys, intakeLabels, useWorkflowClient, type IntakeKey, type IntakeSelection } from '@/lib/connectedWorkflows';
interface Intake { id: string; appointment_id: string; hash: string; answers: Record<IntakeKey, string>; language: string; created_at: string; scheduled_at: string; original_answers?:Record<IntakeKey,string>; reviewed_at?:string|null; amendments?:Array<{id:string;answers:Record<IntakeKey,string>;language:string;created_at:string}> }
export function VisitIntakeReview({ patientId, appointmentId, selection, onSelect, disabled = false }: { patientId: string; appointmentId?: string; selection?: IntakeSelection | null; onSelect?: (v: IntakeSelection | null) => void; disabled?: boolean }) {
  const ui=useUiTranslation();
  const client = useWorkflowClient(`${patientId}:${appointmentId}`), [rows, setRows] = useState<Intake[] | null>(null), [limited, setLimited] = useState(false), [choice, setChoice] = useState<{ id: string; fields: IntakeKey[] }>({ id: '', fields: [] });
  return <section className="space-y-3 rounded border p-3" aria-label={ui("Pre-visit intake")}>
    <h3 className="font-medium">{ui("Pre-visit patient report")}</h3>
    <p className="text-sm">{ui("Patient-reported answers are separate from the recording and reviewed chart facts. Selecting fields does not confirm their accuracy.")}</p>
    <Button variant="outline" disabled={client.busy || disabled} onClick={async () => { const page = await client.run<{ items: Intake[]; limited: boolean }>('intake/list', { patientId, ...(appointmentId ? { appointmentId } : {}) }); if (page) { setRows(page.items); setLimited(page.limited); } }}>{ui("Load submitted intake")}</Button>
    {client.error && <p role="alert">{ui(client.error)}</p>}
    {rows?.length === 0 && <p>{ui("No submitted intake for this selection.")}</p>}{limited && <p>{ui("Showing the 20 most recent reports.")}</p>}
    {rows?.map(row => <fieldset key={row.id} className="space-y-2 rounded border p-3" disabled={client.busy || disabled}>
      <legend>{ui("Visit")} {new Date(row.scheduled_at).toLocaleString()} {ui("· report language")} {row.language}</legend>
      {intakeKeys.filter(k => row.answers[k]).map(key => <div key={key}>
        <label className="font-medium">{onSelect && appointmentId && <input type="checkbox" className="mr-2" checked={choice.id === row.id && choice.fields.includes(key)} onChange={e => setChoice({ id: row.id, fields: e.target.checked ? [...(choice.id === row.id ? choice.fields : []), key] : choice.fields.filter(k => k !== key) })} />}{ui(intakeLabels[key])}</label>
        <p className="whitespace-pre-wrap">{row.answers[key]}</p>
      </div>)}
      {Boolean(row.amendments?.length) && <details><summary>{ui('Correction history — original report retained')}</summary>
        <p>{ui('Original report')}</p>{intakeKeys.filter(k=>row.original_answers?.[k]).map(k=><p className="whitespace-pre-wrap" key={k}>{ui(intakeLabels[k])}: {row.original_answers?.[k]}</p>)}
        {row.amendments?.map(a=><div className="rounded border p-2" key={a.id}><p>{new Date(a.created_at).toLocaleString()} · {a.language}</p>{intakeKeys.map(k=><p className="whitespace-pre-wrap" key={k}>{ui(intakeLabels[k])}: {a.answers[k]||ui('Not answered')}</p>)}</div>)}
      </details>}
      <p>{ui(row.reviewed_at?'Current report reviewed':'Current report needs review')}</p>
      {!row.reviewed_at && <Button variant="outline" onClick={async()=>{if(!window.confirm(ui('Record that you reviewed this exact patient report? This does not confirm its clinical accuracy.')))return;const result=await client.run('intake/review',{id:crypto.randomUUID(),patientId,selection:{id:row.id,appointmentId:row.appointment_id,hash:row.hash,fields:[...intakeKeys]},confirmed:true});if(result)setRows(rows.map(r=>r.id===row.id?{...r,reviewed_at:new Date().toISOString()}:r));}}>{ui('Record report review')}</Button>}
      {onSelect && appointmentId && <Button disabled={choice.id !== row.id || !choice.fields.length} onClick={async () => {
        const chosen = { id: row.id, appointmentId: row.appointment_id, hash: row.hash, fields: choice.fields };
        const result = await client.run<{ selection: IntakeSelection }>('intake/select', { patientId, selection: chosen }); if (result) onSelect(result.selection);
      }}>{ui("Include selected patient-reported fields in the next draft")}</Button>}
    </fieldset>)}
    {selection && <div role="status"><p>{ui('{count} patient-reported fields selected for this visit’s final draft and revisions. Live previews are paused while intake is selected.',{count:selection.fields.length})}</p><Button disabled={disabled} variant="outline" onClick={() => onSelect?.(null)}>{ui("Remove intake from next draft")}</Button></div>}
    {onSelect && !appointmentId && <p>{ui("Start the scribe from a scheduled appointment to include that visit’s intake.")}</p>}
  </section>;
}
