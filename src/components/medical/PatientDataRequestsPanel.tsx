import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Inbox, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useAuth } from '@/hooks/useAuth';
import { api } from '@/lib/api/client';
import { buildPatientAccessBundle, downloadAccessBundle } from '@/utils/patientAccessExport';
import { toast } from 'sonner';
import {
  DATA_REQUEST_KINDS, DATA_REQUEST_STATUSES, assessDeletion, breachRegulator, dataRequestDueDate, dataRequestOutcomes,
  dataRequestResponseProblem, isDataRequestOverdue, retentionBasis,
  type DataRequestKind, type DataRequestStatus, type DeletionAssessment,
} from '@/lib/privacyRules';

/**
 * Patients' requests for a copy of their record or for its deletion.
 *
 * An access request is answered with the same right-of-access bundle the chart
 * exports. A deletion request is checked against the clinical-record retention
 * rule for the clinic's province; inside that period the chart is kept and the
 * request can only be refused or partly done, with the reason written down.
 * Nothing here deletes a chart.
 */

interface DataRequest {
  id: string;
  patient_id: string;
  kind: DataRequestKind;
  province: string | null;
  received_on: string;
  requested_by: 'patient' | 'substitute_decision_maker';
  details: string | null;
  status: DataRequestStatus;
  exported_on: string | null;
  responded_on: string | null;
  response_note: string | null;
}

interface PatientRow {
  id: string;
  first_name: string;
  last_name: string;
  date_of_birth: string | null;
  updated_at: string;
  legal_hold: boolean | null;
  retention_until: string | null;
}

const today = () => new Date().toLocaleDateString('en-CA');
const day = (iso: string) => new Date(iso).toLocaleDateString('en-CA');

type NewRequest = { patient_id: string; kind: DataRequestKind; received_on: string; requested_by: DataRequest['requested_by']; details: string };
type Responding = { request: DataRequest; status: DataRequestStatus; responded_on: string; response_note: string; exported_on: string | null; assessment: DeletionAssessment | null };

export function PatientDataRequestsPanel() {
  const { user } = useAuth();
  const province = typeof user?.user_metadata?.province === 'string' ? user.user_metadata.province : null;
  const [requests, setRequests] = useState<DataRequest[]>([]);
  const [patients, setPatients] = useState<PatientRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [newRequest, setNewRequest] = useState<NewRequest | null>(null);
  const [responding, setResponding] = useState<Responding | null>(null);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    const [r, p] = await Promise.all([
      api.from('patient_data_requests').select('*').eq('physician_id', user.id).order('received_on', { ascending: false }),
      api.from('patients').select('id, first_name, last_name, date_of_birth, updated_at, legal_hold, retention_until').eq('physician_id', user.id).order('last_name'),
    ]);
    if (r.error) toast.error('Could not load patient requests', { description: r.error.message });
    setRequests((r.data ?? []) as DataRequest[]);
    setPatients((p.data ?? []) as unknown as PatientRow[]);
    setLoading(false);
  }, [user]);

  useEffect(() => { void load(); }, [load]);

  const patientById = useMemo(() => new Map(patients.map((p) => [p.id, p])), [patients]);
  const patientName = (id: string) => {
    const p = patientById.get(id);
    return p ? `${p.last_name}, ${p.first_name}` : 'Unknown patient';
  };

  const saveNew = async () => {
    if (!user || !newRequest) return;
    if (!newRequest.patient_id || !newRequest.received_on) {
      toast.error('Choose the patient and the date the request arrived.');
      return;
    }
    setSaving(true);
    const { error } = await api.from('patient_data_requests').insert({
      physician_id: user.id, province, patient_id: newRequest.patient_id, kind: newRequest.kind,
      received_on: newRequest.received_on, requested_by: newRequest.requested_by, details: newRequest.details.trim() || null,
    });
    setSaving(false);
    if (error) {
      toast.error('Request not saved', { description: error.message });
      return;
    }
    toast.success(`Request logged. Respond by ${dataRequestDueDate(newRequest.received_on, province)}.`);
    setNewRequest(null);
    void load();
  };

  const openResponse = async (request: DataRequest) => {
    let assessment: DeletionAssessment | null = null;
    if (request.kind === 'deletion') {
      const patient = patientById.get(request.patient_id);
      const { data: latestNote, error } = await api.from('patient_notes').select('updated_at')
        .eq('patient_id', request.patient_id).order('updated_at', { ascending: false }).limit(1).maybeSingle();
      if (!patient || error) {
        toast.error('Could not check how long this chart must be kept', { description: error?.message });
        return;
      }
      const entries = [day(patient.updated_at), latestNote ? day((latestNote as { updated_at: string }).updated_at) : ''].filter(Boolean).sort();
      assessment = assessDeletion({
        province: request.province, lastEntryOn: entries[entries.length - 1], dateOfBirth: patient.date_of_birth,
        legalHold: Boolean(patient.legal_hold), chartRetentionUntil: patient.retention_until,
      }, today());
    }
    const status = request.status === 'open'
      ? dataRequestOutcomes(request.kind, assessment?.withinRetention ?? false)[0]
      : request.status;
    setResponding({
      request, assessment, status,
      responded_on: request.responded_on ?? today(), response_note: request.response_note ?? '', exported_on: request.exported_on,
    });
  };

  const exportForRequest = async () => {
    if (!responding || exporting) return;
    setExporting(true);
    try {
      const bundle = await buildPatientAccessBundle(responding.request.patient_id);
      downloadAccessBundle(bundle);
      const exported_on = today();
      const { error } = await api.from('patient_data_requests').update({ exported_on }).eq('id', responding.request.id);
      if (error) throw new Error(error.message);
      setResponding((r) => (r ? { ...r, exported_on } : r));
      toast.success('Record downloaded', { description: 'JSON and summary files. Send them to the patient securely; attachment files are not included.' });
    } catch (error) {
      toast.error('Record not exported', { description: error instanceof Error ? error.message : 'Please retry.' });
    } finally {
      setExporting(false);
    }
  };

  const withinRetention = responding?.assessment?.withinRetention ?? false;
  const problem = responding ? dataRequestResponseProblem({
    kind: responding.request.kind, status: responding.status, responded_on: responding.responded_on || null,
    response_note: responding.response_note, exported_on: responding.exported_on,
  }, withinRetention) : null;

  const saveResponse = async () => {
    if (!responding || problem) return;
    setSaving(true);
    const { error } = await api.from('patient_data_requests').update({
      status: responding.status, responded_on: responding.status === 'open' ? null : responding.responded_on, response_note: responding.response_note.trim() || null,
    }).eq('id', responding.request.id);
    setSaving(false);
    if (error) {
      toast.error('Response not saved', { description: error.message });
      return;
    }
    toast.success('Response recorded');
    setResponding(null);
    void load();
  };

  const now = today();

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2"><Inbox className="w-5 h-5 text-primary" />Patient requests</CardTitle>
            <CardDescription className="max-w-2xl mt-1">
              Log a patient’s request for a copy of their record or for its deletion, and answer it within 30 days
              {province === 'BC' ? ' (30 business days in BC)' : ''}. Signed clinical records are kept for your college’s minimum
              period, so a deletion request inside it is refused or partly done — never silently ignored. Not legal advice;
              confirm decisions with your privacy officer.
            </CardDescription>
          </div>
          <Button className="min-h-11" onClick={() => setNewRequest({ patient_id: '', kind: 'export', received_on: today(), requested_by: 'patient', details: '' })}>
            <Plus className="w-4 h-4 mr-2" />Log a request
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {loading ? <p className="text-sm text-muted-foreground">Loading…</p> : requests.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">No patient requests logged.</p>
        ) : (
          <ul className="grid gap-3" aria-label="Patient requests">
            {requests.map((r) => {
              const due = dataRequestDueDate(r.received_on, r.province);
              const overdue = isDataRequestOverdue(r, now);
              return (
                <li key={r.id} className="rounded-lg border p-3 flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium">{patientName(r.patient_id)} · {DATA_REQUEST_KINDS[r.kind] ?? r.kind}</p>
                    {r.details && <p className="text-sm break-words">{r.details}</p>}
                    <p className="text-xs text-muted-foreground">
                      Received {r.received_on} from {r.requested_by === 'patient' ? 'the patient' : 'a substitute decision-maker'}
                      {r.status === 'open' ? ` · respond by ${due}` : ` · answered ${r.responded_on}`}
                      {r.exported_on ? ` · record downloaded ${r.exported_on}` : ''}
                    </p>
                    {r.response_note && <p className="text-xs text-muted-foreground break-words">Reason: {r.response_note}</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    {overdue ? <Badge variant="destructive">Overdue</Badge>
                      : <Badge variant={r.status === 'open' ? 'outline' : 'secondary'}>{DATA_REQUEST_STATUSES[r.status]}</Badge>}
                    <Button size="sm" variant="outline" onClick={() => void openResponse(r)}>{r.status === 'open' ? 'Respond' : 'Update'}</Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>

      <Dialog open={!!newRequest} onOpenChange={(o) => !o && setNewRequest(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>Log a patient request</DialogTitle></DialogHeader>
          {newRequest && (
            <div className="grid gap-4">
              <div className="space-y-1"><Label htmlFor="dr-patient">Patient *</Label>
                <Select value={newRequest.patient_id} onValueChange={(v) => setNewRequest({ ...newRequest, patient_id: v })}>
                  <SelectTrigger id="dr-patient"><SelectValue placeholder="Choose a patient" /></SelectTrigger>
                  <SelectContent>{patients.map((p) => <SelectItem key={p.id} value={p.id}>{p.last_name}, {p.first_name}</SelectItem>)}</SelectContent>
                </Select></div>
              <div className="space-y-1"><Label htmlFor="dr-kind">They asked for</Label>
                <Select value={newRequest.kind} onValueChange={(v) => setNewRequest({ ...newRequest, kind: v as DataRequestKind })}>
                  <SelectTrigger id="dr-kind"><SelectValue /></SelectTrigger>
                  <SelectContent>{(Object.keys(DATA_REQUEST_KINDS) as DataRequestKind[]).map((k) => <SelectItem key={k} value={k}>{DATA_REQUEST_KINDS[k]}</SelectItem>)}</SelectContent>
                </Select></div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="space-y-1"><Label htmlFor="dr-received">Received on *</Label>
                  <Input id="dr-received" type="date" value={newRequest.received_on} onChange={(e) => setNewRequest({ ...newRequest, received_on: e.target.value })} /></div>
                <div className="space-y-1"><Label htmlFor="dr-by">Asked by</Label>
                  <Select value={newRequest.requested_by} onValueChange={(v) => setNewRequest({ ...newRequest, requested_by: v as DataRequest['requested_by'] })}>
                    <SelectTrigger id="dr-by"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="patient">The patient</SelectItem>
                      <SelectItem value="substitute_decision_maker">Substitute decision-maker</SelectItem>
                    </SelectContent>
                  </Select></div>
              </div>
              <div className="space-y-1"><Label htmlFor="dr-details">Details</Label>
                <Textarea id="dr-details" value={newRequest.details} onChange={(e) => setNewRequest({ ...newRequest, details: e.target.value })} placeholder="E.g. wants all visit notes since 2022, emailed to them." /></div>
              {newRequest.received_on && <p className="text-sm text-muted-foreground">Respond by {dataRequestDueDate(newRequest.received_on, province)}.</p>}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setNewRequest(null)}>Cancel</Button>
            <Button disabled={saving} onClick={() => void saveNew()}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!responding} onOpenChange={(o) => !o && setResponding(null)}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Respond: {responding ? DATA_REQUEST_KINDS[responding.request.kind] : ''}</DialogTitle></DialogHeader>
          {responding && (
            <div className="grid gap-4">
              <p className="text-sm">{patientName(responding.request.patient_id)} · received {responding.request.received_on} · respond by {dataRequestDueDate(responding.request.received_on, responding.request.province)}</p>
              {responding.request.kind === 'export' && (
                <div className="space-y-2">
                  <Button variant="outline" disabled={exporting} onClick={() => void exportForRequest()}>
                    <Download className="w-4 h-4 mr-2" />{exporting ? 'Preparing…' : responding.exported_on ? 'Download again' : 'Download the record'}
                  </Button>
                  <p className="text-xs text-muted-foreground">
                    {responding.exported_on ? `Downloaded ${responding.exported_on}. ` : ''}
                    The same right-of-access bundle as “Export record bundle” on the chart. Send it to the patient securely.
                  </p>
                </div>
              )}
              {responding.assessment && (
                <div className={`rounded-md border p-3 text-sm ${responding.assessment.withinRetention ? 'border-destructive/50' : ''}`} role="note">
                  {responding.assessment.legalHold ? (
                    <p>This chart is under a legal hold and cannot be deleted.</p>
                  ) : responding.assessment.withinRetention ? (
                    <p>The clinical record must be kept until at least <strong>{responding.assessment.retainUntil}</strong>. Refuse deletion of the record, or record what you did remove (e.g. stopped reminders and marketing, archived the chart) as partly done. The patient may ask for a correction or add a statement of disagreement instead.</p>
                  ) : (
                    <p>The retention period ended on {responding.assessment.retainUntil}. The record may be securely destroyed; contact support to purge the chart, then mark this done.</p>
                  )}
                  <p className="text-xs text-muted-foreground mt-1">{retentionBasis(responding.request.province)}</p>
                </div>
              )}
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="space-y-1"><Label htmlFor="dr-status">Outcome</Label>
                  <Select value={responding.status} onValueChange={(v) => setResponding({ ...responding, status: v as DataRequestStatus })}>
                    <SelectTrigger id="dr-status"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="open">{DATA_REQUEST_STATUSES.open}</SelectItem>
                      {dataRequestOutcomes(responding.request.kind, withinRetention).map((s) => <SelectItem key={s} value={s}>{DATA_REQUEST_STATUSES[s]}</SelectItem>)}
                    </SelectContent>
                  </Select></div>
                <div className="space-y-1"><Label htmlFor="dr-responded">Patient told on</Label>
                  <Input id="dr-responded" type="date" value={responding.responded_on} onChange={(e) => setResponding({ ...responding, responded_on: e.target.value })} /></div>
              </div>
              <div className="space-y-1"><Label htmlFor="dr-note">Reason / what was done</Label>
                <Textarea id="dr-note" value={responding.response_note} onChange={(e) => setResponding({ ...responding, response_note: e.target.value })}
                  placeholder="E.g. record kept: CPSO retention to 2036. Reminders and marketing stopped." />
                {responding.status !== 'open' && responding.status !== 'fulfilled' && (
                  <p className="text-xs text-muted-foreground">Tell the patient the reason and that they may complain to the {breachRegulator(responding.request.province)}.</p>
                )}
              </div>
              {problem && <p className="text-sm text-destructive" role="alert">{problem}</p>}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setResponding(null)}>Cancel</Button>
            <Button disabled={saving || !!problem} onClick={() => void saveResponse()}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
