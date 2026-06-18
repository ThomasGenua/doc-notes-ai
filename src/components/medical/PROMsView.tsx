import { useState, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { ClipboardList, Trash2, TrendingUp } from "lucide-react";
import { toast } from "sonner";
import {
  PROM_INSTRUMENTS, PromKind, loadProms, saveProm, deleteProm, PromResponse,
} from "@/utils/promScoring";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { format } from "date-fns";

export function PROMsView() {
  const [kind, setKind] = useState<PromKind>("PHQ-9");
  const [patientName, setPatientName] = useState("");
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [history, setHistory] = useState<PromResponse[]>(loadProms());

  const inst = PROM_INSTRUMENTS[kind];
  const complete = inst.questions.every(q => answers[q.id] !== undefined);
  const livePreview = complete ? inst.score(answers) : null;

  function submit() {
    if (!patientName.trim()) return toast.error("Enter patient name");
    if (!complete) return toast.error("Answer every question");
    const { total, severity } = inst.score(answers);
    const r: PromResponse = {
      id: crypto.randomUUID(),
      patientName: patientName.trim(),
      kind,
      answers,
      total,
      severity,
      submittedAt: new Date().toISOString(),
    };
    saveProm(r);
    setHistory(loadProms());
    setAnswers({});
    toast.success(`${kind} = ${total} (${severity})`);
  }

  function remove(id: string) {
    deleteProm(id);
    setHistory(loadProms());
  }

  const filterPatient = patientName.trim().toLowerCase();
  const trend = useMemo(() => {
    return history
      .filter(h => h.kind === kind && (!filterPatient || h.patientName.toLowerCase().includes(filterPatient)))
      .slice(0, 12)
      .reverse()
      .map(h => ({ date: format(new Date(h.submittedAt), "MMM d"), score: h.total }));
  }, [history, kind, filterPatient]);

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
              <div>
                <Label htmlFor="pt">Patient name</Label>
                <Input id="pt" value={patientName} onChange={e => setPatientName(e.target.value)} placeholder="Jane Doe" />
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
                <Button onClick={submit} disabled={!complete}>Save Response</Button>
              </div>
            </CardContent>
          </Card>

          {trend.length >= 2 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <TrendingUp className="w-4 h-4" /> {kind} Trend {filterPatient && `— ${patientName}`}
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
          <CardTitle className="text-base">Recent Responses</CardTitle>
        </CardHeader>
        <CardContent>
          {history.length === 0 ? (
            <p className="text-sm text-muted-foreground">No responses yet.</p>
          ) : (
            <div className="space-y-2">
              {history.slice(0, 20).map(r => (
                <div key={r.id} className="flex items-center justify-between p-3 rounded border">
                  <div>
                    <div className="font-medium text-sm">{r.patientName}</div>
                    <div className="text-xs text-muted-foreground">
                      {r.kind} · {format(new Date(r.submittedAt), "MMM d, yyyy h:mm a")}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="outline">{r.total}</Badge>
                    <Badge>{r.severity}</Badge>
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
