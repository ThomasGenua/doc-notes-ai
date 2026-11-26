import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from 'react';
import { AlertTriangle, CheckCircle2, Download, FileText, Plus, Trash2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import {
  CLAIM_STATUS_LABELS,
  claimTotalCents,
  fetchBatches,
  fetchClaims,
  fetchReconciliation,
  formatCents,
  generateBatch,
  healthNumberValid,
  importRemittance,
  loadProviderParticulars,
  markBatchSubmitted,
  saveProviderParticulars,
  validateClaimRemote,
  type OhipClaim,
  type OhipClaimBatch,
  type OhipProviderParticulars,
  type OhipReconciliation,
  type OhipServiceItem,
} from '@/lib/ohip';
import {
  OHIP_STALE_WARNING_DAYS,
  claimPrefill,
  daysUntilStale,
  ontarioDate,
  serviceDateFor,
  unbilledCutoff,
  unbilledSignedNotes,
  type ClaimPatient,
  type SignedNoteRow,
} from '@/lib/ohipFromNote';

/**
 * OHIP claims and the MC EDT file.
 *
 * The ministry takes claims as a fixed-width batch file uploaded through the
 * clinician's GO Secure account — there is no API to call. So the workflow
 * this screen tells the truth about is: build claims, generate the file,
 * download it, upload it yourself, and attest that upload. "Submitted" is
 * always the clinician's statement, never this screen's guess.
 */

interface PatientOption {
  id: string;
  name: string;
  dob: string | null;
}

interface ClaimForm {
  /** The signed note this claim bills, when started from one. */
  noteId: string;
  patientId: string;
  healthNumber: string;
  versionCode: string;
  patientDob: string;
  paymentProgram: 'HCP' | 'RMB';
  payee: 'P' | 'S';
  referringProviderNumber: string;
  items: OhipServiceItem[];
}

const EMPTY_ITEM: OhipServiceItem = {
  feeCode: '',
  feeCents: 0,
  services: 1,
  serviceDate: new Date().toISOString().slice(0, 10),
  diagnosticCode: '',
};

const EMPTY_FORM: ClaimForm = {
  noteId: '',
  patientId: '',
  healthNumber: '',
  versionCode: '',
  patientDob: '',
  paymentProgram: 'HCP',
  payee: 'P',
  referringProviderNumber: '',
  items: [{ ...EMPTY_ITEM }],
};

function statusVariant(status: OhipClaim['status']): 'default' | 'secondary' | 'destructive' | 'outline' {
  if (status === 'paid') return 'default';
  if (status === 'rejected') return 'destructive';
  if (status === 'draft') return 'outline';
  return 'secondary';
}

export function OhipClaimsView() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [claims, setClaims] = useState<OhipClaim[]>([]);
  const [batches, setBatches] = useState<OhipClaimBatch[]>([]);
  const [patients, setPatients] = useState<PatientOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState<ClaimForm>({ ...EMPTY_FORM, items: [{ ...EMPTY_ITEM }] });
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [particulars, setParticulars] = useState<OhipProviderParticulars>(loadProviderParticulars);
  const [generating, setGenerating] = useState(false);
  // Batch file content exists only at generation time; the ledger keeps the
  // hash. Kept here so the download button works until the screen unmounts.
  const [lastFile, setLastFile] = useState<{ batchId: string; fileName: string; content: string } | null>(null);
  // Signed notes in the last six months with no claim yet, and what the chart
  // holds to pre-fill a claim for each.
  const [unbilled, setUnbilled] = useState<SignedNoteRow[]>([]);
  const [claimPatients, setClaimPatients] = useState<Map<string, ClaimPatient>>(new Map());
  const [visitTimes, setVisitTimes] = useState<Map<string, string>>(new Map());
  // The ministry's answer for one billing period. Importing is explicit — a
  // file the clinician downloaded from MC EDT — and the panel only ever reads
  // the reconciliation; it does not rewrite claim amounts.
  const [remitPeriod, setRemitPeriod] = useState(() =>
    ontarioDate(new Date().toISOString()).slice(0, 7).replace('-', ''),
  );
  const [reconciliation, setReconciliation] = useState<OhipReconciliation | null>(null);
  const [remitLoading, setRemitLoading] = useState(false);
  const [importingRemit, setImportingRemit] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const [claimsResult, batchesResult, patientsResult, notesResult] = await Promise.all([
      fetchClaims(),
      fetchBatches(),
      supabase.from('patients').select('id, first_name, last_name, date_of_birth, health_card_number, health_card_province').order('last_name'),
      supabase.from('patient_notes').select('id, patient_id, appointment_id, signed_at, created_at')
        .not('signed_at', 'is', null).gte('signed_at', unbilledCutoff(new Date())).order('created_at').limit(200),
    ]);
    if (claimsResult.error) toast({ title: 'Could not load claims', description: claimsResult.error, variant: 'destructive' });
    setClaims(claimsResult.data);
    if (batchesResult.error) toast({ title: 'Could not load batches', description: batchesResult.error, variant: 'destructive' });
    setBatches(batchesResult.data);
    const patientRows = (patientsResult.data ?? []) as { id: string; first_name: string; last_name: string; date_of_birth: string | null }[];
    setPatients(patientRows.map((p) => ({ id: p.id, name: `${p.last_name}, ${p.first_name}`, dob: p.date_of_birth })));
    setClaimPatients(new Map((patientRows as unknown as ClaimPatient[]).map((p) => [p.id, p])));
    if (notesResult.error) toast({ title: 'Could not load signed notes', description: notesResult.error.message, variant: 'destructive' });
    // Without the claims list every signed note would look unbilled.
    const open = claimsResult.error ? [] : unbilledSignedNotes((notesResult.data ?? []) as unknown as SignedNoteRow[], claimsResult.data);
    setUnbilled(open);
    const visitIds = [...new Set(open.map((n) => n.appointment_id).filter((v): v is string => Boolean(v)))];
    if (visitIds.length) {
      const { data: visits } = await supabase.from('appointments').select('id, scheduled_at').in('id', visitIds);
      setVisitTimes(new Map(((visits ?? []) as { id: string; scheduled_at: string }[]).map((v) => [v.id, v.scheduled_at])));
    } else setVisitTimes(new Map());
    setLoading(false);
  }, [toast]);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  const loadReconciliation = useCallback(
    async (period: string) => {
      if (!/^\d{6}$/.test(period)) {
        setReconciliation(null);
        return;
      }
      setRemitLoading(true);
      const { data, error } = await fetchReconciliation(period);
      setRemitLoading(false);
      if (error) {
        toast({ title: 'Could not load reconciliation', description: error.message, variant: 'destructive' });
        return;
      }
      setReconciliation(data);
    },
    [toast],
  );

  useEffect(() => {
    if (user) void loadReconciliation(remitPeriod);
  }, [user, remitPeriod, loadReconciliation]);

  const patientName = useMemo(() => {
    const index = new Map(patients.map((p) => [p.id, p.name]));
    return (id: string) => index.get(id) ?? 'Unknown patient';
  }, [patients]);

  const readyClaims = claims.filter((c) => c.status === 'ready');
  const selectedIds = readyClaims.filter((c) => selected[c.id]).map((c) => c.id);

  const formIssues = useMemo(() => {
    const issues: string[] = [];
    if (!form.patientId) issues.push('Choose a patient');
    if (form.healthNumber && !healthNumberValid(form.healthNumber)) {
      issues.push('Health number fails its check digit');
    }
    if (!form.patientDob) issues.push('Date of birth is required');
    if (form.items.some((i) => !i.feeCode)) issues.push('Every item needs a fee code');
    return issues;
  }, [form]);

  const saveClaim = async (markReady: boolean) => {
    if (!user) return;
    setSaving(true);

    if (markReady) {
      // The server's validator is the authority; run it before promising the
      // claim is ready for a file.
      const { data, error } = await validateClaimRemote({
        healthNumber: form.healthNumber,
        versionCode: form.versionCode.toUpperCase(),
        patientDob: form.patientDob,
        paymentProgram: form.paymentProgram,
        payee: form.payee,
        referringProviderNumber: form.referringProviderNumber || undefined,
        items: form.items,
      });
      if (error) {
        toast({ title: 'Validation unavailable', description: error.message, variant: 'destructive' });
        setSaving(false);
        return;
      }
      if (data && data.issues.length > 0) {
        toast({ title: 'Claim not ready', description: data.issues.join('; '), variant: 'destructive' });
        setSaving(false);
        return;
      }
    }

    const { error } = await supabase.from('ohip_claims').insert({
      physician_id: user.id,
      patient_id: form.patientId,
      health_number: form.healthNumber,
      version_code: form.versionCode.toUpperCase(),
      patient_dob: form.patientDob,
      payment_program: form.paymentProgram,
      payee: form.payee,
      referring_provider_number: form.referringProviderNumber,
      items: form.items,
      status: markReady ? 'ready' : 'draft',
      note_id: form.noteId || null,
    });
    setSaving(false);
    if (error) {
      toast({ title: 'Claim not saved', description: error.message, variant: 'destructive' });
      return;
    }
    toast({ title: markReady ? 'Claim ready to batch' : 'Draft saved' });
    setDialogOpen(false);
    setForm({ ...EMPTY_FORM, items: [{ ...EMPTY_ITEM }] });
    void load();
  };

  const setClaimStatus = async (claim: OhipClaim, status: OhipClaim['status'], disposition?: string) => {
    const { error } = await supabase
      .from('ohip_claims')
      .update({ status, ...(disposition !== undefined ? { disposition } : {}) })
      .eq('id', claim.id);
    if (error) {
      toast({ title: 'Update refused', description: error.message, variant: 'destructive' });
      return;
    }
    void load();
  };

  const deleteDraft = async (claim: OhipClaim) => {
    const { error } = await supabase.from('ohip_claims').delete().eq('id', claim.id);
    if (error) {
      toast({ title: 'Delete refused', description: error.message, variant: 'destructive' });
      return;
    }
    toast({ title: 'Draft deleted' });
    void load();
  };

  const downloadFile = (fileName: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=us-ascii' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const onGenerate = async () => {
    if (selectedIds.length === 0) return;
    saveProviderParticulars(particulars);
    setGenerating(true);
    const { data, error } = await generateBatch(selectedIds, particulars);
    setGenerating(false);
    if (error || !data) {
      toast({ title: 'Batch not generated', description: error?.message ?? 'Unknown error', variant: 'destructive' });
      return;
    }
    setLastFile({ batchId: data.batchId, fileName: data.fileName, content: data.content });
    downloadFile(data.fileName, data.content);
    setSelected({});
    toast({
      title: `Generated ${data.fileName}`,
      description: `${data.claimCount} claim(s), ${formatCents(data.totalFeeCents)}. Upload it through MC EDT, then attest below.`,
    });
    void load();
  };

  const onAttest = async (batch: OhipClaimBatch) => {
    const { data, error } = await markBatchSubmitted(batch.id);
    if (error || !data?.ok) {
      toast({ title: 'Could not record submission', description: error?.message ?? 'Unknown error', variant: 'destructive' });
      return;
    }
    toast({ title: 'Recorded as submitted to MC EDT' });
    void load();
  };

  const onImportRemittance = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setImportingRemit(true);
    const text = await file.text();
    const { data, error } = await importRemittance(text);
    setImportingRemit(false);
    // Clear the control so choosing the same file again is possible; the
    // server still treats the re-import as a no-op by file hash.
    input.value = '';
    if (error || !data) {
      toast({
        title: 'Remittance not imported',
        description: error?.message ?? 'Unknown error',
        variant: 'destructive',
      });
      return;
    }
    setRemitPeriod(data.period);
    toast({
      title: data.imported ? 'Remittance imported' : 'Already imported',
      description: `${data.lineCount} line(s): ${data.matchedCount} matched, ${data.unmatchedCount} unmatched, ${data.ambiguousCount} ambiguous.`,
    });
    if (data.warnings.length) {
      toast({
        title: `${data.warnings.length} line(s) skipped`,
        description: data.warnings.slice(0, 3).join(' · '),
      });
    }
    void load();
    void loadReconciliation(data.period);
  };

  const startClaimFromNote = (note: SignedNoteRow) => {
    const patient = note.patient_id ? claimPatients.get(note.patient_id) : undefined;
    if (!patient) return;
    const prefill = claimPrefill(note, patient, note.appointment_id ? visitTimes.get(note.appointment_id) : null);
    setForm({
      ...EMPTY_FORM,
      noteId: prefill.noteId,
      patientId: prefill.patientId,
      healthNumber: prefill.healthNumber,
      versionCode: prefill.versionCode,
      patientDob: prefill.patientDob,
      items: [{ ...EMPTY_ITEM, serviceDate: prefill.serviceDate }],
    });
    setDialogOpen(true);
  };

  const updateItem = (index: number, patch: Partial<OhipServiceItem>) => {
    setForm((prev) => ({
      ...prev,
      items: prev.items.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    }));
  };

  return (
    <div className="p-4 md:p-6 space-y-6">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-foreground">OHIP Claims</h1>
          <p className="text-sm text-muted-foreground mt-1 max-w-2xl">
            Claims become a fixed-width batch file you upload through MC EDT in GO Secure.
            Generating a file is not a submission — attest the upload on its batch, and mark
            outcomes from the remittance advice.
          </p>
        </div>
        <Button className="min-h-11" onClick={() => { setForm({ ...EMPTY_FORM, items: [{ ...EMPTY_ITEM }] }); setDialogOpen(true); }}>
          <Plus className="w-4 h-4 mr-2" />
          New Claim
        </Button>
      </div>

      <div className="rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm flex gap-2">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
        <span>
          The file layout follows the ministry&apos;s v03 claims format but has not been
          conformance-tested. Before billing real encounters, submit a test batch through the
          MC EDT test environment and reconcile the batch edit report.
        </span>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Provider particulars (printed into every batch)</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="space-y-1">
            <Label htmlFor="ohip-provider">Billing number</Label>
            <Input id="ohip-provider" value={particulars.providerNumber} maxLength={6}
              placeholder="6 digits"
              onChange={(e) => setParticulars({ ...particulars, providerNumber: e.target.value.replace(/\D/g, '') })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ohip-group">Group number</Label>
            <Input id="ohip-group" value={particulars.groupNumber} maxLength={4}
              placeholder="0000 if solo"
              onChange={(e) => setParticulars({ ...particulars, groupNumber: e.target.value.toUpperCase() })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ohip-specialty">Specialty</Label>
            <Input id="ohip-specialty" value={particulars.specialtyCode} maxLength={2}
              placeholder="00 = family"
              onChange={(e) => setParticulars({ ...particulars, specialtyCode: e.target.value.replace(/\D/g, '') })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ohip-office">MOH office</Label>
            <Input id="ohip-office" value={particulars.mohOfficeCode} maxLength={1}
              placeholder="Letter"
              onChange={(e) => setParticulars({ ...particulars, mohOfficeCode: e.target.value.toUpperCase() })} />
          </div>
        </CardContent>
      </Card>

      <Card id="signed-unbilled" className="scroll-mt-6">
        <CardHeader>
          <CardTitle className="text-base">Signed visits not billed yet</CardTitle>
          <p className="text-sm text-muted-foreground">
            Signed notes from the last six months with no OHIP claim. Start claim fills in the patient,
            health card and visit date from the chart; you add the fee and diagnostic codes.
          </p>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : unbilled.length === 0 ? (
            <p className="text-sm text-muted-foreground">Every signed note from the last six months has a claim.</p>
          ) : (
            <ul className="divide-y divide-border" aria-label="Signed visits not billed yet">
              {unbilled.map((note) => {
                const serviceDate = serviceDateFor(note, note.appointment_id ? visitTimes.get(note.appointment_id) : null);
                const left = daysUntilStale(serviceDate, ontarioDate(new Date().toISOString()));
                const patient = note.patient_id ? claimPatients.get(note.patient_id) : undefined;
                const noCard = !patient?.health_card_number || patient.health_card_province !== 'ON';
                return (
                  <li key={note.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">{note.patient_id ? patientName(note.patient_id) : 'Unknown patient'}</p>
                      <p className="text-xs text-muted-foreground">
                        Visit {serviceDate}
                        {noCard && ' · no Ontario health card on file'}
                        {left <= OHIP_STALE_WARNING_DAYS && <span className="text-destructive"> · {left} days left to bill</span>}
                      </p>
                    </div>
                    <Button size="sm" variant="outline" className="min-h-11" disabled={!patient} onClick={() => startClaimFromNote(note)}>
                      Start claim
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <CardTitle className="text-base">Claims</CardTitle>
          <Button
            size="sm"
            className="min-h-11"
            disabled={selectedIds.length === 0 || generating}
            onClick={onGenerate}
          >
            <FileText className="w-4 h-4 mr-2" />
            Generate MC EDT file ({selectedIds.length})
          </Button>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : claims.length === 0 ? (
            <p className="text-sm text-muted-foreground">No claims yet. Create one from a visit.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8" />
                  <TableHead>Patient</TableHead>
                  <TableHead>Health no.</TableHead>
                  <TableHead>Items</TableHead>
                  <TableHead>Total</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {claims.map((claim) => (
                  <TableRow key={claim.id}>
                    <TableCell>
                      {claim.status === 'ready' && (
                        <Checkbox
                          checked={!!selected[claim.id]}
                          onCheckedChange={(checked) =>
                            setSelected((prev) => ({ ...prev, [claim.id]: checked === true }))
                          }
                          aria-label="Include in batch"
                        />
                      )}
                    </TableCell>
                    <TableCell>{patientName(claim.patient_id)}</TableCell>
                    <TableCell className="font-mono text-xs">
                      {claim.health_number}
                      {claim.version_code ? ` ${claim.version_code}` : ''}
                    </TableCell>
                    <TableCell>{claim.items.length}</TableCell>
                    <TableCell>{formatCents(claimTotalCents(claim))}</TableCell>
                    <TableCell>
                      <Badge variant={statusVariant(claim.status)}>{CLAIM_STATUS_LABELS[claim.status]}</Badge>
                      {claim.disposition && (
                        <p className="text-xs text-muted-foreground mt-1">{claim.disposition}</p>
                      )}
                    </TableCell>
                    <TableCell className="text-right space-x-1">
                      {claim.status === 'draft' && (
                        <>
                          <Button variant="outline" size="sm" onClick={() => void setClaimStatus(claim, 'ready')}>
                            Mark ready
                          </Button>
                          <Button variant="ghost" size="icon" onClick={() => void deleteDraft(claim)} aria-label="Delete draft">
                            <Trash2 className="w-4 h-4 text-destructive" />
                          </Button>
                        </>
                      )}
                      {claim.status === 'ready' && (
                        <Button variant="ghost" size="sm" onClick={() => void setClaimStatus(claim, 'draft')}>
                          Back to draft
                        </Button>
                      )}
                      {claim.status === 'submitted' && (
                        <>
                          <Button variant="outline" size="sm" onClick={() => void setClaimStatus(claim, 'paid', 'Paid per remittance advice')}>
                            Paid
                          </Button>
                          <Button variant="outline" size="sm" onClick={() => {
                            const reason = window.prompt('Rejection reason (from the batch edit report / RA):') ?? '';
                            if (reason.trim()) void setClaimStatus(claim, 'rejected', reason.trim());
                          }}>
                            Rejected
                          </Button>
                        </>
                      )}
                      {claim.status === 'rejected' && (
                        <Button variant="outline" size="sm" onClick={() => void setClaimStatus(claim, 'draft')}>
                          Reopen as draft
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Generated batches</CardTitle>
        </CardHeader>
        <CardContent>
          {batches.length === 0 ? (
            <p className="text-sm text-muted-foreground">No batch files generated yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>File</TableHead>
                  <TableHead>Claims</TableHead>
                  <TableHead>Total</TableHead>
                  <TableHead>SHA-256</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {batches.map((batch) => (
                  <TableRow key={batch.id}>
                    <TableCell className="font-mono text-xs">{batch.file_name}</TableCell>
                    <TableCell>{batch.claim_count}</TableCell>
                    <TableCell>{formatCents(batch.total_fee_cents)}</TableCell>
                    <TableCell className="font-mono text-xs">{batch.file_sha256.slice(0, 12)}…</TableCell>
                    <TableCell>
                      {batch.status === 'submitted' ? (
                        <span className="inline-flex items-center gap-1 text-sm">
                          <CheckCircle2 className="w-4 h-4 text-success" /> Submitted
                        </span>
                      ) : (
                        <Badge variant="secondary">Awaiting upload</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right space-x-1">
                      {lastFile?.batchId === batch.id && (
                        <Button variant="outline" size="sm" onClick={() => downloadFile(lastFile.fileName, lastFile.content)}>
                          <Download className="w-4 h-4 mr-1" /> Download again
                        </Button>
                      )}
                      {batch.status === 'generated' && (
                        <Button size="sm" onClick={() => void onAttest(batch)}>
                          <Upload className="w-4 h-4 mr-1" /> I uploaded this to MC EDT
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          <p className="text-xs text-muted-foreground mt-3">
            The file is offered for download only when it is generated; the ledger keeps its
            SHA-256, not its contents. Upload through GO Secure → MC EDT → Upload, then attest here.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Remittance</CardTitle>
          <p className="text-sm text-muted-foreground">
            Import the ministry&apos;s batch edit report or remittance advice for a billing period.
            The import is a ledger of what arrived: it never changes a claim&apos;s amounts or status.
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <Label htmlFor="remit-period">Billing period</Label>
              <Input
                id="remit-period"
                value={remitPeriod}
                maxLength={6}
                inputMode="numeric"
                placeholder="YYYYMM"
                className="w-32"
                onChange={(e) => setRemitPeriod(e.target.value.replace(/\D/g, '').slice(0, 6))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="remit-file">Batch edit report or remittance advice</Label>
              <Input
                id="remit-file"
                type="file"
                accept=".json,.txt,application/json,text/plain"
                disabled={importingRemit}
                onChange={(e) => void onImportRemittance(e)}
              />
            </div>
            {importingRemit && <p className="text-sm text-muted-foreground">Importing…</p>}
            {remitLoading && <p className="text-sm text-muted-foreground">Loading period…</p>}
          </div>
          <p className="text-xs text-muted-foreground">
            The importer reads a labelled synthetic reconciliation document until a real MC EDT
            sample is supplied; the fixed-width ministry layout is not implemented yet.
          </p>

          {reconciliation && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="rounded-md border border-border p-3">
                  <p className="text-xs text-muted-foreground">Paid</p>
                  <p className="text-lg font-semibold">{formatCents(reconciliation.totals.paidCents)}</p>
                </div>
                <div className="rounded-md border border-border p-3">
                  <p className="text-xs text-muted-foreground">Rejected</p>
                  <p className="text-lg font-semibold">{formatCents(reconciliation.totals.rejectedCents)}</p>
                </div>
                <div className="rounded-md border border-border p-3">
                  <p className="text-xs text-muted-foreground">Adjusted</p>
                  <p className="text-lg font-semibold">{formatCents(reconciliation.totals.adjustedCents)}</p>
                </div>
                <div className="rounded-md border border-border p-3">
                  <p className="text-xs text-muted-foreground">Lines</p>
                  <p className="text-lg font-semibold">{reconciliation.counts.lines}</p>
                </div>
              </div>

              <p className="text-sm">
                {reconciliation.counts.matched} matched · {reconciliation.counts.unmatched} unmatched ·{' '}
                {reconciliation.counts.ambiguous} ambiguous
              </p>
              {reconciliation.counts.unmatched + reconciliation.counts.ambiguous > 0 && (
                <p className="text-sm text-destructive">
                  Unmatched and ambiguous lines are recorded but never assigned to a claim.
                </p>
              )}

              <div className="space-y-1">
                <p className="text-sm font-medium">Top rejection codes</p>
                {reconciliation.topRejectionCodes.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No rejections in this period.</p>
                ) : (
                  <ul className="divide-y divide-border" aria-label="Top rejection codes">
                    {reconciliation.topRejectionCodes.map((code) => (
                      <li key={code.code} className="flex items-center justify-between gap-2 py-1.5">
                        <span className="font-mono text-sm">{code.code}</span>
                        <span className="text-sm text-muted-foreground">
                          {code.count} claim(s) · {formatCents(code.submittedCents)} submitted
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-md border border-warning/50 bg-warning/10 p-3 text-sm flex flex-wrap items-center justify-between gap-2">
                <span>
                  Signed visits in this period with no claim:{' '}
                  <strong>{reconciliation.signedUnbilled.count}</strong>
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-11"
                  onClick={() => document.getElementById('signed-unbilled')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                >
                  Review signed visits
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>New OHIP claim</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid md:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>Patient</Label>
                <Select
                  value={form.patientId}
                  onValueChange={(id) => {
                    const patient = patients.find((p) => p.id === id);
                    setForm((prev) => ({ ...prev, patientId: id, patientDob: patient?.dob ?? prev.patientDob }));
                  }}
                >
                  <SelectTrigger><SelectValue placeholder="Choose patient" /></SelectTrigger>
                  <SelectContent>
                    {patients.map((p) => (
                      <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="claim-dob">Date of birth</Label>
                <Input id="claim-dob" type="date" value={form.patientDob}
                  onChange={(e) => setForm({ ...form, patientDob: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="claim-hn">Health number</Label>
                <Input id="claim-hn" value={form.healthNumber} maxLength={10} inputMode="numeric"
                  placeholder="10 digits"
                  onChange={(e) => setForm({ ...form, healthNumber: e.target.value.replace(/\D/g, '') })} />
                {form.healthNumber.length === 10 && !healthNumberValid(form.healthNumber) && (
                  <p className="text-xs text-destructive">Fails the check digit — re-read the card.</p>
                )}
              </div>
              <div className="space-y-1">
                <Label htmlFor="claim-vc">Version code</Label>
                <Input id="claim-vc" value={form.versionCode} maxLength={2} placeholder="e.g. AB"
                  onChange={(e) => setForm({ ...form, versionCode: e.target.value.toUpperCase().replace(/[^A-Z]/g, '') })} />
              </div>
              <div className="space-y-1">
                <Label>Payment program</Label>
                <Select value={form.paymentProgram} onValueChange={(v) => setForm({ ...form, paymentProgram: v as 'HCP' | 'RMB' })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="HCP">HCP — Ontario patient</SelectItem>
                    <SelectItem value="RMB">RMB — out-of-province</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="claim-ref">Referring provider (optional)</Label>
                <Input id="claim-ref" value={form.referringProviderNumber} maxLength={6} inputMode="numeric"
                  placeholder="6 digits"
                  onChange={(e) => setForm({ ...form, referringProviderNumber: e.target.value.replace(/\D/g, '') })} />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Service items</Label>
                <Button variant="outline" size="sm"
                  onClick={() => setForm((prev) => ({ ...prev, items: [...prev.items, { ...EMPTY_ITEM }] }))}>
                  <Plus className="w-4 h-4 mr-1" /> Add item
                </Button>
              </div>
              {form.items.map((item, index) => (
                <div key={index} className="grid grid-cols-2 md:grid-cols-5 gap-2 items-end border border-border rounded-md p-2">
                  <div className="space-y-1">
                    <Label className="text-xs">Fee code</Label>
                    <Input value={item.feeCode} maxLength={5} placeholder="A007A"
                      onChange={(e) => updateItem(index, { feeCode: e.target.value.toUpperCase() })} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Fee ($)</Label>
                    <Input type="number" min="0" step="0.01" value={item.feeCents ? (item.feeCents / 100).toString() : ''}
                      onChange={(e) => updateItem(index, { feeCents: Math.round(Number(e.target.value || '0') * 100) })} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs"># services</Label>
                    <Input type="number" min="1" max="99" value={item.services}
                      onChange={(e) => updateItem(index, { services: Math.max(1, Math.min(99, Number(e.target.value || '1'))) })} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Service date</Label>
                    <Input type="date" value={item.serviceDate}
                      onChange={(e) => updateItem(index, { serviceDate: e.target.value })} />
                  </div>
                  <div className="flex gap-1 items-end">
                    <div className="space-y-1 flex-1">
                      <Label className="text-xs">Dx code</Label>
                      <Input value={item.diagnosticCode ?? ''} maxLength={4} placeholder="250"
                        onChange={(e) => updateItem(index, { diagnosticCode: e.target.value.toUpperCase() })} />
                    </div>
                    {form.items.length > 1 && (
                      <Button variant="ghost" size="icon" aria-label="Remove item"
                        onClick={() => setForm((prev) => ({ ...prev, items: prev.items.filter((_, i) => i !== index) }))}>
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {formIssues.length > 0 && (
              <ul className="text-xs text-destructive list-disc pl-4 space-y-0.5">
                {formIssues.map((issue) => <li key={issue}>{issue}</li>)}
              </ul>
            )}
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" disabled={saving || formIssues.length > 0} onClick={() => void saveClaim(false)}>
              Save draft
            </Button>
            <Button disabled={saving || formIssues.length > 0} onClick={() => void saveClaim(true)}>
              Validate &amp; mark ready
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
