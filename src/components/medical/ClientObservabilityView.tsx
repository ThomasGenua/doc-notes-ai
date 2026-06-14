import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { AlertTriangle, Bug, RefreshCw, Trash2, Zap } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import {
  clearTrackedErrors,
  subscribeTrackedErrors,
  trackError,
  type TrackedError,
} from "@/lib/errorTracker";
import { retry } from "@/lib/retry";
import { toast } from "@/hooks/use-toast";

const sourceColor: Record<string, string> = {
  window: "destructive",
  unhandledrejection: "destructive",
  react: "destructive",
  retry: "secondary",
  manual: "outline",
};

export function ClientObservabilityView() {
  const [errors, setErrors] = useState<TrackedError[]>([]);
  const [retryDemo, setRetryDemo] = useState<string>("");

  useEffect(() => subscribeTrackedErrors(setErrors), []);

  const counts = errors.reduce<Record<string, number>>((acc, e) => {
    acc[e.source] = (acc[e.source] ?? 0) + 1;
    return acc;
  }, {});

  async function runRetryDemo() {
    setRetryDemo("Running…");
    let attempts = 0;
    try {
      const result = await retry(
        async () => {
          attempts++;
          if (attempts < 3) throw new Error("Simulated network failure");
          return "ok";
        },
        {
          retries: 4,
          baseDelayMs: 150,
          onRetry: (err, attempt, delay) => {
            trackError(err, "retry", { attempt, delayMs: delay });
          },
        }
      );
      setRetryDemo(`Succeeded after ${attempts} attempts (${result})`);
      toast({ title: "Retry demo", description: `Recovered after ${attempts} attempts` });
    } catch (e) {
      setRetryDemo(`Failed: ${(e as Error).message}`);
    }
  }

  return (
    <div className="flex-1 p-6 space-y-6 overflow-auto">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Bug className="w-6 h-6 text-primary" /> Client Observability
        </h1>
        <p className="text-muted-foreground text-sm">
          In-session runtime errors, unhandled promise rejections, and retry telemetry.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Total errors</CardDescription>
            <CardTitle className="text-3xl">{errors.length}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Window errors</CardDescription>
            <CardTitle className="text-3xl">{counts.window ?? 0}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Unhandled rejections</CardDescription>
            <CardTitle className="text-3xl">{counts.unhandledrejection ?? 0}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Retry events</CardDescription>
            <CardTitle className="text-3xl">{counts.retry ?? 0}</CardTitle>
          </CardHeader>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Zap className="w-4 h-4" /> Retry / backoff
          </CardTitle>
          <CardDescription>
            Wrap transient Supabase / fetch calls in <code>retry()</code> from <code>@/lib/retry</code>.
            Exponential backoff with jitter; default 3 retries.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-center gap-3">
            <Button size="sm" onClick={runRetryDemo}>
              <RefreshCw className="w-4 h-4 mr-2" /> Run retry demo
            </Button>
            {retryDemo && <span className="text-sm text-muted-foreground">{retryDemo}</span>}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4" /> Recent errors
            </CardTitle>
            <CardDescription>Newest first · in-memory ring buffer (last 100)</CardDescription>
          </div>
          <Button size="sm" variant="outline" onClick={clearTrackedErrors} disabled={!errors.length}>
            <Trash2 className="w-4 h-4 mr-2" /> Clear
          </Button>
        </CardHeader>
        <CardContent>
          {errors.length === 0 ? (
            <p className="text-sm text-muted-foreground py-8 text-center">
              No errors captured this session. 🎉
            </p>
          ) : (
            <ScrollArea className="h-[420px] pr-3">
              <div className="space-y-3">
                {errors.map((e) => (
                  <div key={e.id} className="border rounded-md p-3 bg-card">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 mb-1 flex-wrap">
                          <Badge variant={(sourceColor[e.source] ?? "outline") as never}>
                            {e.source}
                          </Badge>
                          <span className="text-xs text-muted-foreground">
                            {formatDistanceToNow(new Date(e.timestamp), { addSuffix: true })}
                          </span>
                        </div>
                        <p className="text-sm font-medium break-words">{e.message}</p>
                        {e.context && Object.keys(e.context).length > 0 && (
                          <pre className="text-[11px] text-muted-foreground mt-1 overflow-x-auto">
                            {JSON.stringify(e.context, null, 2)}
                          </pre>
                        )}
                        {e.stack && (
                          <details className="mt-1">
                            <summary className="text-xs text-muted-foreground cursor-pointer">
                              Stack
                            </summary>
                            <pre className="text-[11px] mt-1 overflow-x-auto whitespace-pre-wrap break-all">
                              {e.stack}
                            </pre>
                          </details>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </ScrollArea>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
