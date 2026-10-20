import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useUnsavedWork } from '@/hooks/useUnsavedWork';
import { ConversationEditor } from './PatientConversationInbox';
import { unsavedWork } from '@/lib/unsavedWork';

interface Prepared {
  patient: { first_name: string; last_name: string; date_of_birth: string | null };
  patientIdentityHash: string; accountsHash: string; sourceHash: string; sourceCurrent: boolean; reviewed: boolean;
  accounts: { id: string; email: string }[];
  draft: { body: string; version: number } | null;
  work: { version: number; follow_up_on: string | null; state: string } | null;
  releases: { id: string; draft_version: number; message_id: string; sent_at: string; read_at: string | null; replied_at: string | null }[];
  releasesLimited: boolean;
  history: { id: string; created_at: string; details: { action: string; outcome: string; disposition: string | null; occurredAt: string | null } }[];
  nextCursor: string | null;
}
export function ResultCommunication({ id, patientId, disabled }: { id: string; patientId: string; disabled: boolean }) {
  const ui = useUiTranslation(), client = useWorkflowClient(`result-delivery:${id}`);
  const [data, setData] = useState<Prepared | null>(null), [due, setDue] = useState(''), [outcome, setOutcome] = useState('');
  const [when, setWhen] = useState(''), [disposition, setDisposition] = useState('attempted');
  const [confirmed, setConfirmed] = useState(false), [thread, setThread] = useState<string | null>(null), [notice, setNotice] = useState('');
  const dirty = useRef(false), retry = useRef({ signature: '', id: '' });
  useUnsavedWork(`result-contact:${id}`, {
    dirty: () => dirty.current,
    save: async () => { client.setError('Record or discard this contact explicitly before leaving.'); return false; },
    discard: async () => { dirty.current = false; },
    abandon: () => { dirty.current = false; client.invalidate(); },
  });
  function changed() { dirty.current = true; setConfirmed(false); }
  async function load() {
    const value = await client.run<Prepared>('result-communication/prepare', { id, patientId });
    if (value) { setData(value); setDue(value.work?.follow_up_on ?? ''); setOutcome(''); setWhen(''); setConfirmed(false); dirty.current = false; }
  }
  async function act(action: string) {
    if (!data) return;
    const body = { id, patientId, version: data.work?.version ?? 0, sourceHash: data.sourceHash,
      patientIdentityHash: data.patientIdentityHash, confirmed, followUpOn: due || null,
      ...(action === 'send' ? { draftVersion: data.draft?.version, accountsHash: data.accountsHash } : {}),
      outcome, ...(action === 'contact' ? { occurredAt: when ? new Date(when).toISOString() : undefined, disposition } : {}) };
    const signature = JSON.stringify({ action, ...body });
    if (signature !== retry.current.signature) retry.current = { signature, id: crypto.randomUUID() };
    const result = await client.run(`result-communication/${action}`, { ...body, mutationId: retry.current.id });
    if (result) { dirty.current = false; await load(); setNotice(ui('Communication recorded. Result review and clinical follow-up were not completed by this action.')); }
  }
  if (thread) return <section><Button onClick={() => void unsavedWork.request(() => setThread(null))}>{ui('Back')}</Button><ConversationEditor key={thread} row={{id:thread,patient_id:patientId}} onChanged={() => setData(null)}/></section>;
  return <section className="space-y-3 rounded border p-3" aria-label={ui('Result communication')}>
    <h3 className="font-medium">{ui('Result communication')}</h3>
    <p>{ui('Portal delivery, patient opening, replies and clinical follow-up are separate events. This is not an emergency channel.')}</p>
    <Button variant="outline" disabled={disabled || client.busy} onClick={() => { if (!dirty.current || window.confirm(ui('Reload and discard these unsaved changes?'))) void load(); }}>{ui('Review saved response and recipients')}</Button>
    {disabled && <p>{ui('Save the response draft before preparing delivery.')}</p>}
    {data && <fieldset disabled={disabled || client.busy} className="space-y-3">
      <p translate="no">{data.patient.first_name} {data.patient.last_name} · {data.patient.date_of_birth ?? ui('Date of birth not recorded')}</p>
      <p>{ui('Portal accounts')}:</p><ul>{data.accounts.map(account => <li key={account.id} translate="no">{account.email}</li>)}</ul>
      {!data.accounts.length && <p>{ui('No active portal account. Record contact separately; nothing can be sent.')}</p>}
      <pre className="whitespace-pre-wrap rounded bg-muted p-3" translate="no">{data.draft?.body ?? ui('No saved response draft.')}</pre>
      {!data.sourceCurrent && <p role="alert">{ui('The response draft needs review against the current report.')}</p>}
      <label className="block">{ui('Communication follow-up date')}<input type="date" value={due} onChange={e => { setDue(e.target.value); changed(); }} className="block border bg-background p-2"/></label>
      <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)}/>{ui('I verified this patient, current recipients, report and exact wording. Apply only the action I select.')}</label>
      <Button disabled={!confirmed || !data.sourceCurrent || !data.reviewed || !data.accounts.length || !data.draft?.body.trim() || data.releases.some(r => r.draft_version === data.draft?.version)} onClick={() => void act('send')}>{ui('Send reviewed response to portal')}</Button>
      {!data.reviewed && <p>{ui('Record your review of the result before sending.')}</p>}
      <div className="border-t pt-3 space-y-2">
        <h4>{ui('Record an actual contact attempt')}</h4>
        <label className="block">{ui('Contact time')}<input type="datetime-local" value={when} onChange={e => { setWhen(e.target.value); changed(); }} className="block border bg-background p-2"/></label>
        <label className="block">{ui('Contact outcome')}<select value={disposition} onChange={e => { setDisposition(e.target.value); changed(); }} className="block border bg-background p-2">
          <option value="attempted">{ui('Attempted; patient not reached')}</option><option value="reached">{ui('Patient reached')}</option><option value="not_appropriate">{ui('Communication not appropriate; reason recorded')}</option>
        </select></label>
        <label className="block">{ui('Actual outcome or resolution reason')}<textarea value={outcome} maxLength={2000} onChange={e => { setOutcome(e.target.value); changed(); }} className="w-full border bg-background p-2"/></label>
        <div className="flex flex-wrap gap-2">
          <Button disabled={!confirmed || !data.sourceCurrent || !when || outcome.trim().length < 5} onClick={() => void act('contact')}>{ui('Record contact')}</Button>
          <Button variant="outline" disabled={!confirmed || !data.sourceCurrent || !due} onClick={() => void act('follow-up')}>{ui('Set communication follow-up')}</Button>
          <Button variant="outline" disabled={!confirmed || !data.sourceCurrent || outcome.trim().length < 5} onClick={() => void act('resolve')}>{ui('Resolve communication follow-up only')}</Button>
        </div>
      </div>
      <h4>{ui('Delivery history')}</h4>
      {data.releases.map(release => <div key={release.id} className="rounded border p-2">
        <p>{ui('Sent')}: {release.sent_at} · {ui('Opened')}: {release.read_at ?? ui('Not recorded')} · {ui('Replied')}: {release.replied_at ?? ui('Not recorded')}</p>
        <Button variant="outline" disabled={dirty.current} onClick={() => setThread(release.message_id)}>{ui('Open conversation')}</Button>
      </div>)}
      {data.releasesLimited && <p>{ui('Showing the latest 20 deliveries. Older conversations remain in the conversation inbox.')}</p>}
      <h4>{ui('Contact history')}</h4>
      {data.history.map(event => <p key={event.id} translate="no">{event.created_at} · {event.details.action} · {event.details.disposition} · {event.details.occurredAt} · {event.details.outcome}</p>)}
      {data.nextCursor && <Button variant="outline" onClick={async () => { const page = await client.run<Pick<Prepared, 'history' | 'nextCursor'>>('result-communication/history', { id, patientId, cursor: data.nextCursor }); if (page) setData({ ...data, history: [...data.history, ...page.history], nextCursor: page.nextCursor }); }}>{ui('Load more')}</Button>}
    </fieldset>}
    {notice && <p role="status">{notice}</p>}{client.error && <p role="alert" lang="en">{client.error}</p>}
  </section>;
}
