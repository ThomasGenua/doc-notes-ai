import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Dna, AlertTriangle, CheckCircle, Upload, Plus, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { LegacyPgxImportDialog } from "./LegacyPgxImportDialog";
import { readLegacyPgxPanels } from "@/lib/legacyPgxPanels";
import {
  PGX_RULES as RULES,
  mapPgxPanelRow,
  type Gene,
  type Phenotype,
  type PGxResult,
  type PGxPanel,
  type PGxPanelRow,
} from "@/utils/pgxRules";

interface PatientOption {
  id: string;
  first_name: string;
  last_name: string;
}

export function PharmacogenomicsView() {
  const { user } = useAuth();
  const [showLegacyImport, setShowLegacyImport] = useState(false);
  const [legacyCount, setLegacyCount] = useState(0);

  useEffect(() => { setLegacyCount(readLegacyPgxPanels().length); }, []);
  const [panels, setPanels] = useState<PGxPanel[]>([]);
  const [patients, setPatients] = useState<PatientOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [checkDrug, setCheckDrug] = useState("");
  const [form, setForm] = useState({ patientId: "", lab: "Lab Genomics", notes: "", results: [] as PGxResult[] });
  const [resultDraft, setResultDraft] = useState<PGxResult>({ gene: "CYP2D6", diplotype: "*1/*4", phenotype: "Intermediate Metabolizer" });

  // On an empty store this used to seed two invented panels for named patients —
  // a CYP2C19 *2/*2 "Poor Metabolizer" call for Emily Johnson noted as "Counseled
  // on clopidogrel alternatives", and a CYP2D6 Ultrarapid call for Michael Chen.
  // No genetic testing was ever run: the phenotypes were written in the browser,
  // yet they fed the CPIC rules here and the prescribing safety panel, so a
  // fabricated result could steer a real antiplatelet or opioid choice. Panels now
  // appear only when a clinician imports one from an actual lab report.
  //
  // Panels also used to be persisted to localStorage and matched to patients by
  // typed name. Unencrypted genetic results in a browser profile sit outside RLS
  // and outside the audit trigger, and a name match would hand one patient's
  // genotype to another patient with a similar name. Both are fixed by reading
  // and writing public.pgx_panels keyed on patients(id).
  useEffect(() => {
    if (user) fetchData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const fetchData = async () => {
    if (!user) return;
    setLoading(true);
    // pgx_panels was added after src/integrations/supabase/types.ts was last
    // generated, so the query builder is cast the way other views here handle
    // tables missing from the generated types.
    const [{ data: pats }, panelRes] = await Promise.all([
      supabase.from("patients").select("id, first_name, last_name").eq("physician_id", user.id).order("last_name"),
      (supabase as any)
        .from("pgx_panels")
        .select("*")
        .eq("physician_id", user.id)
        .order("reported_at", { ascending: false }),
    ]);
    setPatients(pats || []);
    if (panelRes.error) {
      toast.error(`Could not load PGx panels: ${panelRes.error.message}`);
      setPanels([]);
    } else {
      setPanels(((panelRes.data || []) as PGxPanelRow[]).map(mapPgxPanelRow));
    }
    setLoading(false);
  };

  const patientName = (patientId: string) => {
    const p = patients.find((x) => x.id === patientId);
    return p ? `${p.first_name} ${p.last_name}` : "Unknown patient";
  };

  const addResult = () => setForm(f => ({ ...f, results: [...f.results, resultDraft] }));

  const submit = async () => {
    if (!user) return;
    if (!form.patientId || form.results.length === 0) { toast.error("Patient and at least one result required"); return; }
    setSaving(true);
    // physician_id is required by the insert RLS policy (auth.uid() = physician_id).
    const { error } = await (supabase as any).from("pgx_panels").insert({
      patient_id: form.patientId,
      physician_id: user.id,
      lab: form.lab,
      reported_at: new Date().toISOString().slice(0, 10),
      results: form.results,
      notes: form.notes || null,
    });
    setSaving(false);
    if (error) { toast.error(`Could not save panel: ${error.message}`); return; }
    setForm({ patientId: "", lab: "Lab Genomics", notes: "", results: [] });
    setShowForm(false);
    toast.success("PGx panel imported");
    fetchData();
  };

  const removePanel = async (id: string) => {
    const { error } = await (supabase as any).from("pgx_panels").delete().eq("id", id);
    if (error) { toast.error(`Could not delete panel: ${error.message}`); return; }
    if (selected === id) setSelected(null);
    toast.success("PGx panel deleted");
    fetchData();
  };

  const selectedPanel = panels.find(p => p.id === selected);
  const flags = selectedPanel ? RULES.filter(r => selectedPanel.results.some(res => res.gene === r.gene && res.phenotype === r.phenotype)) : [];
  const drugCheckResult = checkDrug && selectedPanel
    ? flags.filter(f => f.drug.toLowerCase().includes(checkDrug.toLowerCase()))
    : [];

  return (
    <div className="flex-1 overflow-auto p-6 space-y-6">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2"><Dna className="w-6 h-6 text-primary" /> Pharmacogenomics (PGx)</h1>
          <p className="text-muted-foreground text-sm">CPIC-aligned gene-drug interaction screening against patient PGx panels.</p>
        </div>
        <Button onClick={() => setShowForm(!showForm)}><Upload className="w-4 h-4 mr-1" /> Import Panel</Button>
      </div>

      {/* Only shown when there is something stranded in this browser. Genetic
          results outside the database are outside RLS and outside the audit
          trigger, and they survive sign-out on a shared workstation — so this
          is surfaced rather than left for someone to find. */}
      {legacyCount > 0 && (
        <Card className="border-warning/40 bg-warning/10">
          <CardContent className="pt-4 flex flex-wrap items-center gap-3">
            <AlertTriangle className="w-4 h-4 text-warning shrink-0" />
            <div className="text-sm flex-1 min-w-[16rem]">
              <strong>{legacyCount} pharmacogenomic panel{legacyCount === 1 ? "" : "s"}</strong> from an
              earlier version are still stored in this browser. They are not on any chart, raise no
              prescribing alerts, and are readable by anyone who uses this machine.
            </div>
            <Button size="sm" onClick={() => setShowLegacyImport(true)}>Review and import</Button>
          </CardContent>
        </Card>
      )}

      <LegacyPgxImportDialog
        open={showLegacyImport}
        onOpenChange={setShowLegacyImport}
        onImported={() => { setLegacyCount(readLegacyPgxPanels().length); void fetchData(); }}
      />

      {showForm && (
        <Card>
          <CardHeader><CardTitle className="text-base">New PGx Panel</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <div className="grid md:grid-cols-2 gap-3">
              <div>
                <Label>Patient</Label>
                {/* A real patient record, not a typed name: the panel row carries a
                    foreign key so alerts can never cross to a similarly named patient. */}
                <Select value={form.patientId} onValueChange={(v) => setForm({ ...form, patientId: v })}>
                  <SelectTrigger><SelectValue placeholder="Select patient" /></SelectTrigger>
                  <SelectContent>
                    {patients.map((p) => (
                      <SelectItem key={p.id} value={p.id}>{p.first_name} {p.last_name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div><Label>Lab</Label><Input value={form.lab} onChange={e => setForm({ ...form, lab: e.target.value })} /></div>
            </div>
            <div className="border rounded p-3 space-y-2">
              <p className="text-sm font-medium">Add Gene Result</p>
              <div className="grid md:grid-cols-4 gap-2">
                <Select value={resultDraft.gene} onValueChange={(v: Gene) => setResultDraft({ ...resultDraft, gene: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{(["CYP2D6","CYP2C19","CYP2C9","VKORC1","TPMT","DPYD","SLCO1B1","HLA-B*5701"] as Gene[]).map(g => <SelectItem key={g} value={g}>{g}</SelectItem>)}</SelectContent>
                </Select>
                <Input value={resultDraft.diplotype} onChange={e => setResultDraft({ ...resultDraft, diplotype: e.target.value })} placeholder="Diplotype" />
                <Select value={resultDraft.phenotype} onValueChange={(v: Phenotype) => setResultDraft({ ...resultDraft, phenotype: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{(["Poor Metabolizer","Intermediate Metabolizer","Normal Metabolizer","Rapid Metabolizer","Ultrarapid Metabolizer","Positive","Negative"] as Phenotype[]).map(p => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent>
                </Select>
                <Button variant="outline" onClick={addResult}><Plus className="w-4 h-4 mr-1" /> Add</Button>
              </div>
              {form.results.length > 0 && (
                <div className="text-xs space-y-1">
                  {form.results.map((r, i) => <div key={i} className="flex justify-between"><span>{r.gene} {r.diplotype}</span><span className="text-muted-foreground">{r.phenotype}</span></div>)}
                </div>
              )}
            </div>
            <Textarea value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} placeholder="Clinical notes" />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setShowForm(false)}>Cancel</Button>
              <Button onClick={submit} disabled={saving || !form.patientId}>
                {saving && <Loader2 className="w-4 h-4 mr-1 animate-spin" />} Save Panel
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-1">
          <CardHeader><CardTitle className="text-base">Patient Panels</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {loading && (
              <p className="text-sm text-muted-foreground flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Loading panels…
              </p>
            )}
            {!loading && panels.length === 0 && (
              <p className="text-sm text-muted-foreground">
                No PGx panels have been imported yet. Use Import Panel to enter the genotype from
                a patient's lab report.
              </p>
            )}
            {panels.map(p => (
              <div key={p.id} onClick={() => setSelected(p.id)} className={`p-3 rounded-lg border cursor-pointer transition ${selected === p.id ? "border-primary bg-primary/5" : "border-border hover:bg-accent/30"}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-sm">{patientName(p.patientId)}</p>
                    <p className="text-xs text-muted-foreground">{p.lab} · {p.reportedAt ? new Date(p.reportedAt).toLocaleDateString() : "date not recorded"}</p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={(e) => { e.stopPropagation(); removePanel(p.id); }}
                    aria-label="Delete panel"
                  >
                    <Trash2 className="w-4 h-4 text-muted-foreground" />
                  </Button>
                </div>
                <div className="flex flex-wrap gap-1 mt-2">{p.results.map((r, i) => <Badge key={i} variant="secondary" className="text-xs">{r.gene}</Badge>)}</div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader><CardTitle className="text-base">{selectedPanel ? `${patientName(selectedPanel.patientId)} — Genotype & Flags` : "Select a panel"}</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {!selectedPanel && <p className="text-sm text-muted-foreground">Select a patient panel to view gene-drug interactions.</p>}
            {selectedPanel && (
              <>
                <div>
                  <p className="text-sm font-medium mb-2">Genotype</p>
                  <div className="grid md:grid-cols-2 gap-2">
                    {selectedPanel.results.map((r, i) => (
                      <div key={i} className="border rounded p-2 text-sm flex justify-between">
                        <span className="font-mono">{r.gene} {r.diplotype}</span>
                        <Badge variant={r.phenotype.includes("Poor") || r.phenotype.includes("Ultra") || r.phenotype === "Positive" ? "destructive" : "outline"}>{r.phenotype}</Badge>
                      </div>
                    ))}
                  </div>
                </div>
                <div>
                  <Label>Check a drug</Label>
                  <Input value={checkDrug} onChange={e => setCheckDrug(e.target.value)} placeholder="e.g. clopidogrel, codeine, warfarin" />
                </div>
                <div>
                  <p className="text-sm font-medium mb-2">{checkDrug ? "Drug Check" : "All Active Flags"}</p>
                  <div className="space-y-2">
                    {(checkDrug ? drugCheckResult : flags).length === 0 && (
                      <div className="flex items-center gap-2 text-sm text-muted-foreground"><CheckCircle className="w-4 h-4 text-success" /> No PGx flags{checkDrug ? ` for "${checkDrug}"` : ""}.</div>
                    )}
                    {(checkDrug ? drugCheckResult : flags).map((f, i) => (
                      <div key={i} className={`border rounded p-3 ${f.severity === "high" ? "border-destructive/50 bg-destructive/5" : f.severity === "moderate" ? "border-warning/30 bg-warning/10" : "border-border"}`}>
                        <div className="flex items-start gap-2">
                          <AlertTriangle className={`w-4 h-4 mt-0.5 ${f.severity === "high" ? "text-destructive" : "text-warning"}`} />
                          <div className="flex-1">
                            <p className="font-medium text-sm">{f.drug} — <span className="capitalize">{f.severity}</span></p>
                            <p className="text-xs text-muted-foreground mt-0.5">{f.gene} {f.phenotype}</p>
                            <p className="text-sm mt-1">{f.recommendation}</p>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
