import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { Brain, Search, Plus, Loader2, User, TrendingDown, CheckCircle, Clock, AlertTriangle, Phone, Stethoscope, FileDown, FileSpreadsheet } from "lucide-react";
import { format, differenceInDays } from "date-fns";
import { generateScreeningPdf, type ScreeningPdfRecord } from "@/utils/screeningPdf";
import CombinedPdfFilterButton from "./CombinedPdfFilterButton";
import { ScreeningTrendChart } from "./ScreeningTrendChart";
import { differenceInWeeks } from "date-fns";
import { exportTrendsCsv, exportTrendsPdf } from "@/utils/summaryExports";


interface ScreeningRow {
  id: string;
  patient_id: string;
  patient_name?: string;
  screening_type: string;
  total_score: number;
  severity: string;
  status: string;
  completed_at: string;
  completed_by: string;
}

interface CaseloadRow {
  id: string;
  patient_id: string;
  patient_name?: string;
  primary_condition: string;
  status: string;
  last_contact_date: string | null;
  next_contact_due: string | null;
  total_contact_minutes: number;
  psychiatric_consult_needed: boolean;
}

const PHQ9_QUESTIONS = [
  "Little interest or pleasure in doing things",
  "Feeling down, depressed, or hopeless",
  "Trouble falling or staying asleep, or sleeping too much",
  "Feeling tired or having little energy",
  "Poor appetite or overeating",
  "Feeling bad about yourself or that you are a failure",
  "Trouble concentrating on things",
  "Moving or speaking slowly, or being fidgety/restless",
  "Thoughts that you would be better off dead or hurting yourself",
];

const GAD7_QUESTIONS = [
  "Feeling nervous, anxious, or on edge",
  "Not being able to stop or control worrying",
  "Worrying too much about different things",
  "Trouble relaxing",
  "Being so restless that it is hard to sit still",
  "Becoming easily annoyed or irritable",
  "Feeling afraid as if something awful might happen",
];

function getPhq9Severity(score: number): string {
  if (score >= 20) return "severe";
  if (score >= 15) return "moderately_severe";
  if (score >= 10) return "moderate";
  if (score >= 5) return "mild";
  return "minimal";
}

function getGad7Severity(score: number): string {
  if (score >= 15) return "severe";
  if (score >= 10) return "moderate";
  if (score >= 5) return "mild";
  return "minimal";
}

function severityBadge(sev: string) {
  const map: Record<string, { label: string; variant: "destructive" | "default" | "secondary" | "outline" }> = {
    severe: { label: "Severe", variant: "destructive" },
    moderately_severe: { label: "Mod. Severe", variant: "destructive" },
    moderate: { label: "Moderate", variant: "default" },
    mild: { label: "Mild", variant: "secondary" },
    minimal: { label: "Minimal", variant: "outline" },
  };
  const m = map[sev] || { label: sev, variant: "outline" };
  return <Badge variant={m.variant}>{m.label}</Badge>;
}

export function BehavioralHealthView() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [screenings, setScreenings] = useState<ScreeningRow[]>([]);
  const [caseload, setCaseload] = useState<CaseloadRow[]>([]);
  const [patients, setPatients] = useState<{ id: string; first_name: string; last_name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [screeningType, setScreeningType] = useState<"phq9" | "gad7">("phq9");
  const [selectedPatientId, setSelectedPatientId] = useState("");
  const [responses, setResponses] = useState<number[]>(new Array(9).fill(0));

  useEffect(() => {
    if (user) fetchData();
  }, [user]);

  const fetchData = async () => {
    if (!user) return;
    setLoading(true);
    const [{ data: pats }, { data: scr }, { data: cas }] = await Promise.all([
      supabase.from("patients").select("id, first_name, last_name").eq("physician_id", user.id),
      supabase.from("behavioral_screenings").select("*, patients(first_name, last_name)").eq("physician_id", user.id).order("completed_at", { ascending: false }),
      supabase.from("bhm_caseload").select("*, patients(first_name, last_name)").eq("physician_id", user.id).order("enrollment_date", { ascending: false }),
    ]);
    setPatients(pats || []);
    setScreenings((scr || []).map((s: any) => ({
      ...s,
      patient_name: s.patients ? `${s.patients.first_name} ${s.patients.last_name}` : undefined,
    })));
    setCaseload((cas || []).map((c: any) => ({
      ...c,
      patient_name: c.patients ? `${c.patients.first_name} ${c.patients.last_name}` : undefined,
    })));
    setLoading(false);
  };

  const handleSaveScreening = async () => {
    if (!user || !selectedPatientId) return;
    const score = responses.reduce((a, b) => a + b, 0);
    const severity = screeningType === "phq9" ? getPhq9Severity(score) : getGad7Severity(score);
    const status = score >= (screeningType === "phq9" ? 10 : 10) ? "active" : "resolved";

    setSaving(true);
    const { error } = await supabase.from("behavioral_screenings").insert({
      patient_id: selectedPatientId,
      physician_id: user.id,
      screening_type: screeningType,
      responses: Object.fromEntries(responses.map((v, i) => [String(i), v])),
      total_score: score,
      severity,
      status,
      completed_by: "provider",
    } as any);

    if (error) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    } else {
      toast({ title: "Screening saved" });
      setDialogOpen(false);
      setResponses(new Array(9).fill(0));
      setSelectedPatientId("");
      fetchData();
    }
    setSaving(false);
  };

  const loadCombinedRecords = async (): Promise<ScreeningPdfRecord[]> => {
    if (!user) return [];
    const [{ data: bh }, { data: sdoh }] = await Promise.all([
      supabase
        .from("behavioral_screenings")
        .select("*, patients(first_name, last_name)")
        .eq("physician_id", user.id)
        .order("completed_at", { ascending: false })
        .limit(200),
      supabase
        .from("sdoh_screenings")
        .select("*, patients(first_name, last_name)")
        .eq("physician_id", user.id)
        .order("completed_at", { ascending: false })
        .limit(200),
    ]);
    return [
      ...((bh as any[]) || []).map((s) => ({
        kind: `${(s.screening_type || "").toUpperCase()} — ${s.patients ? s.patients.first_name + " " + s.patients.last_name : "Patient"}`,
        score: s.total_score ?? null,
        level: s.severity ?? null,
        date: s.completed_at,
        responses: s.responses as any,
      })),
      ...((sdoh as any[]) || []).map((s) => ({
        kind: `SDOH (PRAPARE) — ${s.patients ? s.patients.first_name + " " + s.patients.last_name : "Patient"}`,
        score: s.total_score ?? null,
        level: s.risk_level ?? null,
        date: s.completed_at,
        responses: s.responses as any,
        notes: s.notes,
      })),
    ];
  };


  const filtered = screenings.filter((s) =>
    (s.patient_name || "").toLowerCase().includes(search.toLowerCase())
  );

  const questions = screeningType === "phq9" ? PHQ9_QUESTIONS : GAD7_QUESTIONS;

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="border-b bg-card px-4 py-3 md:px-6 md:py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Brain className="w-5 h-5 text-primary" />
          <h1 className="text-lg font-semibold">Behavioral Health</h1>
        </div>
        <div className="flex items-center gap-2">
          <CombinedPdfFilterButton
            title="Recent Screenings Pack (BH + SDOH)"
            loadRecords={loadCombinedRecords}
          />

          <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
            <DialogTrigger asChild>
              <Button size="sm">
                <Plus className="w-4 h-4 mr-2" />
                New Screening
              </Button>
            </DialogTrigger>
          <DialogContent className="max-w-2xl max-h-[90vh] overflow-hidden flex flex-col">
            <DialogHeader>
              <DialogTitle>Behavioral Health Screening</DialogTitle>
            </DialogHeader>
            <div className="flex items-center gap-3 py-2">
              <Select value={screeningType} onValueChange={(v) => { setScreeningType(v as any); setResponses(new Array(9).fill(0)); }}>
                <SelectTrigger className="w-[160px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="phq9">PHQ-9</SelectItem>
                  <SelectItem value="gad7">GAD-7</SelectItem>
                </SelectContent>
              </Select>
              <Select value={selectedPatientId} onValueChange={setSelectedPatientId}>
                <SelectTrigger className="flex-1">
                  <SelectValue placeholder="Select patient" />
                </SelectTrigger>
                <SelectContent>
                  {patients.map((p) => (
                    <SelectItem key={p.id} value={p.id}>{p.first_name} {p.last_name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <ScrollArea className="flex-1 pr-4">
              <div className="space-y-4 py-2">
                {questions.map((q, i) => (
                  <div key={i} className="space-y-2">
                    <Label>{i + 1}. {q}</Label>
                    <Select value={String(responses[i])} onValueChange={(v) => setResponses((prev) => { const next = [...prev]; next[i] = Number(v); return next; })}>
                      <SelectTrigger>
                        <SelectValue placeholder="Select..." />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="0">Not at all</SelectItem>
                        <SelectItem value="1">Several days</SelectItem>
                        <SelectItem value="2">More than half the days</SelectItem>
                        <SelectItem value="3">Nearly every day</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                ))}
              </div>
            </ScrollArea>
            <div className="pt-3 border-t flex items-center justify-between">
              <span className="text-sm font-medium">Total Score: {responses.reduce((a, b) => a + b, 0)}</span>
              <Button onClick={handleSaveScreening} disabled={!selectedPatientId || saving}>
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
              <ClipboardListIcon />
              Screenings
            </TabsTrigger>
            <TabsTrigger value="trends" className="gap-2">
              <TrendingDown className="w-4 h-4" />
              Trends
            </TabsTrigger>
            <TabsTrigger value="caseload" className="gap-2">
              <Phone className="w-4 h-4" />
              Caseload ({caseload.length})
            </TabsTrigger>
          </TabsList>


          <TabsContent value="screenings" className="mt-4 space-y-4">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input placeholder="Search patients..." value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9" />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {loading ? (
                <div className="col-span-full flex items-center justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>
              ) : filtered.length === 0 ? (
                <div className="col-span-full text-center py-12 text-muted-foreground">No screenings found.</div>
              ) : (
                filtered.map((s) => (
                  <Card key={s.id}>
                    <CardHeader className="pb-2">
                      <div className="flex items-center justify-between">
                        <CardTitle className="text-base flex items-center gap-2">
                          <User className="w-4 h-4 text-muted-foreground" />
                          <span className="truncate">{s.patient_name || "Unknown"}</span>
                        </CardTitle>
                        {severityBadge(s.severity)}
                      </div>
                      <p className="text-xs text-muted-foreground capitalize">{s.screening_type.replace("_", "-")} · {format(new Date(s.completed_at), "MMM d, yyyy")}</p>
                    </CardHeader>
                    <CardContent>
                      <div className="flex items-center justify-between text-sm">
                        <span>Score: <strong>{s.total_score}</strong></span>
                        <Badge variant={s.status === "active" ? "default" : "outline"}>{s.status}</Badge>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        className="w-full mt-3"
                        onClick={() => {
                          const questions = s.screening_type === "phq9" ? PHQ9_QUESTIONS : s.screening_type === "gad7" ? GAD7_QUESTIONS : undefined;
                          generateScreeningPdf({
                            patientName: s.patient_name,
                            current: {
                              kind: s.screening_type.toUpperCase(),
                              score: s.total_score,
                              level: s.severity,
                              date: s.completed_at,
                              responses: (s as any).responses ?? null,
                              notes: (s as any).notes ?? null,
                            },
                            questions,
                            history: screenings
                              .filter((x) => x.patient_id === s.patient_id && x.screening_type === s.screening_type && x.id !== s.id)
                              .map((x) => ({ kind: x.screening_type.toUpperCase(), score: x.total_score, level: x.severity, date: x.completed_at })),
                          });
                        }}
                      >
                        <FileDown className="w-4 h-4 mr-1" /> PDF summary
                      </Button>
                    </CardContent>
                  </Card>
                ))
              )}
            </div>
          </TabsContent>

          <TabsContent value="trends" className="mt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => exportTrendsCsv(screenings)}
                disabled={screenings.length === 0}
              >
                <FileSpreadsheet className="w-4 h-4 mr-1" /> Export CSV
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => exportTrendsPdf(screenings)}
                disabled={screenings.length === 0}
              >
                <FileDown className="w-4 h-4 mr-1" /> Export PDF
              </Button>
            </div>
            <TrendsPanel
              screenings={screenings}
              onFlagConsult={async (patientId) => {
                if (!user) return;
                const case_ = caseload.find((c) => c.patient_id === patientId);
                // The same escalation path as the caseload view: a patient
                // whose depression score is not improving is referred to
                // psychiatry. Told "sent" when nothing was written, the referral
                // simply does not exist and nobody is waiting for it.
                const { error: reviewError } = await supabase.from("psych_consult_reviews").insert({
                  patient_id: patientId,
                  physician_id: user.id,
                  caseload_id: case_?.id,
                  status: "pending",
                  recommendation: "Auto-flagged: screening score not improving after 10+ weeks",
                } as any);
                if (reviewError) {
                  toast({ title: "Could not send to the consult queue", description: reviewError.message, variant: "destructive" });
                  return;
                }
                if (case_) {
                  const { error: flagError } = await supabase.from("bhm_caseload")
                    .update({ psychiatric_consult_needed: true })
                    .eq("id", case_.id);
                  if (flagError) {
                    toast({
                      title: "Consult requested, but the caseload flag did not save",
                      description: `${flagError.message}. The referral exists; this patient will not show as awaiting a consult.`,
                      variant: "destructive",
                    });
                    fetchData();
                    return;
                  }
                }
                toast({ title: "Sent to psychiatric consult queue" });
                fetchData();
              }}
            />
          </TabsContent>



          <TabsContent value="caseload" className="mt-4">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {caseload.length === 0 ? (
                <div className="col-span-full text-center py-12 text-muted-foreground">No caseload entries.</div>
              ) : (
                caseload.map((c) => (
                  <Card key={c.id}>
                    <CardHeader className="pb-2">
                      <div className="flex items-center justify-between">
                        <CardTitle className="text-base flex items-center gap-2">
                          <User className="w-4 h-4 text-muted-foreground" />
                          <span className="truncate">{c.patient_name || "Unknown"}</span>
                        </CardTitle>
                        {c.psychiatric_consult_needed && <Badge variant="destructive"><Stethoscope className="w-3 h-3 mr-1" />Consult</Badge>}
                      </div>
                      <p className="text-xs text-muted-foreground capitalize">{c.primary_condition.replace("_", " ")}</p>
                    </CardHeader>
                    <CardContent className="space-y-2 text-sm">
                      <div className="flex items-center gap-2">
                        <Clock className="w-4 h-4 text-muted-foreground" />
                        <span>{c.total_contact_minutes} min contact</span>
                      </div>
                      {c.next_contact_due && (
                        <div className="flex items-center gap-2">
                          <AlertTriangle className="w-4 h-4 text-muted-foreground" />
                          <span>Next contact: {format(new Date(c.next_contact_due), "MMM d")}</span>
                        </div>
                      )}
                      <div className="flex items-center gap-2">
                        <TrendingDown className="w-4 h-4 text-muted-foreground" />
                        <span className="capitalize">{c.status.replace("_", " ")}</span>
                      </div>
                    </CardContent>
                  </Card>
                ))
              )}
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}

interface TrendsPanelProps {
  screenings: ScreeningRow[];
  onFlagConsult: (patientId: string) => void;
}

function TrendsPanel({ screenings, onFlagConsult }: TrendsPanelProps) {
  // Group by patient, then by instrument
  const byPatient = new Map<string, { name: string; series: Map<string, ScreeningRow[]> }>();
  for (const s of screenings) {
    const key = s.patient_id;
    if (!byPatient.has(key)) byPatient.set(key, { name: s.patient_name || "Unknown", series: new Map() });
    const entry = byPatient.get(key)!;
    const arr = entry.series.get(s.screening_type) || [];
    arr.push(s);
    entry.series.set(s.screening_type, arr);
  }

  const groups = Array.from(byPatient.entries())
    .map(([patient_id, v]) => ({ patient_id, ...v }))
    .filter((g) => Array.from(g.series.values()).some((arr) => arr.length >= 2));

  if (groups.length === 0) {
    return (
      <div className="text-center py-12 text-muted-foreground text-sm">
        Trends appear here once a patient has two or more screenings of the same instrument.
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {groups.map((g) => {
        // find "not improving" flag across any instrument
        const notImproving = Array.from(g.series.values()).some((arr) => {
          const sorted = [...arr].sort((a, b) => +new Date(a.completed_at) - +new Date(b.completed_at));
          if (sorted.length < 2) return false;
          const baseline = sorted[0];
          const current = sorted[sorted.length - 1];
          const weeks = differenceInWeeks(new Date(current.completed_at), new Date(baseline.completed_at));
          return weeks >= 10 && current.total_score > baseline.total_score * 0.5;
        });

        return (
          <Card key={g.patient_id}>
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-base flex items-center gap-2 min-w-0">
                  <User className="w-4 h-4 text-muted-foreground shrink-0" />
                  <span className="truncate">{g.name}</span>
                </CardTitle>
                {notImproving && (
                  <Button size="sm" variant="destructive" onClick={() => onFlagConsult(g.patient_id)}>
                    <Stethoscope className="w-3.5 h-3.5 mr-1" /> Send to psych consult
                  </Button>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {Array.from(g.series.entries())
                .filter(([, arr]) => arr.length >= 2)
                .map(([instrument, arr]) => {
                  const sorted = [...arr].sort(
                    (a, b) => +new Date(a.completed_at) - +new Date(b.completed_at)
                  );
                  return (
                    <ScreeningTrendChart
                      key={instrument}
                      instrument={instrument}
                      points={sorted.map((s) => ({ date: s.completed_at, score: s.total_score }))}
                    />
                  );
                })}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}



function ClipboardListIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4"><rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M12 11h4"/><path d="M12 16h4"/><path d="M8 11h.01"/><path d="M8 16h.01"/></svg>
  );
}
