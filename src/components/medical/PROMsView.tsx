import { useState, useEffect, useMemo, useCallback } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { ClipboardList, Loader2, Trash2, TrendingUp } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { PROM_INSTRUMENTS, PromKind } from "@/utils/promScoring";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { format } from "date-fns";

// These responses used to be written to browser localStorage under a free-text patient
// name typed into this form. That put PHI — including PHQ-9 item 9, the suicidal-ideation
// question — in the unencrypted profile of whatever machine the clinician happened to use,
// outside row-level security and the audit_phi_change trigger, unattached to any real chart,
// and destroyed by a cache clear. Everything now goes to behavioral_screenings keyed by patient_id.

interface PatientOption {
  id: string;
  first_name: string;
  last_name: string;
}

interface ScreeningRow {
  id: string;
  patient_id: string;
  screening_type: string;
  responses: Record<string, number> | null;
  total_score: number;
  severity: string;
  status: string;
  completed_at: string;
}

// BehavioralHealthView writes lowercase "phq9" / "gad7", so we match it exactly rather than
// opening a parallel silo; PROMIS-10 follows the same convention.
const SCREENING_TYPE: Record<PromKind, string> = {
  "PHQ-9": "phq9",
  "GAD-7": "gad7",
  "PROMIS-10": "promis10",
};

// The instruments score to display labels; behavioral_screenings.severity is stored in the
// lowercase snake_case vocabulary the rest of the app reads.
const DB_SEVERITY: Record<string, string> = {
  "None / minimal": "minimal",
  Minimal: "minimal",
  Mild: "mild",
  Moderate: "moderate",
  "Moderately severe": "moderately_severe",
  Severe: "severe",
  Poor: "poor",
  Fair: "fair",
  Good: "good",
  Excellent: "excellent",
};

function toDbSeverity(label: string): string {
  return DB_SEVERITY[label] ?? label.toLowerCase().replace(/[^a-z0-9]+/g, "_");
}

function severityBadgeVariant(severity: string): "destructive" | "default" | "secondary" | "outline" {
  switch (severity) {
    case "severe":
    case "moderately_severe":
    case "poor":
      return "destructive";
    case "moderate":
    case "fair":
      return "default";
    case "mild":
    case "good":
      return "secondary";
    default:
      return "outline";
  }
}

export function PROMsView() {
  const { user } = useAuth();
  const [kind, setKind] = useState<PromKind>("PHQ-9");
  const [patients, setPatients] = useState<PatientOption[]>([]);
  const [selectedPatientId, setSelectedPatientId] = useState("");
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [history, setHistory] = useState<ScreeningRow[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [saving, setSaving] = useState(false);

  const inst = PROM_INSTRUMENTS[kind];
  const complete = inst.questions.every((q) => answers[q.id] !== undefined);
  const livePreview = complete ? inst.score(answers) : null;
  const selectedPatient = patients.find((p) => p.id === selectedPatientId);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      const { data, error } = await supabase
        .from("patients")
        .select("id, first_name, last_name")
        .eq("physician_id", user.id)
        .order("last_name", { ascending: true });
      if (cancelled) return;
      if (error) {
        toast.error(error.message);
        return;
      }
      setPatients(data || []);
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  const fetchHistory = useCallback(async () => {
    if (!user || !selectedPatientId) {
      setHistory([]);
      return;
    }
    setLoadingHistory(true);
    const { data, error } = await supabase
      .from("behavioral_screenings")
      .select("id, patient_id, screening_type, responses, total_score, severity, status, completed_at")
      .eq("physician_id", user.id)
      .eq("patient_id", selectedPatientId)
      .eq("screening_type", SCREENING_TYPE[kind])
      .order("completed_at", { ascending: false })
      .limit(50);
    if (error) {
      toast.error(error.message);
      setHistory([]);
    } else {
      setHistory(((data as any[]) || []) as ScreeningRow[]);
    }
    setLoadingHistory(false);
  }, [user, selectedPatientId, kind]);

  useEffect(() => {
    fetchHistory();
  }, [fetchHistory]);

  async function submit() {
    if (!user) return;
    if (!selectedPatientId) return toast.error("Select a patient");
    if (!complete) return toast.error("Answer every question");

    const { total, severity } = inst.score(answers);
    // PROMIS-10 runs the other way — a high global-health score is good — so the follow-up
    // flag is inverted relative to the PHQ-9 / GAD-7 cutoff of 10 used in BehavioralHealthView.
    const status = kind === "PROMIS-10" ? (total < 30 ? "active" : "resolved") : total >= 10 ? "active" : "resolved";

    setSaving(true);
    const { error } = await supabase.from("behavioral_screenings").insert({
      patient_id: selectedPatientId,
      physician_id: user.id,
      screening_type: SCREENING_TYPE[kind],
      responses: answers,
      total_score: total,
      severity: toDbSeverity(severity),
      status,
      completed_by: "provider",
    });
    setSaving(false);

    if (error) {
      toast.error(error.message);
      return;
    }
    setAnswers({});
    toast.success(`${kind} = ${total} (${severity})`);
    fetchHistory();
  }

  async function remove(id: string) {
    const { error } = await supabase.from("behavioral_screenings").delete().eq("id", id);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success("Response deleted");
    fetchHistory();
  }

  const trend = useMemo(
    () =>
      history
        .slice(0, 12)
        .reverse()
        .map((h) => ({ date: format(new Date(h.completed_at), "MMM d"), score: h.total_score })),
    [history]
  );

  return (
    <div className="container mx-auto p-6 space-y-6">
      <div className="flex items-center gap-3">
        <ClipboardList className="w-7 h-7 text-primary" />
        <div>
          <h1 className="text-2xl font-bold">Patient-Reported Outcomes</h1>
          <p className="text-sm text-muted-foreground">
            Validated PHQ-9, GAD-7, and PROMIS-10 instruments with automatic scoring.
          </p>
        </div>
      </div>

      <Tabs value={kind} onValueChange={(v) => { setKind(v as PromKind); setAnswers({}); }}>
        <TabsList>
          <TabsTrigger value="PHQ-9">PHQ-9</TabsTrigger>
          <TabsTrigger value="GAD-7">GAD-7</TabsTrigger>
          <TabsTrigger value="PROMIS-10">PROMIS-10</TabsTrigger>
        </TabsList>

        <TabsContent value={kind} className="space-y-4 mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{inst.title}</CardTitle>
              <p className="text-sm text-muted-foreground">{inst.description}</p>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="space-y-2">
                <Label htmlFor="prom-patient">Patient</Label>
                <Select value={selectedPatientId} onValueChange={setSelectedPatientId}>
                  <SelectTrigger id="prom-patient">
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
                {patients.length === 0 && (
                  <p className="text-xs text-muted-foreground">No patients on your panel yet.</p>
                )}
              </div>

              {inst.questions.map((q, idx) => (
                <div key={q.id} className="space-y-2">
                  <Label className="text-sm">{idx + 1}. {q.text}</Label>
                  <RadioGroup
                    value={answers[q.id]?.toString() ?? ""}
                    onValueChange={(v) => setAnswers(a => ({ ...a, [q.id]: parseInt(v) }))}
                    className="grid grid-cols-1 sm:grid-cols-2 gap-2"
                  >
                    {q.choices.map(c => (
                      <label
                        key={c.value}
                        className="flex items-center gap-2 p-2 rounded border cursor-pointer hover:bg-accent"
                      >
                        <RadioGroupItem value={c.value.toString()} />
                        <span className="text-sm">{c.label}</span>
                      </label>
                    ))}
                  </RadioGroup>
                </div>
              ))}

              <div className="flex items-center justify-between pt-3 border-t">
                <div className="text-sm">
                  {livePreview ? (
                    <>
                      Score: <span className="font-bold">{livePreview.total}</span>{" "}
                      <Badge variant={livePreview.color as any}>{livePreview.severity}</Badge>
                    </>
                  ) : (
                    <span className="text-muted-foreground">Complete all items to score</span>
                  )}
                </div>
                <Button onClick={submit} disabled={!complete || !selectedPatientId || saving}>
                  {saving ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
                  Save Response
                </Button>
              </div>
            </CardContent>
          </Card>

          {trend.length >= 2 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <TrendingUp className="w-4 h-4" /> {kind} Trend
                  {selectedPatient && ` — ${selectedPatient.first_name} ${selectedPatient.last_name}`}
                </CardTitle>
              </CardHeader>
              <CardContent style={{ height: 220 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={trend}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="date" />
                    <YAxis />
                    <Tooltip />
                    <Line type="monotone" dataKey="score" stroke="hsl(var(--primary))" strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          )}
        </TabsContent>
      </Tabs>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Recent {kind} Responses
            {selectedPatient && ` — ${selectedPatient.first_name} ${selectedPatient.last_name}`}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {!selectedPatientId ? (
            <p className="text-sm text-muted-foreground">Select a patient to see their responses.</p>
          ) : loadingHistory ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="w-5 h-5 animate-spin text-primary" />
            </div>
          ) : history.length === 0 ? (
            <p className="text-sm text-muted-foreground">No {kind} responses recorded for this patient yet.</p>
          ) : (
            <div className="space-y-2">
              {history.slice(0, 20).map(r => (
                <div key={r.id} className="flex items-center justify-between p-3 rounded border">
                  <div>
                    <div className="font-medium text-sm">
                      {selectedPatient ? `${selectedPatient.first_name} ${selectedPatient.last_name}` : "Patient"}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {kind} · {format(new Date(r.completed_at), "MMM d, yyyy h:mm a")}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="outline">{r.total_score}</Badge>
                    <Badge variant={severityBadgeVariant(r.severity)} className="capitalize">
                      {r.severity.replace(/_/g, " ")}
                    </Badge>
                    <Button variant="ghost" size="icon" onClick={() => remove(r.id)}>
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
