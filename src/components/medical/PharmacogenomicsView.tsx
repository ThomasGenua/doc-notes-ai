import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Dna, AlertTriangle, CheckCircle, Upload, Plus } from "lucide-react";
import { toast } from "sonner";
import {
  PGX_RULES as RULES,
  type Gene,
  type Phenotype,
  type PGxResult,
  type PGxPanel,
} from "@/utils/pgxRules";
import { fetchPgxPanels, importLegacyPgxPanels, insertPgxPanel } from "@/lib/pgxPanels";
import { useAuth } from "@/hooks/useAuth";


export function PharmacogenomicsView() {
  const { user } = useAuth();
  const [panels, setPanels] = useState<PGxPanel[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [checkDrug, setCheckDrug] = useState("");
  const [form, setForm] = useState({ patientName: "", lab: "Lab Genomics", notes: "", results: [] as PGxResult[] });
  const [resultDraft, setResultDraft] = useState<PGxResult>({ gene: "CYP2D6", diplotype: "*1/*4", phenotype: "Intermediate Metabolizer" });

  // Panels used to be seeded here with invented genetic results for invented
  // patients — an HLA-B*5701 status and a CYP2C19 poor-metabolizer phenotype
  // attributed to "Emily Johnson" and "Michael Chen" on first load. Those are
  // the findings that decide whether a drug is safe to prescribe, and no
  // application should be inventing them. Nothing is seeded now.
  const userId = user?.id;
  const load = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    // Anything left in the old browser store is moved across before the read,
    // so a clinician who had entered panels does not find them gone.
    const imported = await importLegacyPgxPanels(userId);
    if (imported > 0) {
      toast.success(`Moved ${imported} panel${imported === 1 ? "" : "s"} from this browser into the record`);
    }
    const { panels: loaded, error } = await fetchPgxPanels();
    if (error) toast.error("Could not load PGx panels");
    setPanels(loaded);
    setLoadFailed(Boolean(error));
    setLoading(false);
  }, [userId]);

  useEffect(() => { void load(); }, [load]);


  const addResult = () => setForm(f => ({ ...f, results: [...f.results, resultDraft] }));
  const submit = async () => {
    if (!userId) { toast.error("Sign in to save a panel"); return; }
    if (!form.patientName || form.results.length === 0) { toast.error("Patient and at least one result required"); return; }

    setSaving(true);
    const { error } = await insertPgxPanel(
      {
        patientName: form.patientName,
        lab: form.lab,
        reportedAt: new Date().toISOString(),
        results: form.results,
        notes: form.notes,
      },
      userId,
    );
    if (error) {
      // The form is left populated: the results were typed off a lab report and
      // re-entering them by hand is where transcription errors come from.
      setSaving(false);
      toast.error(error.message || "Could not save the panel");
      return;
    }

    setForm({ patientName: "", lab: "Lab Genomics", notes: "", results: [] });
    setShowForm(false);
    setSaving(false);
    toast.success("PGx panel saved");
    await load();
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

      {showForm && (
        <Card>
          <CardHeader><CardTitle className="text-base">New PGx Panel</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <div className="grid md:grid-cols-2 gap-3">
              <div><Label>Patient</Label><Input value={form.patientName} onChange={e => setForm({ ...form, patientName: e.target.value })} /></div>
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
            <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setShowForm(false)}>Cancel</Button><Button onClick={submit} disabled={saving}>{saving ? "Saving…" : "Save Panel"}</Button></div>
          </CardContent>
        </Card>
      )}

      <div className="grid lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-1">
          <CardHeader><CardTitle className="text-base">Patient Panels</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {loading && <p className="text-sm text-muted-foreground">Loading panels…</p>}
            {!loading && loadFailed && (
              <p className="text-sm text-destructive">Could not load panels. This list is not a record of what is on file.</p>
            )}
            {!loading && !loadFailed && panels.length === 0 && (
              <p className="text-sm text-muted-foreground">No panels on file. Import one to enable gene-drug screening.</p>
            )}
            {panels.map(p => (
              <div key={p.id} onClick={() => setSelected(p.id)} className={`p-3 rounded-lg border cursor-pointer transition ${selected === p.id ? "border-primary bg-primary/5" : "border-border hover:bg-accent/30"}`}>
                <p className="font-medium text-sm">{p.patientName}</p>
                <p className="text-xs text-muted-foreground">{p.lab} · {new Date(p.reportedAt).toLocaleDateString()}</p>
                <div className="flex flex-wrap gap-1 mt-2">{p.results.map((r, i) => <Badge key={i} variant="secondary" className="text-xs">{r.gene}</Badge>)}</div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader><CardTitle className="text-base">{selectedPanel ? `${selectedPanel.patientName} — Genotype & Flags` : "Select a panel"}</CardTitle></CardHeader>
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
