import { useRef, useState } from 'react';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { Button } from '@/components/ui/button';

interface Review {
  version: number; status: keyof typeof statusLabels; decision: string; partner: string; program: string; reference: string;
  conditions: string; starts_on: string | null; ends_on: string | null;
}
export interface PartnerReviewState {
  practiceId: string | null; country: string | null; canRecord: boolean; current: Review | null;
}
const labels = { pending: 'Pending partner review', approved: 'Written approval', declined: 'Declined', withdrawn: 'Withdrawn' };
const statusLabels = { current: 'Current approval', scheduled: 'Future approval', expired: 'Expired', pending: 'Pending partner review', declined: 'Declined', withdrawn: 'Withdrawn' };
const initial = { decision: 'pending', partner: '', program: '', reference: '', conditions: '', startsOn: '', endsOn: '' };
export function LearningPartnerReview() {
  const ui = useUiTranslation();
  const client = useWorkflowClient('learning-partner');
  const [state, setState] = useState<PartnerReviewState | null>(null);
  const [form, setForm] = useState(initial);
  const [confirmed, confirm] = useState(false);
  const retry = useRef({ signature: '', id: '' });
  const approved = form.decision === 'approved';
  function change(key: keyof typeof initial, value: string) {
    setForm(previous => ({...previous, [key]: value})); confirm(false);
  }
  async function load() {
    const loaded = await client.run<PartnerReviewState>('learning-partner/current', {});
    if (loaded) { setState(loaded); confirm(false); }
  }
  async function save() {
    if (!state?.canRecord || !confirmed) return;
    const fields = { ...form, practiceId: state.practiceId, country: state.country, previousVersion: state.current?.version ?? 0,
      startsOn: approved ? form.startsOn : null, endsOn: approved ? form.endsOn : null, confirmed: true };
    const signature = JSON.stringify(fields);
    if (retry.current.signature !== signature) retry.current = {signature, id: crypto.randomUUID()};
    const updated = await client.run<PartnerReviewState>('learning-partner/record', {...fields, id:retry.current.id});
    if (updated) { setState(updated); setForm(initial); confirm(false); }
  }
  const fieldClass = 'block w-full rounded border bg-background p-2';
  return <details className="space-y-3 rounded border p-3">
    <summary>{ui('Clinic accreditation partner decision')}</summary>
    <Button type="button" variant="outline" disabled={client.busy} onClick={() => void load()}>{ui('Load clinic decision')}</Button>
    {state && <p role="status">{state.current
      ? [state.country, state.current.partner, state.current.program, ui(statusLabels[state.current.status]), 'v'+state.current.version].join(' · ')
      : ui(state.practiceId ? 'No partner decision recorded.' : 'A provider practice membership is required.')}</p>}
    {state?.current && <p className="whitespace-pre-wrap">{state.current.conditions}<br/>{state.current.reference}
      {state.current.starts_on && <> · {state.current.starts_on} – {state.current.ends_on}</>}</p>}
    {state?.canRecord && <form className="space-y-2" onSubmit={e => { e.preventDefault(); void save(); }}>
      <fieldset className="space-y-2" disabled={client.busy}><legend>{ui('Record a decision for the evidence-appraisal activity')} · {state.country}</legend>
        <label>{ui('Partner decision')}<select className={fieldClass} value={form.decision} onChange={e=>change('decision',e.target.value)}>
          {(['pending','approved','declined','withdrawn'] as const).map(value=><option key={value} value={value}>{ui(labels[value])}</option>)}</select></label>
        {([['partner','Partner organization',160],['program','Program and activity version',180],['reference','Written decision or application reference',240]] as const)
          .map(([key,label,max])=><label key={key} className="block">{ui(label)}<input required maxLength={max} className={fieldClass} value={form[key]} onChange={e=>change(key,e.target.value)}/></label>)}
        <label>{ui('Eligibility, evidence requirements and authorized wording')}<textarea required maxLength={2000} className={fieldClass} value={form.conditions} onChange={e=>change('conditions',e.target.value)}/></label>
        {approved && <div className="flex flex-wrap gap-2"><label>{ui('Effective date')}<input required type="date" className={fieldClass} value={form.startsOn} onChange={e=>change('startsOn',e.target.value)}/></label>
          <label>{ui('Expiry date')}<input required type="date" min={form.startsOn} className={fieldClass} value={form.endsOn} onChange={e=>change('endsOn',e.target.value)}/></label></div>}
        <label className="block"><input type="checkbox" checked={confirmed} onChange={e=>confirm(e.target.checked)}/> {ui('I checked this record against the partner correspondence. It contains no patient information.')}</label>
        <Button type="submit" disabled={!confirmed}>{ui('Record clinic decision')}</Button>
      </fieldset>
    </form>}
    {client.error && <p role="alert">{client.error}</p>}
  </details>;
}
