import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiPost } from '@/lib/api/client';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import type { Translate } from '@/lib/uiMessages';
import { formatClinicTime } from '@/lib/clinicTime';
import { supabase } from '@/integrations/supabase/client';
import { ReferralExceptionPanel } from './ReferralExceptionPanel';

interface ReferralRow {
  id: string;
  status: string;
  sent_at: string | null;
  report_received_at: string | null;
  report_summary: string | null;
  acknowledged_at: string | null;
  provider_confirmed_at: string | null;
  recipient_confirmed_at: string | null;
  specialist_name: string;
}
interface EventRow { id: string; kind: string; manual: boolean; occurred_at: string; }
interface Doc { id: string; file_name: string; }

export interface ReferralListFollowUp {
  referral_id: string;
  referral_sent_at: string | null;
  referral_report_received_at: string | null;
  referral_acknowledged_at: string | null;
  referral_provider_confirmed_at: string | null;
  referral_recipient_confirmed_at: string | null;
}

/** Follow-up for the referral created from this saved letter. Recording a report is not reviewing it. */
export function LinkedReferral({ patientId, letterId, onUpdated }: {
  patientId: string;
  letterId: string;
  onUpdated?: (letterId: string, followUp: ReferralListFollowUp) => void;
}) {
  const ui = useUiTranslation();
  const [referral, setReferral] = useState<ReferralRow | null>(null);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [documents, setDocuments] = useState<Doc[]>([]);
  const [receivedOn, setReceivedOn] = useState(() => new Date().toISOString().slice(0, 10));
  const [summary, setSummary] = useState('');
  const [documentId, setDocumentId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [reportKey] = useState(() => crypto.randomUUID());
  const [reviewKey] = useState(() => crypto.randomUUID());
  const [receiptKey] = useState(() => crypto.randomUUID());
  const updatedCallback = useRef(onUpdated);
  updatedCallback.current = onUpdated;
  const currentIdentity = useRef('');
  currentIdentity.current = `${patientId}:${letterId}`;

  const load = useCallback(async () => {
    const requestedIdentity = `${patientId}:${letterId}`;
    const result = await apiPost<{ referral: ReferralRow | null; events: EventRow[] }>('/clinical/letters/referral-for-letter', { patientId, letterId });
    if (currentIdentity.current !== requestedIdentity) return;
    if (result.data) {
      setReferral(result.data.referral);
      setEvents(result.data.events);
      if (result.data.referral) updatedCallback.current?.(letterId, followUpFrom(result.data.referral));
    }
  }, [patientId, letterId]);
  useEffect(() => { setReferral(null); setEvents([]); void load(); }, [load]);
  useEffect(() => {
    void supabase.from('patient_documents').select('id, file_name').eq('patient_id', patientId).order('uploaded_at', { ascending: false }).limit(30).then(({ data }) => {
      setDocuments((data ?? []) as Doc[]);
    });
  }, [patientId]);

  if (!referral) return null;
  const record = async () => {
    setError(null);
    const result = await apiPost('/clinical/letters/record-report', {
      referralId: referral.id, patientId, idempotencyKey: reportKey, receivedOn, summary, documentId: documentId || null,
    });
    if (result.error) { setError(result.error.message); return; }
    await load();
  };
  const review = async () => {
    setError(null);
    const result = await apiPost('/clinical/letters/review-report', { referralId: referral.id, patientId, idempotencyKey: reviewKey });
    if (result.error) { setError(result.error.message); return; }
    await load();
  };
  const confirmReceipt = async () => {
    setError(null);
    const result = await apiPost('/clinical/letters/confirm-recipient', { referralId: referral.id, patientId, idempotencyKey: receiptKey });
    if (result.error) { setError(result.error.message); return; }
    await load();
  };
  return <section className="space-y-2 rounded border p-3" aria-label={ui('Linked referral')}>
    <h3 className="text-sm font-medium">{ui('Linked referral')}</h3>
    <ReferralExceptionPanel key={referral.id} patientId={patientId} referralId={referral.id} onUpdated={()=>void load()} />
    <p className="text-sm">{referral.specialist_name} · {referral.provider_confirmed_at ? ui('Provider accepted the transmission') : referral.sent_at ? ui('Recorded manually as sent. This does not confirm the recipient received it.') : ui('Not sent')}</p>
    {referral.recipient_confirmed_at
      ? <p className="text-sm">{ui('Recipient confirmed receipt')} · {ui('Manual')}</p>
      : <div className="space-y-2">
          <p className="text-xs">{ui('This is a manual record. It is not a provider confirmation.')}</p>
          <Button type="button" size="sm" onClick={() => void confirmReceipt()}>{ui('Record that the recipient confirmed receipt')}</Button>
        </div>}
    <ul className="text-xs text-muted-foreground space-y-1">
      {events.map(event => <li key={event.id}>{eventLabel(event.kind, ui)}{event.manual ? ` · ${ui('Manual')}` : ''}</li>)}
    </ul>
    {referral.report_received_at && <p className="text-sm">{ui('Received on')} {formatClinicTime(new Date(referral.report_received_at), 'PP')}</p>}
    {referral.report_summary && <p className="text-sm whitespace-pre-wrap"><span className="font-medium">{ui('Report summary')}. </span>{referral.report_summary}</p>}
    {!referral.report_received_at && <div className="space-y-2">
      <p className="text-xs">{ui('This records that a report arrived. It does not mean you have reviewed it.')}</p>
      <Label htmlFor="report-received-on">{ui('Received on')}</Label>
      <Input id="report-received-on" type="date" value={receivedOn} onChange={event => setReceivedOn(event.target.value)} />
      <Label htmlFor="report-summary">{ui('Report summary')}</Label>
      <Textarea id="report-summary" value={summary} onChange={event => setSummary(event.target.value)} />
      <Label htmlFor="report-document">{ui('Report document on this chart')}</Label>
      <select id="report-document" className="w-full rounded border bg-background p-2 text-sm" value={documentId} onChange={event => setDocumentId(event.target.value)}>
        <option value="">{documents.length ? ui('No report document') : ui('No documents on this chart')}</option>
        {documents.map(doc => <option key={doc.id} value={doc.id}>{doc.file_name}</option>)}
      </select>
      <Button type="button" size="sm" onClick={() => void record()}>{ui('Record report received')}</Button>
    </div>}
    {referral.report_received_at && !referral.acknowledged_at && <div className="space-y-2">
      <p className="text-xs">{ui('Reviewing the report is separate from recording that it arrived.')}</p>
      <Button type="button" size="sm" onClick={() => void review()}>{ui('Review the report')}</Button>
    </div>}
    {referral.acknowledged_at && <p className="text-sm">{ui('Report reviewed')}</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </section>;
}

function followUpFrom(row: ReferralRow): ReferralListFollowUp {
  return {
    referral_id: row.id,
    referral_sent_at: row.sent_at,
    referral_report_received_at: row.report_received_at,
    referral_acknowledged_at: row.acknowledged_at,
    referral_provider_confirmed_at: row.provider_confirmed_at,
    referral_recipient_confirmed_at: row.recipient_confirmed_at,
  };
}

function eventLabel(kind: string, ui: Translate): string {
  switch (kind) {
    case 'document_saved': return ui('Letter saved on the chart');
    case 'transmission_attempted': return ui('Transmission attempted');
    case 'provider_confirmed': return ui('Provider accepted the transmission');
    case 'recipient_confirmed': return ui('Recipient confirmed receipt');
    case 'report_received': return ui('Report arrived');
    case 'report_reviewed': return ui('Report reviewed');
    case 'appointment_booked': return ui('Appointment booked');
    case 'manual_send_recorded': return ui('Marked sent by hand');
    default: return kind;
  }
}
