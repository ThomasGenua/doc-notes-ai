import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { type ScreeningPdfRecord } from "@/utils/screeningPdf";
import CombinedPdfFilterButton from "./CombinedPdfFilterButton";
import { ClipboardList, Search, Plus, Loader2, AlertTriangle, CheckCircle, Clock, User, Home, Utensils, Bus, Zap, ShieldCheck, FileText, FileDown, FileSpreadsheet } from "lucide-react";
import { format } from "date-fns";
import { exportSdohGapsCsv, exportSdohGapsPdf } from "@/utils/summaryExports";

interface SdohScreeningRow {
  id: string;
  patient_id: string;
  patient_name?: string;
  screening_type: string;
  responses: Record<string, any>;
  total_score: number | null;
  risk_level: string | null;
  completed_at: string;
  completed_by: string;
  notes: string | null;
}

interface SdohFactorRow {
  id: string;
  patient_id: string;
  patient_name?: string;
  factor_type: string;
  severity: string;
  status: string;
  description: string | null;
  z_code: string | null;
  first_identified_at: string;
}

const PRAPARE_QUESTIONS = [
  { key: "food_insecurity", label: "In the past 12 months, have you worried that your food would run out before you got money to buy more?", type: "boolean" },
  { key: "housing_instability", label: "In the past 12 months, have you been worried about losing your home?", type: "boolean" },
  { key: "transportation", label: "Do you have reliable transportation to get to medical appointments?", type: "boolean" },
  { key: "utilities", label: "In the past 12 months, has your utility service been shut off?", type: "boolean" },
  { key: "interpersonal_safety", label: "Do you feel physically safe in your current home?", type: "boolean" },
  { key: "employment", label: "Are you currently employed full-time, part-time, or not at all?", type: "choice", options: ["Full-time", "Part-time", "Unemployed", "Retired", "Unable to work"] },
  { key: "education", label: "What is the highest level of school you have completed?", type: "choice", options: ["Less than high school", "High school diploma/GED", "Some college", "College degree", "Graduate degree"] },
];

const FACTOR_ICONS: Record<string, any> = {
  food_insecurity: Utensils,
  housing_instability: Home,
  transportation: Bus,
  utilities: Zap,
  safety: ShieldCheck,
  unemployment: Clock,
};

export function SdohScreeningView() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [screenings, setScreenings] = useState<SdohScreeningRow[]>([]);
  const [factors, setFactors] = useState<SdohFactorRow[]>([]);
  const [patients, setPatients] = useState<{ id: string; first_name: string; last_name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [selectedScreening, setSelectedScreening] = useState<SdohScreeningRow | null>(null);
  const [newScreeningOpen, setNewScreeningOpen] = useState(false);
  const [selectedPatientId, setSelectedPatientId] = useState("");
  const [responses, setResponses] = useState<Record<string, any>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (user) fetchData();
  }, [user]);

  const fetchData = async () => {
    if (!user) return;
    setLoading(true);

    const [{ data: pats }, { data: scr }, { data: fac }] = await Promise.all([
      supabase.from("patients").select("id, first_name, last_name").eq("physician_id", user.id),
      supabase.from("sdoh_screenings").select("*, patients(first_name, last_name)").eq("physician_id", user.id).order("completed_at", { ascending: false }),
      supabase.from("sdoh_factors").select("*, patients(first_name, last_name)").eq("status", "active").order("first_identified_at", { ascending: false }),
    ]);

    setPatients(pats || []);
    setScreenings((scr || []).map((s: any) => ({
      ...s,
      patient_name: s.patients ? `${s.patients.first_name} ${s.patients.last_name}` : undefined,
    })));
    setFactors((fac || []).map((f: any) => ({
      ...f,
      patient_name: f.patients ? `${f.patients.first_name} ${f.patients.last_name}` : undefined,
    })));
    setLoading(false);
  };

  const handleSaveScreening = async () => {
    if (!user || !selectedPatientId) return;
    setSaving(true);

    let score = 0;
    PRAPARE_QUESTIONS.forEach((q) => {
      const val = responses[q.key];
      if (q.type === "boolean" && val === false) score++;
      if (q.key === "employment" && (val === "Unemployed" || val === "Unable to work")) score++;
      if (q.key === "education" && val === "Less than high school") score++;
    });

    const riskLevel = score >= 4 ? "high" : score >= 2 ? "moderate" : "low";

    const { error } = await supabase.from("sdoh_screenings").insert({
      patient_id: selectedPatientId,
      physician_id: user.id,
      responses,
      total_score: score,
      risk_level: riskLevel,
      completed_by: "provider",
    });

    if (error) {
      toast({ title: "Error saving screening", description: error.message, variant: "destructive" });
    } else {
      toast({ title: "Screening saved" });
      setNewScreeningOpen(false);
      setResponses({});
      setSelectedPatientId("");
      fetchData();
    }
    setSaving(false);
  };

  const loadCombinedRecords = async (): Promise<ScreeningPdfRecord[]> => {
    if (!user) return [];
    const [{ data: sdoh }, { data: bh }] = await Promise.all([
      supabase.from("sdoh_screenings").select("*, patients(first_name, last_name)").eq("physician_id", user.id).order("completed_at", { ascending: false }).limit(200),
      supabase.from("behavioral_screenings").select("*, patients(first_name, last_name)").eq("physician_id", user.id).order("completed_at", { ascending: false }).limit(200),
    ]);
    return [
      ...((sdoh as any[]) || []).map((s) => ({
        kind: `SDOH (PRAPARE) — ${s.patients ? s.patients.first_name + " " + s.patients.last_name : "Patient"}`,
        score: s.total_score ?? null,
        level: s.risk_level ?? null,
        date: s.completed_at,
        responses: s.responses as any,
        notes: s.notes,
      })),
      ...((bh as any[]) || []).map((s) => ({
        kind: `${(s.screening_type || "").toUpperCase()} — ${s.patients ? s.patients.first_name + " " + s.patients.last_name : "Patient"}`,
        score: s.total_score ?? null,
        level: s.severity ?? null,
        date: s.completed_at,
        responses: s.responses as any,
      })),
    ];
  };


  const getRiskBadge = (level: string | null) => {
    if (level === "high") return <Badge variant="destructive">High Risk</Badge>;
    if (level === "moderate") return <Badge variant="default">Moderate Risk</Badge>;
    return <Badge variant="secondary">Low Risk</Badge>;
  };

  const filteredScreenings = screenings.filter((s) =>
    (s.patient_name || "").toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="border-b bg-card px-4 py-3 md:px-6 md:py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <ClipboardList className="w-5 h-5 text-primary" />
          <h1 className="text-lg font-semibold">Social Determinants of Health</h1>
        </div>
        <div className="flex items-center gap-2">
        <CombinedPdfFilterButton
          title="Recent Screenings Pack (SDOH + BH)"
          loadRecords={loadCombinedRecords}
        />

        <Dialog open={newScreeningOpen} onOpenChange={setNewScreeningOpen}>
          <DialogTrigger asChild>
            <Button size="sm">
              <Plus className="w-4 h-4 mr-2" />
              New Screening
            </Button>
          </DialogTrigger>
          <DialogContent className="max-w-2xl max-h-[90vh] overflow-hidden flex flex-col">
            <DialogHeader>
              <DialogTitle>SDOH Screening (PRAPARE)</DialogTitle>
            </DialogHeader>
            <ScrollArea className="flex-1 pr-4">
              <div className="space-y-4 py-2">
                <div className="space-y-2">
                  <Label>Patient</Label>
                  <Select value={selectedPatientId} onValueChange={setSelectedPatientId}>
                    <SelectTrigger>
                      <SelectValue placeholder="Select patient" />
                    </SelectTrigger>
                    <SelectContent>
                      {patients.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.first_name} {p.last_name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {PRAPARE_QUESTIONS.map((q) => (
                  <div key={q.key} className="space-y-2">
                    <Label>{q.label}</Label>
                    {q.type === "boolean" ? (
                      <Select value={responses[q.key]} onValueChange={(v) => setResponses((prev) => ({ ...prev, [q.key]: v === "true" }))}>
                        <SelectTrigger>
                          <SelectValue placeholder="Select..." />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="true">Yes</SelectItem>
                          <SelectItem value="false">No</SelectItem>
                        </SelectContent>
                      </Select>
                    ) : (
                      <Select value={responses[q.key]} onValueChange={(v) => setResponses((prev) => ({ ...prev, [q.key]: v }))}>
                        <SelectTrigger>
                          <SelectValue placeholder="Select..." />
                        </SelectTrigger>
                        <SelectContent>
                          {q.options?.map((o) => (
                            <SelectItem key={o} value={o}>{o}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                ))}
              </div>
            </ScrollArea>
            <div className="pt-4 border-t">
              <Button onClick={handleSaveScreening} disabled={!selectedPatientId || saving} className="w-full">
                {saving ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
                Save Screening
              </Button>
            </div>
          </DialogContent>
        </Dialog>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4 md:p-6">
        <Tabs defaultValue="screenings">
          <TabsList>
            <TabsTrigger value="screenings" className="gap-2">
              <ClipboardList className="w-4 h-4" />
              Screenings
            </TabsTrigger>
            <TabsTrigger value="factors" className="gap-2">
              <AlertTriangle className="w-4 h-4" />
              Active Factors ({factors.length})
            </TabsTrigger>
          </TabsList>

          <TabsContent value="screenings" className="mt-4 space-y-4">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                placeholder="Search patients..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {loading ? (
                <div className="col-span-full flex items-center justify-center py-12">
                  <Loader2 className="w-6 h-6 animate-spin text-primary" />
                </div>
              ) : filteredScreenings.length === 0 ? (
                <div className="col-span-full text-center py-12 text-muted-foreground">
                  No screenings found.
                </div>
              ) : (
                filteredScreenings.map((s) => (
                  <Card key={s.id} className="cursor-pointer hover:bg-accent/30 transition-colors" onClick={() => setSelectedScreening(s)}>
                    <CardHeader className="pb-2">
                      <div className="flex items-center justify-between">
                        <CardTitle className="text-base flex items-center gap-2">
                          <User className="w-4 h-4 text-muted-foreground" />
                          <span className="truncate">{s.patient_name || "Unknown"}</span>
                        </CardTitle>
                        {getRiskBadge(s.risk_level)}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {format(new Date(s.completed_at), "MMM d, yyyy")} · {s.completed_by}
                      </p>
                    </CardHeader>
                    <CardContent>
                      <div className="flex items-center gap-4 text-sm">
                        <div className="flex items-center gap-1">
                          <FileText className="w-4 h-4 text-muted-foreground" />
                          <span>Score: {s.total_score ?? "—"}</span>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                ))
              )}
            </div>
          </TabsContent>

          <TabsContent value="factors" className="mt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => exportSdohGapsCsv(factors)}
                disabled={factors.length === 0}
              >
                <FileSpreadsheet className="w-4 h-4 mr-1" /> Export CSV
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => exportSdohGapsPdf(factors)}
                disabled={factors.length === 0}
              >
                <FileDown className="w-4 h-4 mr-1" /> Export PDF
              </Button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {factors.length === 0 ? (
                <div className="col-span-full text-center py-12 text-muted-foreground">
                  No active SDOH factors.
                </div>
              ) : (
                factors.map((f) => {
                  const Icon = FACTOR_ICONS[f.factor_type] || AlertTriangle;
                  return (
                    <Card key={f.id}>
                      <CardHeader className="pb-2">
                        <div className="flex items-center justify-between">
                          <CardTitle className="text-base flex items-center gap-2">
                            <Icon className="w-4 h-4 text-muted-foreground" />
                            <span className="truncate">{f.patient_name || "Unknown"}</span>
                          </CardTitle>
                          <Badge variant={f.severity === "severe" ? "destructive" : f.severity === "moderate" ? "default" : "secondary"}>
                            {f.severity}
                          </Badge>
                        </div>
                      </CardHeader>
                      <CardContent className="space-y-2">
                        <p className="text-sm font-medium capitalize">{f.factor_type.replace("_", " ")}</p>
                        {f.description && <p className="text-sm text-muted-foreground">{f.description}</p>}
                        {f.z_code && <p className="text-xs text-muted-foreground">Z-code: {f.z_code}</p>}
                        <p className="text-xs text-muted-foreground">Since {format(new Date(f.first_identified_at), "MMM d, yyyy")}</p>
                      </CardContent>
                    </Card>
                  );
                })
              )}
            </div>
          </TabsContent>
        </Tabs>
      </div>

      {selectedScreening && (
        <Dialog open={!!selectedScreening} onOpenChange={() => setSelectedScreening(null)}>
          <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Screening Details</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="font-medium">{selectedScreening.patient_name}</span>
                {getRiskBadge(selectedScreening.risk_level)}
              </div>
              <p className="text-sm text-muted-foreground">
                Completed {format(new Date(selectedScreening.completed_at), "PPP")} by {selectedScreening.completed_by}
              </p>

              <AutoGeneratedGapsPanel screening={selectedScreening} />

              <div className="space-y-2">
                {PRAPARE_QUESTIONS.map((q) => {
                  const val = selectedScreening.responses?.[q.key];
                  return (
                    <div key={q.key} className="flex items-start justify-between text-sm border-b pb-2">
                      <span className="text-muted-foreground flex-1 pr-2">{q.label}</span>
                      <span className="font-medium">{val === true ? "Yes" : val === false ? "No" : val || "—"}</span>
                    </div>
                  );
                })}
              </div>
              {selectedScreening.notes && (
                <div className="text-sm">
                  <span className="font-medium">Notes:</span> {selectedScreening.notes}
                </div>
              )}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

const Z_CODE_MAP: Record<string, { label: string; z: string; triggerVal: boolean }> = {
  food_insecurity: { label: "Food insecurity", z: "Z59.41", triggerVal: true },
  housing_instability: { label: "Housing instability", z: "Z59.811", triggerVal: true },
  utilities: { label: "Utility insecurity", z: "Z59.12", triggerVal: true },
  transportation: { label: "Transportation barrier", z: "Z59.82", triggerVal: false },
  interpersonal_safety: { label: "Personal safety risk", z: "Z65.4", triggerVal: false },
};

function AutoGeneratedGapsPanel({ screening }: { screening: SdohScreeningRow }) {
  const { toast } = useToast();
  const triggered = Object.entries(Z_CODE_MAP).filter(
    ([k, v]) => screening.responses?.[k] === v.triggerVal
  );

  if (triggered.length === 0) {
    return (
      <div className="rounded-md border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm">
        <span className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400">
          <CheckCircle className="w-4 h-4" /> No SDOH risk factors detected.
        </span>
      </div>
    );
  }

  return (
    <div className="rounded-md border border-primary/30 bg-primary/5 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">Auto-generated care gaps &amp; Z-codes</span>
        <span className="text-xs text-muted-foreground">{triggered.length} triggered</span>
      </div>
      <div className="space-y-1.5">
        {triggered.map(([k, v]) => (
          <div key={k} className="flex items-center justify-between text-sm gap-2">
            <span className="truncate">{v.label}</span>
            <Badge variant="outline" className="font-mono text-xs">{v.z}</Badge>
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground pt-1">
        A care gap has been opened for each item. Address these at the next encounter and close them from the Care Gaps view.
      </p>
      <Button
        size="sm"
        variant="outline"
        className="w-full"
        onClick={() => {
          const text = triggered.map(([, v]) => `${v.z} — ${v.label}`).join("\n");
          navigator.clipboard.writeText(text);
          toast({ title: "Z-codes copied", description: "Paste into the next encounter's superbill." });
        }}
      >
        Copy Z-codes for next encounter
      </Button>
    </div>
  );
}

