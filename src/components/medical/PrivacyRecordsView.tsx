import { useCallback, useEffect, useMemo, useState } from 'react';
import { ShieldAlert, Plus, LockKeyhole } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import { api } from '@/lib/api/client';
import {
  BREACH_KINDS, DIRECTIVE_LABELS, breachDuties, breachDutyLabel, breachRegulator, breachRetentionUntil, breachesInYear,
  harmTestLabel, ipcAnnualReportDue, isDirectiveActive,
  type BreachKind, type DirectiveKind, type HarmAssessment,
} from '@/lib/privacyRules';

/**
 * The clinic's privacy breach log and patients' consent directives.
 *
 * Breach records cannot be deleted from here (or by the API): PIPEDA keeps
 * them 24 months and Quebec five years. A directive is ended by recording the
 * day it was withdrawn, so the chart keeps what was in force when.
 */

interface Breach {
  id: string;
  province: string | null;
  discovered_on: string;
  occurred_on: string | null;
  kind: BreachKind;
  summary: string;
  information_involved: string | null;
  people_affected: number | null;
  containment: string | null;
  significant_harm: HarmAssessment;
  harm_rationale: string | null;
  ipc_criteria_met: boolean | null;
  patients_notified_on: string | null;
  regulator_notified_on: string | null;
  regulator_reference: string | null;
  closed_on: string | null;
}

interface Directive {
  id: string;
  patient_id: string;
  directive: DirectiveKind;
  scope: string;
  instructed_by: 'patient' | 'substitute_decision_maker';
  effective_on: string;
  withdrawn_on: string | null;
}

const today = () => new Date().toLocaleDateString('en-CA');
const blank = (v: string) => (v.trim() ? v.trim() : null);

type BreachForm = Omit<Breach, 'id' | 'province' | 'people_affected' | 'ipc_criteria_met'> & { people_affected: string; ipc_criteria_met: 'unknown' | 'yes' | 'no' };
const emptyBreach = (): BreachForm => ({
  discovered_on: today(), occurred_on: '', kind: 'misdirected', summary: '', information_involved: '', people_affected: '',
  containment: '', significant_harm: 'not_assessed', harm_rationale: '', ipc_criteria_met: 'unknown',
  patients_notified_on: '', regulator_notified_on: '', regulator_reference: '', closed_on: '',
});

export function PrivacyRecordsView() {
  const { user } = useAuth();
  const { toast } = useToast();
  const province = typeof user?.user_metadata?.province === 'string' ? user.user_metadata.province : null;
  const ontario = province === 'ON';
  const [breaches, setBreaches] = useState<Breach[]>([]);
  const [directives, setDirectives] = useState<Directive[]>([]);
  const [patients, setPatients] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<{ id: string | null; form: BreachForm } | null>(null);
  const [saving, setSaving] = useState(false);
  const [newDirective, setNewDirective] = useState<{ patient_id: string; directive: DirectiveKind; scope: string; instructed_by: Directive['instructed_by']; effective_on: string } | null>(null);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    const [b, d, p] = await Promise.all([
      api.from('privacy_breaches').select('*').eq('physician_id', user.id).order('discovered_on', { ascending: false }),
      api.from('consent_directives').select('*').eq('physician_id', user.id).order('effective_on', { ascending: false }),
      api.from('patients').select('id, first_name, last_name').eq('physician_id', user.id).order('last_name'),
    ]);
    if (b.error || d.error) toast({ title: 'Could not load privacy records', description: (b.error ?? d.error)?.message, variant: 'destructive' });
    setBreaches((b.data ?? []) as Breach[]);
    setDirectives((d.data ?? []) as Directive[]);
    setPatients(((p.data ?? []) as { id: string; first_name: string; last_name: string }[]).map((r) => ({ id: r.id, name: `${r.last_name}, ${r.first_name}` })));
    setLoading(false);
  }, [user, toast]);

  useEffect(() => { void load(); }, [load]);

  const patientName = useMemo(() => {
    const index = new Map(patients.map((p) => [p.id, p.name]));
    return (id: string) => index.get(id) ?? 'Unknown patient';
  }, [patients]);

  const report = ipcAnnualReportDue(today());
  const reportCount = breachesInYear(breaches, report.forYear).length;

  const openBreach = (b?: Breach) => setEditing(b ? {
    id: b.id,
    form: {
      ...b, occurred_on: b.occurred_on ?? '', information_involved: b.information_involved ?? '', containment: b.containment ?? '',
      harm_rationale: b.harm_rationale ?? '', patients_notified_on: b.patients_notified_on ?? '', regulator_notified_on: b.regulator_notified_on ?? '',
      regulator_reference: b.regulator_reference ?? '', closed_on: b.closed_on ?? '',
      people_affected: b.people_affected == null ? '' : String(b.people_affected),
      ipc_criteria_met: b.ipc_criteria_met == null ? 'unknown' : b.ipc_criteria_met ? 'yes' : 'no',
    },
  } : { id: null, form: emptyBreach() });

  const saveBreach = async () => {
    if (!user || !editing) return;
    const f = editing.form;
    if (!f.summary.trim() || !f.discovered_on) {
      toast({ title: 'Missing information', description: 'Add the date it was discovered and what happened.', variant: 'destructive' });
      return;
    }
    const row = {
      physician_id: user.id,
      province,
      discovered_on: f.discovered_on,
      occurred_on: f.occurred_on || null,
      kind: f.kind,
      summary: f.summary.trim(),
      information_involved: blank(f.information_involved ?? ''),
      people_affected: f.people_affected.trim() ? Math.max(0, Math.floor(Number(f.people_affected))) : null,
      containment: blank(f.containment ?? ''),
      significant_harm: f.significant_harm,
      harm_rationale: blank(f.harm_rationale ?? ''),
      ipc_criteria_met: f.ipc_criteria_met === 'unknown' ? null : f.ipc_criteria_met === 'yes',
      patients_notified_on: f.patients_notified_on || null,
      regulator_notified_on: f.regulator_notified_on || null,
      regulator_reference: blank(f.regulator_reference ?? ''),
      closed_on: f.closed_on || null,
    };
    setSaving(true);
    const { error } = editing.id
      ? await api.from('privacy_breaches').update(row).eq('id', editing.id)
      : await api.from('privacy_breaches').insert(row);
    setSaving(false);
    if (error) {
      toast({ title: 'Breach record not saved', description: error.message, variant: 'destructive' });
      return;
    }
    toast({ title: 'Breach record saved' });
    setEditing(null);
    void load();
  };

  const saveDirective = async () => {
    if (!user || !newDirective) return;
    if (!newDirective.patient_id || !newDirective.scope.trim()) {
      toast({ title: 'Missing information', description: 'Choose the patient and describe what is withheld.', variant: 'destructive' });
      return;
    }
    setSaving(true);
    const { error } = await api.from('consent_directives').insert({ ...newDirective, scope: newDirective.scope.trim(), physician_id: user.id });
    setSaving(false);
    if (error) {
      toast({ title: 'Directive not saved', description: error.message, variant: 'destructive' });
      return;
    }
    toast({ title: 'Consent directive recorded' });
    setNewDirective(null);
    void load();
  };

  const withdraw = async (d: Directive) => {
    if (!window.confirm('Record that the patient withdrew this directive today? It stays on file as no longer in force.')) return;
    const { error } = await api.from('consent_directives').update({ withdrawn_on: today() }).eq('id', d.id);
    if (error) {
      toast({ title: 'Not updated', description: error.message, variant: 'destructive' });
      return;
    }
    void load();
  };

  const f = editing?.form;
  const setF = (patch: Partial<BreachForm>) => setEditing((e) => (e ? { ...e, form: { ...e.form, ...patch } } : e));
  const formDuties = f ? breachDuties({
    province, discovered_on: f.discovered_on, significant_harm: f.significant_harm,
    ipc_criteria_met: f.ipc_criteria_met === 'unknown' ? null : f.ipc_criteria_met === 'yes',
    patients_notified_on: f.patients_notified_on || null, regulator_notified_on: f.regulator_notified_on || null, closed_on: f.closed_on || null,
  }) : [];

  return (
    <div className="p-4 md:p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Privacy records</h1>
        <p className="text-sm text-muted-foreground mt-1 max-w-3xl">
          Your privacy breach log and patients’ consent directives, as PHIPA, PIPEDA and Quebec’s Law 25 expect you to keep.
          The prompts here follow those laws but are not legal advice — confirm each decision with your privacy officer.
        </p>
      </div>

      <Tabs defaultValue="breaches">
        <TabsList>
          <TabsTrigger value="breaches">Breach log</TabsTrigger>
          <TabsTrigger value="directives">Consent directives</TabsTrigger>
        </TabsList>

        <TabsContent value="breaches" className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <p className="text-sm text-muted-foreground max-w-2xl">
              Record every breach, however small. Reports go to the {breachRegulator(province)}.
              {ontario && ` Annual statistics for ${report.forYear} (${reportCount} recorded) are due to the IPC by ${report.due}.`}
            </p>
            <Button className="min-h-11" onClick={() => openBreach()}><Plus className="w-4 h-4 mr-2" />Record a breach</Button>
          </div>

          {loading ? <p className="text-sm text-muted-foreground">Loading…</p> : breaches.length === 0 ? (
            <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">
              <ShieldAlert className="w-10 h-10 mx-auto mb-3" />No breaches recorded.
            </CardContent></Card>
          ) : (
            <div className="grid gap-3">
              {breaches.map((b) => {
                const duties = breachDuties(b);
                return (
                  <Card key={b.id}>
                    <CardContent className="p-4 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-medium">{BREACH_KINDS[b.kind] ?? b.kind} · discovered {b.discovered_on}</p>
                          <p className="text-sm text-muted-foreground break-words">{b.summary}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          {b.closed_on ? <Badge variant="secondary">Closed {b.closed_on}</Badge> : <Badge variant="outline">Open</Badge>}
                          <Button size="sm" variant="outline" onClick={() => openBreach(b)}>Update</Button>
                        </div>
                      </div>
                      {duties.length > 0 && (
                        <ul className="text-sm text-destructive list-disc pl-5" aria-label="Still to do">
                          {duties.map((d) => <li key={d}>{breachDutyLabel(d, b.province)}</li>)}
                        </ul>
                      )}
                      <p className="text-xs text-muted-foreground">
                        {b.people_affected != null && `${b.people_affected} people affected · `}
                        Keep this record until at least {breachRetentionUntil(b.discovered_on, b.province)}.
                      </p>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </TabsContent>

        <TabsContent value="directives" className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <p className="text-sm text-muted-foreground max-w-2xl">
              A patient (or their substitute decision-maker) can tell you to withhold some or all of their record from other providers.
              A directive in force shows as a warning on the patient’s chart.
            </p>
            <Button className="min-h-11" onClick={() => setNewDirective({ patient_id: '', directive: 'withhold_records', scope: '', instructed_by: 'patient', effective_on: today() })}>
              <Plus className="w-4 h-4 mr-2" />Record a directive
            </Button>
          </div>
          {loading ? <p className="text-sm text-muted-foreground">Loading…</p> : directives.length === 0 ? (
            <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">
              <LockKeyhole className="w-10 h-10 mx-auto mb-3" />No consent directives recorded.
            </CardContent></Card>
          ) : (
            <div className="grid gap-3">
              {directives.map((d) => {
                const active = isDirectiveActive(d, today());
                return (
                  <Card key={d.id}>
                    <CardContent className="p-4 flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium">{patientName(d.patient_id)} · {DIRECTIVE_LABELS[d.directive] ?? d.directive}</p>
                        <p className="text-sm break-words">{d.scope}</p>
                        <p className="text-xs text-muted-foreground">
                          From {d.effective_on}{d.withdrawn_on ? ` to ${d.withdrawn_on}` : ''} · instructed by {d.instructed_by === 'patient' ? 'the patient' : 'substitute decision-maker'}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge variant={active ? 'default' : 'secondary'}>{active ? 'In force' : d.withdrawn_on ? 'Withdrawn' : 'Not yet in force'}</Badge>
                        {!d.withdrawn_on && <Button size="sm" variant="outline" onClick={() => void withdraw(d)}>Patient withdrew it</Button>}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </TabsContent>
      </Tabs>

      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{editing?.id ? 'Update breach record' : 'Record a privacy breach'}</DialogTitle></DialogHeader>
          {f && (
            <div className="grid gap-4">
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="space-y-1"><Label htmlFor="br-discovered">Discovered on *</Label>
                  <Input id="br-discovered" type="date" value={f.discovered_on} onChange={(e) => setF({ discovered_on: e.target.value })} /></div>
                <div className="space-y-1"><Label htmlFor="br-occurred">Happened on (if known)</Label>
                  <Input id="br-occurred" type="date" value={f.occurred_on ?? ''} onChange={(e) => setF({ occurred_on: e.target.value })} /></div>
              </div>
              <div className="space-y-1"><Label htmlFor="br-kind">What kind of breach</Label>
                <Select value={f.kind} onValueChange={(v) => setF({ kind: v as BreachKind })}>
                  <SelectTrigger id="br-kind"><SelectValue /></SelectTrigger>
                  <SelectContent>{(Object.keys(BREACH_KINDS) as BreachKind[]).map((k) => <SelectItem key={k} value={k}>{BREACH_KINDS[k]}</SelectItem>)}</SelectContent>
                </Select></div>
              <div className="space-y-1"><Label htmlFor="br-summary">What happened *</Label>
                <Textarea id="br-summary" value={f.summary} onChange={(e) => setF({ summary: e.target.value })} placeholder="E.g. a lab requisition was faxed to the wrong clinic." /></div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="space-y-1"><Label htmlFor="br-info">Information involved</Label>
                  <Input id="br-info" value={f.information_involved ?? ''} onChange={(e) => setF({ information_involved: e.target.value })} placeholder="Name, health card, lab results…" /></div>
                <div className="space-y-1"><Label htmlFor="br-people">People affected</Label>
                  <Input id="br-people" type="number" min={0} value={f.people_affected} onChange={(e) => setF({ people_affected: e.target.value })} /></div>
              </div>
              <div className="space-y-1"><Label htmlFor="br-contain">Steps taken to contain it</Label>
                <Textarea id="br-contain" value={f.containment ?? ''} onChange={(e) => setF({ containment: e.target.value })} placeholder="E.g. called the clinic, they confirmed the fax was shredded." /></div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="space-y-1"><Label htmlFor="br-harm">{harmTestLabel(province)}?</Label>
                  <Select value={f.significant_harm} onValueChange={(v) => setF({ significant_harm: v as HarmAssessment })}>
                    <SelectTrigger id="br-harm"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="not_assessed">Not assessed yet</SelectItem>
                      <SelectItem value="yes">Yes</SelectItem>
                      <SelectItem value="no">No</SelectItem>
                    </SelectContent>
                  </Select></div>
                {ontario && (
                  <div className="space-y-1"><Label htmlFor="br-ipc">Must be reported to the IPC (O. Reg. 329/04 s. 6.3)?</Label>
                    <Select value={f.ipc_criteria_met} onValueChange={(v) => setF({ ipc_criteria_met: v as BreachForm['ipc_criteria_met'] })}>
                      <SelectTrigger id="br-ipc"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="unknown">Not decided yet</SelectItem>
                        <SelectItem value="yes">Yes</SelectItem>
                        <SelectItem value="no">No</SelectItem>
                      </SelectContent>
                    </Select></div>
                )}
              </div>
              {ontario && (
                <p className="text-xs text-muted-foreground">
                  The IPC must be told when information was stolen, used or shared further after the breach, is part of a pattern,
                  led to discipline of an employee or agent, or is significant. Patients are told of every breach in Ontario, whatever the harm.
                </p>
              )}
              <div className="space-y-1"><Label htmlFor="br-why">Why (the factors you weighed)</Label>
                <Textarea id="br-why" value={f.harm_rationale ?? ''} onChange={(e) => setF({ harm_rationale: e.target.value })} placeholder="Sensitivity of the information, how likely it is to be misused…" /></div>
              <div className="grid sm:grid-cols-3 gap-3">
                <div className="space-y-1"><Label htmlFor="br-pt">Patients notified on</Label>
                  <Input id="br-pt" type="date" value={f.patients_notified_on ?? ''} onChange={(e) => setF({ patients_notified_on: e.target.value })} /></div>
                <div className="space-y-1"><Label htmlFor="br-reg">Commissioner notified on</Label>
                  <Input id="br-reg" type="date" value={f.regulator_notified_on ?? ''} onChange={(e) => setF({ regulator_notified_on: e.target.value })} /></div>
                <div className="space-y-1"><Label htmlFor="br-ref">Their file number</Label>
                  <Input id="br-ref" value={f.regulator_reference ?? ''} onChange={(e) => setF({ regulator_reference: e.target.value })} /></div>
              </div>
              {formDuties.length > 0 && (
                <ul className="text-sm text-destructive list-disc pl-5" aria-label="Still to do">
                  {formDuties.map((d) => <li key={d}>{breachDutyLabel(d, province)}</li>)}
                </ul>
              )}
              <div className="space-y-1 sm:w-1/2"><Label htmlFor="br-closed">Closed on</Label>
                <Input id="br-closed" type="date" value={f.closed_on ?? ''} disabled={formDuties.length > 0} onChange={(e) => setF({ closed_on: e.target.value })} />
                {formDuties.length > 0 && <p className="text-xs text-muted-foreground">Finish the steps above before closing.</p>}
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            <Button disabled={saving} onClick={() => void saveBreach()}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!newDirective} onOpenChange={(o) => !o && setNewDirective(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>Record a consent directive</DialogTitle></DialogHeader>
          {newDirective && (
            <div className="grid gap-4">
              <div className="space-y-1"><Label htmlFor="cd-patient">Patient *</Label>
                <Select value={newDirective.patient_id} onValueChange={(v) => setNewDirective({ ...newDirective, patient_id: v })}>
                  <SelectTrigger id="cd-patient"><SelectValue placeholder="Choose a patient" /></SelectTrigger>
                  <SelectContent>{patients.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                </Select></div>
              <div className="space-y-1"><Label htmlFor="cd-kind">Directive</Label>
                <Select value={newDirective.directive} onValueChange={(v) => setNewDirective({ ...newDirective, directive: v as DirectiveKind })}>
                  <SelectTrigger id="cd-kind"><SelectValue /></SelectTrigger>
                  <SelectContent>{(Object.keys(DIRECTIVE_LABELS) as DirectiveKind[]).map((k) => <SelectItem key={k} value={k}>{DIRECTIVE_LABELS[k]}</SelectItem>)}</SelectContent>
                </Select></div>
              <div className="space-y-1"><Label htmlFor="cd-scope">What is withheld, and from whom *</Label>
                <Textarea id="cd-scope" value={newDirective.scope} onChange={(e) => setNewDirective({ ...newDirective, scope: e.target.value })} placeholder="E.g. mental health notes, not to be shared with Dr. X." /></div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="space-y-1"><Label htmlFor="cd-by">Instructed by</Label>
                  <Select value={newDirective.instructed_by} onValueChange={(v) => setNewDirective({ ...newDirective, instructed_by: v as Directive['instructed_by'] })}>
                    <SelectTrigger id="cd-by"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="patient">The patient</SelectItem>
                      <SelectItem value="substitute_decision_maker">Substitute decision-maker</SelectItem>
                    </SelectContent>
                  </Select></div>
                <div className="space-y-1"><Label htmlFor="cd-from">In force from</Label>
                  <Input id="cd-from" type="date" value={newDirective.effective_on} onChange={(e) => setNewDirective({ ...newDirective, effective_on: e.target.value })} /></div>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setNewDirective(null)}>Cancel</Button>
            <Button disabled={saving} onClick={() => void saveDirective()}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
