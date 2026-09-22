import { useEffect, useMemo, useState } from "react";
import { BarChart3, CheckCircle2, Clock3, FileText, Stethoscope } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/hooks/useAuth";
import { api } from "@/lib/api/client";

interface ConsultationRow {
  id: string;
  status: string | null;
  created_at: string;
  updated_at: string;
  transcript: string | null;
  notes: string | null;
  patient_name: string | null;
}

export function ReportsView() {
  const { user } = useAuth();
  const [rows, setRows] = useState<ConsultationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void (async () => {
      setLoading(true);
      setError(null);
      const { data, error: queryError } = await api
        .from("patient_notes")
        .select("id, status, created_at, updated_at, transcript, notes, patient_name")
        .eq("physician_id", user.id)
        .order("updated_at", { ascending: false });
      if (cancelled) return;
      if (queryError) {
        setError("Reports could not be loaded. Try again in a moment.");
        setLoading(false);
        return;
      }
      setRows((data ?? []) as ConsultationRow[]);
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [user]);

  const metrics = useMemo(() => {
    const today = new Date();
    const startToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const weekAgo = new Date(startToday);
    weekAgo.setDate(weekAgo.getDate() - 6);
    const isFinal = (status: string | null) => status === "approved" || status === "signed";
    return {
      total: rows.length,
      today: rows.filter((r) => new Date(r.created_at) >= startToday).length,
      open: rows.filter((r) => !isFinal(r.status)).length,
      finalized: rows.filter((r) => isFinal(r.status)).length,
      thisWeek: rows.filter((r) => new Date(r.created_at) >= weekAgo).length,
    };
  }, [rows]);

  return (
    <div className="flex-1 overflow-y-auto p-4 md:p-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <div>
          <p className="text-sm font-medium uppercase tracking-[0.18em] text-primary">Insights</p>
          <h1 className="mt-1 text-2xl font-semibold">Reports</h1>
          <p className="mt-1 text-sm text-muted-foreground">Consultation and clinical-note activity in GPTDoc.</p>
        </div>

        {error ? <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">{error}</div> : null}

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <Metric icon={Stethoscope} label="Total consultations" value={metrics.total} loading={loading} />
          <Metric icon={Clock3} label="Consultations today" value={metrics.today} loading={loading} />
          <Metric icon={FileText} label="Open notes" value={metrics.open} loading={loading} />
          <Metric icon={CheckCircle2} label="Finalized notes" value={metrics.finalized} loading={loading} />
          <Metric icon={BarChart3} label="Last 7 days" value={metrics.thisWeek} loading={loading} />
        </div>

        <Card>
          <CardContent className="p-0">
            <div className="border-b border-border px-5 py-4">
              <h2 className="font-medium">Recent consultations</h2>
            </div>
            {loading ? (
              <div className="p-6 text-sm text-muted-foreground">Loading…</div>
            ) : rows.length === 0 ? (
              <div className="p-8 text-center text-sm text-muted-foreground">No consultations yet.</div>
            ) : (
              <ul className="divide-y divide-border">
                {rows.slice(0, 20).map((row) => {
                  const finalized = row.status === "approved" || row.status === "signed";
                  return (
                    <li key={row.id} className="flex items-center justify-between gap-4 px-5 py-3">
                      <span className="min-w-0">
                        <span className="block font-medium">Clinical consultation</span>
                        <span className="block text-xs text-muted-foreground">{new Date(row.updated_at).toLocaleString()}</span>
                      </span>
                      <Badge variant={finalized ? "secondary" : "outline"}>{finalized ? "Finalized" : "Open"}</Badge>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function Metric({ icon: Icon, label, value, loading }: { icon: typeof Stethoscope; label: string; value: number; loading: boolean }) {
  return (
    <Card>
      <CardContent className="p-5">
        <Icon className="h-5 w-5 text-primary" />
        <p className="mt-4 text-2xl font-semibold tabular-nums">{loading ? "—" : value}</p>
        <p className="mt-1 text-sm text-muted-foreground">{label}</p>
      </CardContent>
    </Card>
  );
}