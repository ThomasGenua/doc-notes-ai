import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "@/hooks/use-toast";
import { Activity, Play, CheckCircle2, XCircle, Loader2, Sparkles } from "lucide-react";
import { formatDistanceToNow } from "date-fns";

type AIOutput = {
  id: string;
  function_name: string;
  model: string | null;
  status: string;
  latency_ms: number | null;
  total_tokens: number | null;
  accepted: boolean | null;
  error_message: string | null;
  created_at: string;
  input_summary: string | null;
};

type SmokeTest = {
  name: string;
  fn: string;
  payload: Record<string, unknown>;
};

const SMOKE_TESTS: SmokeTest[] = [
  { name: "ICD lookup", fn: "icd-lookup", payload: { query: "type 2 diabetes" } },
  { name: "Drug interaction", fn: "drug-interaction", payload: { medications: ["warfarin", "aspirin"] } },
  { name: "Differential dx", fn: "differential-diagnosis", payload: { symptoms: "chest pain, shortness of breath", patientContext: { age: 55, gender: "male" } } },
  { name: "Treatment suggestions", fn: "treatment-suggestions", payload: { diagnosis: "Hypertension", patientContext: { age: 60 } } },
  { name: "Risk calculator", fn: "risk-calculator", payload: { calculator: "ASCVD", inputs: { age: 55, gender: "male", systolicBP: 140 } } },
  { name: "AI coding", fn: "ai-coding-suggestions", payload: { noteText: "Patient presents with cough and fever for 3 days.", chiefComplaint: "Cough", diagnosis: "URI" } },
  { name: "CDS rules", fn: "clinical-decision-support", payload: { patientContext: { age: 70, problems: ["hypertension"], medications: ["lisinopril"] } } },
  { name: "Triage message", fn: "triage-message", payload: { message: "I need a refill on my blood pressure medicine" } },
  { name: "Draft reply", fn: "draft-message-reply", payload: { message: "When are you open?", category: "admin" } },
];

type SmokeResult = {
  name: string;
  fn: string;
  status: "pending" | "running" | "pass" | "fail";
  latencyMs?: number;
  error?: string;
};

export function AIObservabilityView() {
  const { user } = useAuth();
  const [outputs, setOutputs] = useState<AIOutput[]>([]);
  const [loading, setLoading] = useState(true);
  const [results, setResults] = useState<SmokeResult[]>(
    SMOKE_TESTS.map((t) => ({ name: t.name, fn: t.fn, status: "pending" })),
  );
  const [running, setRunning] = useState(false);

  const load = async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from("ai_outputs")
      .select("id,function_name,model,status,latency_ms,total_tokens,accepted,error_message,created_at,input_summary")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) {
      toast({ title: "Failed to load AI outputs", description: error.message, variant: "destructive" });
    } else {
      setOutputs(data || []);
    }
    setLoading(false);
  };

  useEffect(() => {
    load();
  }, []);

  const runSmokeTests = async () => {
    if (!user) {
      toast({ title: "Sign in required", variant: "destructive" });
      return;
    }
    setRunning(true);
    const next: SmokeResult[] = SMOKE_TESTS.map((t) => ({ name: t.name, fn: t.fn, status: "pending" }));
    setResults(next);

    for (let i = 0; i < SMOKE_TESTS.length; i++) {
      const test = SMOKE_TESTS[i];
      next[i] = { ...next[i], status: "running" };
      setResults([...next]);
      const start = performance.now();
      let status: SmokeResult["status"] = "pass";
      let error: string | undefined;
      try {
        const { error: invokeError } = await supabase.functions.invoke(test.fn, { body: test.payload });
        if (invokeError) {
          status = "fail";
          error = invokeError.message;
        }
      } catch (e) {
        status = "fail";
        error = e instanceof Error ? e.message : "Unknown error";
      }
      const latencyMs = Math.round(performance.now() - start);
      next[i] = { ...next[i], status, latencyMs, error };
      setResults([...next]);

      await supabase.from("ai_outputs").insert({
        user_id: user.id,
        function_name: test.fn,
        status: status === "pass" ? "success" : "error",
        latency_ms: latencyMs,
        error_message: error,
        input_summary: `[smoke test] ${test.name}`,
      });
    }
    setRunning(false);
    toast({ title: "Smoke tests complete" });
    load();
  };

  const stats = (() => {
    const byFn = new Map<string, { calls: number; errors: number; totalLatency: number; tokens: number }>();
    for (const o of outputs) {
      const s = byFn.get(o.function_name) || { calls: 0, errors: 0, totalLatency: 0, tokens: 0 };
      s.calls++;
      if (o.status === "error") s.errors++;
      if (o.latency_ms) s.totalLatency += o.latency_ms;
      if (o.total_tokens) s.tokens += o.total_tokens;
      byFn.set(o.function_name, s);
    }
    return Array.from(byFn.entries())
      .map(([fn, s]) => ({
        fn,
        calls: s.calls,
        errors: s.errors,
        errorRate: s.calls ? Math.round((s.errors / s.calls) * 100) : 0,
        avgLatency: s.calls ? Math.round(s.totalLatency / s.calls) : 0,
        tokens: s.tokens,
      }))
      .sort((a, b) => b.calls - a.calls);
  })();

  const totalCalls = outputs.length;
  const totalErrors = outputs.filter((o) => o.status === "error").length;
  const overallErrorRate = totalCalls ? Math.round((totalErrors / totalCalls) * 100) : 0;
  const acceptedCount = outputs.filter((o) => o.accepted === true).length;
  const rejectedCount = outputs.filter((o) => o.accepted === false).length;

  return (
    <div className="flex-1 overflow-auto p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold flex items-center gap-2">
            <Sparkles className="w-6 h-6 text-primary" />
            AI Observability
          </h1>
          <p className="text-muted-foreground text-sm">Usage, latency, errors, and audit trail for every AI-generated artifact.</p>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card>
          <CardHeader className="pb-2"><CardDescription>Total calls (last 100)</CardDescription></CardHeader>
          <CardContent><div className="text-2xl font-semibold">{totalCalls}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardDescription>Error rate</CardDescription></CardHeader>
          <CardContent><div className="text-2xl font-semibold">{overallErrorRate}%</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardDescription>Accepted</CardDescription></CardHeader>
          <CardContent><div className="text-2xl font-semibold text-emerald-500">{acceptedCount}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardDescription>Rejected</CardDescription></CardHeader>
          <CardContent><div className="text-2xl font-semibold text-destructive">{rejectedCount}</div></CardContent>
        </Card>
      </div>

      <Tabs defaultValue="dashboard" className="space-y-4">
        <TabsList>
          <TabsTrigger value="dashboard">Usage by function</TabsTrigger>
          <TabsTrigger value="outputs">Recent outputs</TabsTrigger>
          <TabsTrigger value="smoke">Smoke tests</TabsTrigger>
        </TabsList>

        <TabsContent value="dashboard">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Per-function metrics</CardTitle>
              <CardDescription>Calls, error rate, average latency, total tokens.</CardDescription>
            </CardHeader>
            <CardContent>
              {loading ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : stats.length === 0 ? (
                <p className="text-sm text-muted-foreground">No AI calls logged yet. Run smoke tests to populate.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Function</TableHead>
                      <TableHead className="text-right">Calls</TableHead>
                      <TableHead className="text-right">Errors</TableHead>
                      <TableHead className="text-right">Error rate</TableHead>
                      <TableHead className="text-right">Avg latency</TableHead>
                      <TableHead className="text-right">Tokens</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {stats.map((s) => (
                      <TableRow key={s.fn}>
                        <TableCell className="font-mono text-xs">{s.fn}</TableCell>
                        <TableCell className="text-right">{s.calls}</TableCell>
                        <TableCell className="text-right">{s.errors}</TableCell>
                        <TableCell className="text-right">
                          <Badge variant={s.errorRate > 10 ? "destructive" : "secondary"}>{s.errorRate}%</Badge>
                        </TableCell>
                        <TableCell className="text-right">{s.avgLatency}ms</TableCell>
                        <TableCell className="text-right">{s.tokens.toLocaleString()}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="outputs">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Recent AI outputs</CardTitle>
              <CardDescription>Last 100 generations with provenance.</CardDescription>
            </CardHeader>
            <CardContent>
              {loading ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : outputs.length === 0 ? (
                <p className="text-sm text-muted-foreground">No outputs yet.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>When</TableHead>
                      <TableHead>Function</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Latency</TableHead>
                      <TableHead>Summary</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {outputs.map((o) => (
                      <TableRow key={o.id}>
                        <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                          {formatDistanceToNow(new Date(o.created_at), { addSuffix: true })}
                        </TableCell>
                        <TableCell className="font-mono text-xs">{o.function_name}</TableCell>
                        <TableCell>
                          <Badge variant={o.status === "success" ? "secondary" : "destructive"}>{o.status}</Badge>
                        </TableCell>
                        <TableCell className="text-xs">{o.latency_ms ? `${o.latency_ms}ms` : "—"}</TableCell>
                        <TableCell className="text-xs max-w-md truncate">
                          {o.error_message || o.input_summary || "—"}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="smoke">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-lg">Edge function smoke tests</CardTitle>
                  <CardDescription>Hit each AI function with a sample payload and log the result.</CardDescription>
                </div>
                <Button onClick={runSmokeTests} disabled={running}>
                  {running ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Play className="w-4 h-4 mr-2" />}
                  Run all
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Test</TableHead>
                    <TableHead>Function</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Latency</TableHead>
                    <TableHead>Details</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {results.map((r) => (
                    <TableRow key={r.fn}>
                      <TableCell>{r.name}</TableCell>
                      <TableCell className="font-mono text-xs">{r.fn}</TableCell>
                      <TableCell>
                        {r.status === "pending" && <Badge variant="outline">pending</Badge>}
                        {r.status === "running" && (
                          <Badge variant="secondary" className="flex items-center gap-1 w-fit">
                            <Loader2 className="w-3 h-3 animate-spin" /> running
                          </Badge>
                        )}
                        {r.status === "pass" && (
                          <Badge variant="secondary" className="flex items-center gap-1 w-fit text-emerald-500">
                            <CheckCircle2 className="w-3 h-3" /> pass
                          </Badge>
                        )}
                        {r.status === "fail" && (
                          <Badge variant="destructive" className="flex items-center gap-1 w-fit">
                            <XCircle className="w-3 h-3" /> fail
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-xs">{r.latencyMs ? `${r.latencyMs}ms` : "—"}</TableCell>
                      <TableCell className="text-xs text-muted-foreground max-w-md truncate">{r.error || "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}

export default AIObservabilityView;
