import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { intakeKeys, useWorkflowClient, type IntakeKey } from '@/lib/connectedWorkflows';
import { translatorFor } from '@/lib/uiMessages';
import { resolveUiLanguage } from '@/lib/uiLanguage';
import { visitIntakeCopy } from '@/lib/visitIntakeCopy';
const empty = () => Object.fromEntries(intakeKeys.map(k => [k, ''])) as Record<IntakeKey, string>;
interface Visit { id: string; scheduled_at: string; appointment_type: string; intake_id: string | null; answers: Record<IntakeKey, string> | null; hash?:string; language?:string }
export function VisitIntakeForm({ patientId }: { patientId: string }) {
  const client = useWorkflowClient(patientId), [visits, setVisits] = useState<Visit[] | null>(null), [visit, setVisit] = useState(''), [answers, setAnswers] = useState(empty), [language, setLanguage] = useState('en'), [confirmed, setConfirmed] = useState(false), [submitted, setSubmitted] = useState(false), [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const selected=visits?.find(v=>v.id===visit);
  const copy = visitIntakeCopy[language],ui=translatorFor(resolveUiLanguage(language) ?? 'en');
  return <section className="space-y-4 rounded border p-4 mb-6" aria-label={copy.title}>
    <h2 className="text-lg font-semibold">{copy.title}</h2>
    <label className="block">{copy.language}<select className="block rounded border bg-background p-2" disabled={client.busy || submitted} value={language} onChange={e => { setLanguage(e.target.value); setConfirmed(false); }}>{[['en','English'],['fr','Français'],['es','Español'],['pt','Português'],['zh','中文'],['ja','日本語'],['it','Italiano']].map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select></label>
    <p>{copy.urgent}</p>
    <Button variant="outline" disabled={client.busy} onClick={async () => { const data = await client.run<{ items: Visit[] }>('intake/portal-options', { patientId }); if (data) setVisits(data.items); }}>{copy.find}</Button>
    {visits && <label className="block">{copy.appointment}<select className="block w-full rounded border bg-background p-2" value={visit} disabled={client.busy} onChange={e => { setVisit(e.target.value); setAnswers(visits.find(v=>v.id===e.target.value)?.answers ?? empty()); setLanguage(visits.find(v=>v.id===e.target.value)?.language ?? language); setConfirmed(false); setSubmitted(false); setRequestId(crypto.randomUUID()); }}>
      <option value="">{copy.choose}</option>{visits.map(v => <option key={v.id} value={v.id}>{new Date(v.scheduled_at).toLocaleString()} · {v.appointment_type}{v.intake_id ? ` · ${copy.already}` : ''}</option>)}
    </select></label>}
    {visits?.length === 0 && <p>{copy.empty}</p>}
    {selected?.intake_id && !submitted && <p>{ui('Edit your answers to submit a correction. The original report is retained. Contact the clinic for urgent concerns; corrections are not automatically acknowledged.')}</p>}
    {visit && !submitted && <fieldset disabled={client.busy} className="space-y-3">
      {intakeKeys.map(key => <label key={key} className="block">{copy.labels[key]}{key === 'concerns' && ` (${copy.required})`}<textarea className="block w-full rounded border bg-background p-2" maxLength={2000} value={answers[key]} onChange={e => { setAnswers({ ...answers, [key]: e.target.value }); setConfirmed(false); }} /></label>)}
      <label className="flex items-start gap-2"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />{copy.consent}</label>
      <Button disabled={!confirmed || !answers.concerns.trim()} onClick={async () => { const result = await client.run(selected?.intake_id?'intake/amend':'intake/submit', { id: requestId, patientId, ...(selected?.intake_id?{intakeId:selected.intake_id,expectedHash:selected.hash}:{appointmentId:visit}), language, answers, confirmed }); if (result) setSubmitted(true); }}>{selected?.intake_id?ui('Submit correction'):copy.submit}</Button>
    </fieldset>}
    {submitted && <p role="status">{ui('Your report was saved for this appointment. This does not mean a clinician has read it. Reload your visits to make another correction before the appointment.')}</p>}
    {client.error && <p role="alert">{ui(client.error)}</p>}
  </section>;
}
