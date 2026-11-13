import { useCallback, useEffect, useRef, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/hooks/useAuth';
import { api, apiPost } from '@/lib/api/client';
import { fetchAllRows } from '@/lib/fetchAllRows';
import { useUiTranslation } from '@/hooks/useUiTranslation';

interface Patient { id: string; first_name: string; last_name: string }
export interface ReconciliationSource {
  patient: { id: string; firstName: string; lastName: string };
  medications: string[];
  prescriptions: Array<{ id: string; medication_name: string; dosage: string | null; frequency: string | null; instructions: string | null }>;
  version: string;
}
const prescriptionText = (rx: ReconciliationSource['prescriptions'][number]) =>
  [rx.medication_name, rx.dosage, rx.frequency, rx.instructions].filter(Boolean).join(' — ');

export function MedicationReconciliationView() {
  const { user } = useAuth();
  const ui = useUiTranslation();
  const userId = user?.id;
  const [patients, setPatients] = useState<Patient[]>([]);
  const [listState, setListState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [listAttempt, setListAttempt] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [source, setSource] = useState<ReconciliationSource | null>(null);
  const [medications, setMedications] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [message, setMessage] = useState<'load' | 'unconfirmed' | 'stale' | 'saved' | null>(null);
  const sequence = useRef(0);
  const busy = useRef(false);
  const retry = useRef<{ signature: string; requestId: string } | null>(null);

  useEffect(() => {
    let current = true;
    const invalidate = () => { sequence.current++; };
    invalidate(); busy.current = false; retry.current = null;
    setSelectedId(null); setSource(null); setMedications([]); setReviewed(false);
    setSaving(false); setMessage(null); setPatients([]); setListState('loading');
    if (!userId) { setListState('ready'); return; }
    void fetchAllRows<Patient>((from, to) => api.from('patients')
      .select('id,first_name,last_name').eq('physician_id', userId).is('archived_at', null)
      .order('last_name').order('id').range(from, to)).then(result => {
      if (!current) return;
      if (result.error || result.truncated) setListState('error');
      else { setPatients(result.data ?? []); setListState('ready'); }
    });
    return () => { current = false; invalidate(); };
  }, [userId, listAttempt]);

  const load = useCallback(async (patientId: string) => {
    const request = ++sequence.current;
    setSelectedId(patientId); setSource(null); setMedications([]); setReviewed(false);
    setMessage(null); setLoading(true); retry.current = null;
    const result = await apiPost<ReconciliationSource>('/clinical/medication-reconciliation/read', { patientId });
    if (request !== sequence.current) return;
    setLoading(false);
    if (result.error || !result.data || result.data.patient.id !== patientId) { setMessage('load'); return; }
    setSource(result.data); setMedications(result.data.medications);
  }, []);

  const change = (next: string[]) => {
    setMedications(next); setReviewed(false);
    if (message === 'saved') setMessage(null);
  };
  const invalid = medications.length > 100 || medications.some(value => !value.trim() || value.length > 500
    || Array.from(value).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127));
  const save = async () => {
    if (busy.current || !source || source.patient.id !== selectedId || !reviewed || invalid || message === 'stale') return;
    busy.current = true; setSaving(true); setMessage(null);
    const request = sequence.current;
    const payload = { patientId: source.patient.id, version: source.version, medications, reviewed: true };
    const signature = JSON.stringify(payload);
    if (retry.current?.signature !== signature) retry.current = { signature, requestId: crypto.randomUUID() };
    const result = await apiPost<{ id: string }>('/clinical/medication-reconciliation/save', { ...payload, requestId: retry.current.requestId });
    if (request !== sequence.current) return;
    busy.current = false; setSaving(false);
    if (result.error || !result.data) {
      setMessage(result.error?.status === 409 ? 'stale' : 'unconfirmed');
      return;
    }
    // A replay can confirm an earlier save after a newer edit: read the chart.
    await load(source.patient.id);
    if (sequence.current === request + 1) setMessage(previous => previous === 'load' ? previous : 'saved');
  };

  const messages = {
    load: ui('Medication records could not be loaded. Nothing is ready to save.'),
    unconfirmed: ui('Save could not be confirmed. Retry the same changes or reload the current chart.'),
    stale: ui('Medication records changed elsewhere. Reload and review before saving; reloading replaces these edits.'),
    saved: ui('Medication list and review history saved together.'),
  };
  return <div className="flex-1 p-6 space-y-5 overflow-auto">
    <h1 className="text-2xl font-semibold">{ui('Medication Reconciliation')}</h1>
    <p>{ui('Review the chart list beside recorded prescriptions. Names alone do not confirm matching doses or instructions.')}</p>
    <p className="text-sm text-muted-foreground">{ui('This updates the chart medication list only. It does not issue, change or discontinue prescriptions.')}</p>
    {!selectedId ? <Card><CardHeader><CardTitle>{ui('Select a patient')}</CardTitle></CardHeader><CardContent className="space-y-2">
      {listState === 'loading' && <p role="status">{ui('Loading patients…')}</p>}
      {listState === 'error' && <div role="alert">{ui('Patients could not be loaded.')} <Button onClick={() => setListAttempt(n => n + 1)}>{ui('Retry')}</Button></div>}
      {listState === 'ready' && patients.length === 0 && <p>{ui('No patients found.')}</p>}
      {patients.map(patient => <Button className="w-full justify-start" variant="outline" key={patient.id} onClick={() => void load(patient.id)}>{patient.first_name} {patient.last_name}</Button>)}
    </CardContent></Card> : <>
      <Button variant="outline" disabled={saving} onClick={() => { sequence.current++; setSelectedId(null); setSource(null); setMedications([]); setMessage(null); setReviewed(false); }}>{ui('Change patient')}</Button>
      {loading && <p role="status">{ui('Loading medication records…')}</p>}
      {message && <div role={message === 'saved' ? 'status' : 'alert'}>{messages[message]}</div>}
      {!loading && message && message !== 'saved' && <Button variant="outline" onClick={() => void load(selectedId)}>{ui('Reload medication records')}</Button>}
      {source && <>
        <h2 className="text-lg font-semibold">{source.patient.firstName} {source.patient.lastName}</h2>
        <fieldset disabled={saving} className="grid gap-5 md:grid-cols-2">
          <Card><CardHeader><CardTitle>{ui('Reviewed medication list')}</CardTitle></CardHeader><CardContent className="space-y-3">
            {medications.map((value, index) => <div key={index} className="flex gap-2">
              <Input aria-label={ui('Medication entry {number}', { number: index + 1 })} value={value} maxLength={500}
                onChange={event => change(medications.map((text, i) => i === index ? event.target.value : text))} />
              <Button variant="outline" aria-label={ui('Remove medication entry {number}', { number: index + 1 })} onClick={() => change(medications.filter((_, i) => i !== index))}>{ui('Remove from list')}</Button>
            </div>)}
            <Button variant="outline" disabled={medications.length >= 100} onClick={() => change([...medications, ''])}>{ui('Add medication entry')}</Button>
            {invalid && <p role="alert">{ui('Complete each medication entry, including the details you reviewed, or remove the empty row.')}</p>}
            {medications.length === 0 && <p role="alert">{ui('Saving this empty list will clear the chart medication list.')}</p>}
          </CardContent></Card>
          <Card><CardHeader><CardTitle>{ui('Recorded active prescriptions')}</CardTitle></CardHeader><CardContent className="space-y-3">
            {source.prescriptions.length === 0 && <p>{ui('No active prescriptions recorded in GPTDoc.')}</p>}
            {source.prescriptions.map(rx => <div className="border rounded p-3 space-y-2" key={rx.id}>
              <p>{prescriptionText(rx)}</p>
              <Button variant="outline" disabled={medications.length >= 100 || medications.includes(prescriptionText(rx))}
                onClick={() => change([...medications, prescriptionText(rx)])}>{ui('Add these details to the reviewed list')}</Button>
            </div>)}
          </CardContent></Card>
        </fieldset>
        <div className="flex gap-2 items-center"><Checkbox id="medication-review" checked={reviewed} disabled={saving || invalid} onCheckedChange={value => setReviewed(value === true)} />
          <Label htmlFor="medication-review">{ui('I reviewed this medication list for {patient}.', { patient: source.patient.firstName + ' ' + source.patient.lastName })}</Label></div>
        <Button disabled={saving || !reviewed || invalid || message === 'stale'} onClick={() => void save()}>{saving ? ui('Saving…') : ui('Save reviewed medication list')}</Button>
      </>}
    </>}
  </div>;
}
