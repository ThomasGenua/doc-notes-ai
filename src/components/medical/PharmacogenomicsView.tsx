import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Dna, AlertTriangle, CheckCircle, Upload, Plus } from "lucide-react";
import { toast } from "sonner";

type Gene = "CYP2D6" | "CYP2C19" | "CYP2C9" | "VKORC1" | "TPMT" | "DPYD" | "SLCO1B1" | "HLA-B*5701";
type Phenotype = "Poor Metabolizer" | "Intermediate Metabolizer" | "Normal Metabolizer" | "Rapid Metabolizer" | "Ultrarapid Metabolizer" | "Positive" | "Negative";

interface PGxResult { gene: Gene; diplotype: string; phenotype: Phenotype; }
interface PGxPanel { id: string; patientName: string; lab: string; reportedAt: string; results: PGxResult[]; notes?: string; }

// CPIC-aligned gene-drug interaction rules (simplified)
const RULES: Array<{ gene: Gene; drug: string; phenotype: Phenotype; severity: "high" | "moderate" | "low"; recommendation: string }> = [
  { gene: "CYP2D6", drug: "codeine", phenotype: "Poor Metabolizer", severity: "high", recommendation: "Avoid codeine — inadequate analgesia. Use morphine or non-opioid alternative." },
  { gene: "CYP2D6", drug: "codeine", phenotype: "Ultrarapid Metabolizer", severity: "high", recommendation: "Avoid codeine — risk of severe toxicity from rapid morphine conversion." },
  { gene: "CYP2D6", drug: "tramadol", phenotype: "Ultrarapid Metabolizer", severity: "high", recommendation: "Avoid tramadol; use non-tramadol analgesic." },
  { gene: "CYP2C19", drug: "clopidogrel", phenotype: "Poor Metabolizer", severity: "high", recommendation: "Avoid clopidogrel — use prasugrel or ticagrelor." },
  { gene: "CYP2C19", drug: "clopidogrel", phenotype: "Intermediate Metabolizer", severity: "moderate", recommendation: "Consider prasugrel or ticagrelor if no contraindication." },
  { gene: "CYP2C19", drug: "citalopram", phenotype: "Poor Metabolizer", severity: "moderate", recommendation: "Reduce citalopram dose by 50% or select alternative SSRI." },
  { gene: "CYP2C19", drug: "escitalopram", phenotype: "Poor Metabolizer", severity: "moderate", recommendation: "Reduce escitalopram dose by 50%." },
  { gene: "CYP2C9", drug: "warfarin", phenotype: "Poor Metabolizer", severity: "high", recommendation: "Reduce warfarin starting dose; use CYP2C9/VKORC1 dosing algorithm." },
  { gene: "VKORC1", drug: "warfarin", phenotype: "Intermediate Metabolizer", severity: "moderate", recommendation: "Use genotype-guided warfarin dosing algorithm." },
  { gene: "TPMT", drug: "azathioprine", phenotype: "Poor Metabolizer", severity: "high", recommendation: "Avoid azathioprine — severe myelosuppression risk. Use alternative immunosuppressant." },
  { gene: "DPYD", drug: "fluorouracil", phenotype: "Poor Metabolizer", severity: "high", recommendation: "Avoid fluorouracil/capecitabine — fatal toxicity risk." },
  { gene: "SLCO1B1", drug: "simvastatin", phenotype: "Poor Metabolizer", severity: "moderate", recommendation: "Avoid simvastatin >20mg; consider rosuvastatin or pravastatin." },
  { gene: "HLA-B*5701", drug: "abacavir", phenotype: "Positive", severity: "high", recommendation: "Avoid abacavir — risk of fatal hypersensitivity reaction." },
];

const STORAGE = "ehr_pgx_panels_v1";

export function PharmacogenomicsView() {
  const [panels, setPanels] = useState<PGxPanel[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [checkDrug, setCheckDrug] = useState("");
  const [form, setForm] = useState({ patientName: "", lab: "Lab Genomics", notes: "", results: [] as PGxResult[] });
  const [resultDraft, setResultDraft] = useState<PGxResult>({ gene: "CYP2D6", diplotype: "*1/*4", phenotype: "Intermediate Metabolizer" });

  useEffect(() => {
    try {
      const v = localStorage.getItem(STORAGE);
      if (v) setPanels(JSON.parse(v));
      else {
        const seed: PGxPanel[] = [
          { id: "pgx1", patientName: "Emily Johnson", lab: "OneOme RightMed", reportedAt: new Date(Date.now() - 30 * 86400e3).toISOString(), results: [
            { gene: "CYP2D6", diplotype: "*1/*4", phenotype: "Intermediate Metabolizer" },
            { gene: "CYP2C19", diplotype: "*2/*2", phenotype: "Poor Metabolizer" },
            { gene: "SLCO1B1", diplotype: "*1/*5", phenotype: "Intermediate Metabolizer" },
          ], notes: "Counseled on clopidogrel alternatives." },
          { id: "pgx2", patientName: "Michael Chen", lab: "Genomind", reportedAt: new Date(Date.now() - 90 * 86400e3).toISOString(), results: [
            { gene: "CYP2D6", diplotype: "*1xN/*1", phenotype: "Ultrarapid Metabolizer" },
            { gene: "HLA-B*5701", diplotype: "Negative", phenotype: "Negative" },
          ] },
        ];
        setPanels(seed);
        localStorage.setItem(STORAGE, JSON.stringify(seed));
      }
    } catch {}
  }, []);

  const persist = (next: PGxPanel[]) => { setPanels(next); localStorage.setItem(STORAGE, JSON.stringify(next)); };

  const addResult = () => setForm(f => ({ ...f, results: [...f.results, resultDraft] }));
  const submit = () => {
    if (!form.patientName || form.results.length === 0) { toast.error("Patient and at least one result required"); return; }
    const p: PGxPanel = { id: `pgx-${Date.now()}`, patientName: form.patientName, lab: form.lab, reportedAt: new Date().toISOString(), results: form.results, notes: form.notes };
    persist([p, ...panels]);
    setForm({ patientName: "", lab: "Lab Genomics", notes: "", results: [] });
    setShowForm(false);
    toast.success("PGx panel imported");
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
            <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setShowForm(false)}>Cancel</Button><Button onClick={submit}>Save Panel</Button></div>
          </CardContent>
        </Card>
      )}

      <div className="grid lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-1">
          <CardHeader><CardTitle className="text-base">Patient Panels</CardTitle></CardHeader>
          <CardContent className="space-y-2">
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
                      <div className="flex items-center gap-2 text-sm text-muted-foreground"><CheckCircle className="w-4 h-4 text-green-500" /> No PGx flags{checkDrug ? ` for "${checkDrug}"` : ""}.</div>
                    )}
                    {(checkDrug ? drugCheckResult : flags).map((f, i) => (
                      <div key={i} className={`border rounded p-3 ${f.severity === "high" ? "border-destructive/50 bg-destructive/5" : f.severity === "moderate" ? "border-yellow-500/50 bg-yellow-500/5" : "border-border"}`}>
                        <div className="flex items-start gap-2">
                          <AlertTriangle className={`w-4 h-4 mt-0.5 ${f.severity === "high" ? "text-destructive" : "text-yellow-600"}`} />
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
