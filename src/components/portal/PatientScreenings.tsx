import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api/client";
import { useToast } from "@/hooks/use-toast";
import { ClipboardList, Heart, Brain, Loader2, CheckCircle2, FileDown } from "lucide-react";
import { format } from "date-fns";
import { generateScreeningPdf } from "@/utils/screeningPdf";
import CombinedPdfFilterButton from "@/components/medical/CombinedPdfFilterButton";
import { useUiTranslation } from "@/hooks/useUiTranslation";
import {
  GAD7_QUESTIONS,
  PHQ9_QUESTIONS,
  reportsSelfHarm,
  reportsUnsafeHome,
  SCREENING_FREQUENCY,
  SOCIAL_NEEDS_QUESTIONS,
} from "@/lib/portalScreenings";
import { SelfHarmHelp, UnsafeHomeHelp } from "./CrisisHelp";

interface Props {
  patientId: string;
}

function phq9Severity(total: number) {
  if (total >= 20) return { label: "Severe", variant: "destructive" as const };
  if (total >= 15) return { label: "Moderately severe", variant: "destructive" as const };
  if (total >= 10) return { label: "Moderate", variant: "default" as const };
  if (total >= 5) return { label: "Mild", variant: "secondary" as const };
  return { label: "Minimal", variant: "secondary" as const };
}
function gad7Severity(total: number) {
  if (total >= 15) return { label: "Severe", variant: "destructive" as const };
  if (total >= 10) return { label: "Moderate", variant: "default" as const };
  if (total >= 5) return { label: "Mild", variant: "secondary" as const };
  return { label: "Minimal", variant: "secondary" as const };
}

export default function PatientScreenings({ patientId }: Props) {
  const { toast } = useToast();
  const ui = useUiTranslation();
  const [active, setActive] = useState<"phq9" | "gad7" | "prapare" | null>(null);
  // What was just sent, until the patient moves on: where the answers went, and
  // where to turn now if one of them said they were not safe.
  const [sent, setSent] = useState<{ selfHarm: boolean; unsafeHome: boolean } | null>(null);
  const [answers, setAnswers] = useState<Record<string, number | string | boolean>>({});
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState<{ kind: string; score: number | null; level: string | null; date: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [historyFailed, setHistoryFailed] = useState(false);

  const fetchHistory = async () => {
    if (!patientId) return;
    setLoading(true);
    const [{ data: bh, error: bhError }, { data: sdoh, error: sdohError }] = await Promise.all([
      api
        .from("behavioral_screenings")
        .select("screening_type,total_score,severity,completed_at")
        .eq("patient_id", patientId)
        .order("completed_at", { ascending: false }),
      api
        .from("sdoh_screenings")
        .select("screening_type,total_score,risk_level,completed_at")
        .eq("patient_id", patientId)
        .order("completed_at", { ascending: false }),
    ]);

    const combined = [
      ...(bh ?? []).map((r: any) => ({ kind: r.screening_type, score: r.total_score, level: r.severity, date: r.completed_at })),
      ...(sdoh ?? []).map((r: any) => ({ kind: r.screening_type, score: r.total_score, level: r.risk_level, date: r.completed_at })),
    ].sort((a, b) => +new Date(b.date) - +new Date(a.date));
    setHistory(combined);
    setHistoryFailed(Boolean(bhError || sdohError));
    setLoading(false);
  };

  useEffect(() => {
    fetchHistory();
  }, [patientId]);

  const startScreening = (kind: "phq9" | "gad7" | "prapare") => {
    setActive(kind);
    setAnswers({});
    setNotes("");
  };

  const submit = async () => {
    if (!active) return;
    setSaving(true);
    try {
      if (active === "phq9" || active === "gad7") {
        const questions: readonly string[] = active === "phq9" ? PHQ9_QUESTIONS : GAD7_QUESTIONS;
        const total = questions.reduce((s, _, i) => s + ((answers[`q${i + 1}`] as number) ?? 0), 0);
        const sev = active === "phq9" ? phq9Severity(total) : gad7Severity(total);
        const payload = {
          patient_id: patientId,
          screening_type: active === "phq9" ? "PHQ-9" : "GAD-7",
          responses: answers,
          total_score: total,
          severity: sev.label,
          completed_by: "patient",
          completed_at: new Date().toISOString(),
          notes: notes || null,
        };
        const { error } = await api.from("behavioral_screenings").insert(payload);
        if (error) throw error;
      } else {
        // PRAPARE: count concerning answers as a simple risk score
        let risk = 0;
        for (const q of SOCIAL_NEEDS_QUESTIONS) {
          const a = answers[q.key];
          if (q.type === "boolean") {
            const concerning = ["food_insecurity", "housing_instability", "utilities"].includes(q.key) ? true : false;
            if (q.key === "transportation" || q.key === "interpersonal_safety") {
              if (a === false) risk++;
            } else if (a === concerning) risk++;
          }
          if (q.key === "employment" && (a === "Unemployed" || a === "Unable to work")) risk++;
        }
        const level = risk >= 3 ? "high" : risk >= 1 ? "moderate" : "low";
        const payload = {
          patient_id: patientId,
          screening_type: "PRAPARE",
          responses: answers,
          total_score: risk,
          risk_level: level,
          completed_by: "patient",
          completed_at: new Date().toISOString(),
          notes: notes || null,
        };
        const { error } = await api.from("sdoh_screenings").insert(payload);
        if (error) throw error;
      }
      setSent({ selfHarm: active === "phq9" && reportsSelfHarm(answers), unsafeHome: active === "prapare" && reportsUnsafeHome(answers) });
      setActive(null);
      setAnswers({});
      setNotes("");
      fetchHistory();
    } catch (e) {
      toast({ title: "Could not submit", description: e.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const renderFreqQuestions = (items: readonly string[]) => (
    <div className="space-y-4">
      {items.map((q, i) => {
        const key = `q${i + 1}`;
        return (
          <div key={key} className="space-y-2 border-b pb-3 last:border-0">
            <Label className="text-sm font-medium">{i + 1}. {q}</Label>
            <RadioGroup
              value={String(answers[key] ?? "")}
              onValueChange={(v) => setAnswers((a) => ({ ...a, [key]: Number(v) }))}
              className="grid grid-cols-2 md:grid-cols-4 gap-2"
            >
              {SCREENING_FREQUENCY.map((c) => (
                <Label key={c.value} className="flex items-center gap-2 rounded-md border p-2 cursor-pointer hover:bg-accent">
                  <RadioGroupItem value={String(c.value)} /> <span className="text-xs">{c.label}</span>
                </Label>
              ))}
            </RadioGroup>
          </div>
        );
      })}
    </div>
  );

  const renderPrapare = () => (
    <div className="space-y-4">
      {SOCIAL_NEEDS_QUESTIONS.map((q) => (
        <div key={q.key} className="space-y-2 border-b pb-3 last:border-0">
          <Label className="text-sm font-medium">{q.label}</Label>
          {q.type === "boolean" ? (
            <RadioGroup
              value={answers[q.key] === undefined ? "" : String(answers[q.key])}
              onValueChange={(v) => setAnswers((a) => ({ ...a, [q.key]: v === "true" }))}
              className="flex gap-3"
            >
              <Label className="flex items-center gap-2 rounded-md border p-2 cursor-pointer hover:bg-accent">
                <RadioGroupItem value="true" /> Yes
              </Label>
              <Label className="flex items-center gap-2 rounded-md border p-2 cursor-pointer hover:bg-accent">
                <RadioGroupItem value="false" /> No
              </Label>
            </RadioGroup>
          ) : (
            <RadioGroup
              value={(answers[q.key] as string) ?? ""}
              onValueChange={(v) => setAnswers((a) => ({ ...a, [q.key]: v }))}
              className="grid grid-cols-2 md:grid-cols-3 gap-2"
            >
              {q.options!.map((o) => (
                <Label key={o} className="flex items-center gap-2 rounded-md border p-2 cursor-pointer hover:bg-accent">
                  <RadioGroupItem value={o} /> <span className="text-xs">{o}</span>
                </Label>
              ))}
            </RadioGroup>
          )}
        </div>
      ))}
    </div>
  );

  const cards = [
    { id: "phq9" as const, title: "PHQ-9", subtitle: "Depression screening", icon: Brain, desc: "9 questions about your mood over the past 2 weeks." },
    { id: "gad7" as const, title: "GAD-7", subtitle: "Anxiety screening", icon: Heart, desc: "7 questions about anxiety symptoms over the past 2 weeks." },
    { id: "prapare" as const, title: "PRAPARE", subtitle: "Social needs check-in", icon: ClipboardList, desc: "Quick check-in about food, housing, transportation, and safety." },
  ];

  if (active) {
    const title = active === "phq9" ? "PHQ-9 — Depression" : active === "gad7" ? "GAD-7 — Anxiety" : "PRAPARE — Social Needs";
    const intro = active === "prapare"
      ? "Your answers help your care team connect you with resources."
      : "Over the last 2 weeks, how often have you been bothered by the following?";
    const itemCount = active === "phq9" ? PHQ9_QUESTIONS.length : active === "gad7" ? GAD7_QUESTIONS.length : SOCIAL_NEEDS_QUESTIONS.length;
    const answered = active === "prapare"
      ? SOCIAL_NEEDS_QUESTIONS.filter((q) => answers[q.key] !== undefined).length
      : Object.keys(answers).length;

    return (
      <Card>
        <CardHeader>
          <div className="flex items-start justify-between gap-2">
            <div>
              <CardTitle>{title}</CardTitle>
              <CardDescription>{intro}</CardDescription>
            </div>
            <Badge variant="secondary">{answered}/{itemCount}</Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          {active === "phq9" && renderFreqQuestions(PHQ9_QUESTIONS)}
          {active === "gad7" && renderFreqQuestions(GAD7_QUESTIONS)}
          {active === "prapare" && renderPrapare()}

          {/* As soon as the answer is given, not after sending: some people stop here. */}
          {active === "phq9" && reportsSelfHarm(answers) && <SelfHarmHelp />}
          {active === "prapare" && reportsUnsafeHome(answers) && <UnsafeHomeHelp />}

          <div className="space-y-2">
            <Label htmlFor="notes" className="text-sm">Anything you'd like your care team to know? (optional)</Label>
            <Textarea id="notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} />
          </div>

          <div className="flex gap-2 justify-end">
            <Button variant="outline" onClick={() => setActive(null)} disabled={saving}>Cancel</Button>
            <Button onClick={submit} disabled={saving || answered < itemCount}>
              {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Submit screening
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (sent) {
    return (
      <Card>
        <CardContent className="space-y-4 py-6">
          <div role="status" className="space-y-1">
            <p className="flex items-center gap-2 font-medium"><CheckCircle2 className="w-5 h-5 text-primary shrink-0" />{ui("Your answers were sent to your clinic.")}</p>
            <p className="text-sm text-muted-foreground">
              {ui("Your clinician will read them in your chart. Nobody is watching for them right now, so do not use this for anything urgent.")}
            </p>
          </div>
          {sent.selfHarm && <SelfHarmHelp />}
          {sent.unsafeHome && <UnsafeHomeHelp />}
          <Button variant="outline" onClick={() => setSent(null)}>{ui("Back to questionnaires")}</Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Tabs defaultValue="available" className="space-y-4">
      <TabsList>
        <TabsTrigger value="available">Available screenings</TabsTrigger>
        <TabsTrigger value="history">My history</TabsTrigger>
      </TabsList>

      <TabsContent value="available">
        <div className="grid gap-4 md:grid-cols-3">
          {cards.map((c) => {
            const Icon = c.icon;
            return (
              <Card key={c.id} className="hover:shadow-md transition-shadow">
                <CardHeader>
                  <div className="w-10 h-10 rounded-md bg-primary/10 flex items-center justify-center mb-2">
                    <Icon className="w-5 h-5 text-primary" />
                  </div>
                  <CardTitle className="text-lg">{c.title}</CardTitle>
                  <CardDescription>{c.subtitle}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <p className="text-sm text-muted-foreground">{c.desc}</p>
                  <Button size="sm" className="w-full" onClick={() => startScreening(c.id)}>Start</Button>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </TabsContent>

      <TabsContent value="history">
        <Card>
          <CardHeader className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 sm:gap-4 space-y-0">
            <div className="min-w-0">
              <CardTitle className="text-base">Past screenings</CardTitle>
              <CardDescription>Results you've submitted from the portal or in clinic.</CardDescription>
            </div>
            <div className="sm:shrink-0">
              <CombinedPdfFilterButton
                title="My Screening Pack"
                disabled={history.length === 0}
                loadRecords={() => history}
              />
            </div>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="py-6 text-center text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin inline" /> Loading…</div>
            ) : historyFailed ? (
              <div role="alert" className="flex flex-wrap items-center justify-center gap-3 py-6 text-sm">
                {ui("Your past questionnaires could not be loaded.")}
                <Button size="sm" variant="outline" onClick={() => void fetchHistory()}>{ui("Try again")}</Button>
              </div>
            ) : history.length === 0 ? (
              <div className="py-6 text-center text-sm text-muted-foreground">No screenings yet.</div>
            ) : (
              <div className="space-y-2">
                {history.map((h, i) => (
                  <div key={i} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border rounded-md p-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <CheckCircle2 className="w-4 h-4 text-primary shrink-0" />
                      <div className="min-w-0">
                        <div className="font-medium text-sm truncate">{h.kind}</div>
                        <div className="text-xs text-muted-foreground">{format(new Date(h.date), "PPp")}</div>
                      </div>
                    </div>
                    <div className="flex items-center justify-between sm:justify-end gap-3 sm:shrink-0">
                      <div className="text-left sm:text-right">
                        {h.score !== null && <div className="text-sm font-semibold">Score: {h.score}</div>}
                        {h.level && <Badge variant="secondary" className="mt-1 capitalize">{h.level}</Badge>}
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          generateScreeningPdf({
                            current: h,
                            history: history.filter((x) => x.kind === h.kind && x !== h),
                          })
                        }
                      >
                        <FileDown className="w-4 h-4 mr-1" /> PDF
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </TabsContent>
    </Tabs>
  );
}
