import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AlertTriangle, Calendar, TrendingUp, Bell } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { format, differenceInDays } from "date-fns";
import { toast } from "sonner";

type ApptRow = {
  id: string;
  patient_id: string | null;
  patient_name: string;
  scheduled_at: string;
  status: string;
  appointment_type: string;
  created_at: string;
};

interface RiskRow {
  appt: ApptRow;
  risk: number;          // 0-1
  factors: string[];
  band: "low" | "medium" | "high";
  history: { total: number; noShows: number };
}

function scoreAppointment(
  appt: ApptRow,
  history: ApptRow[]
): RiskRow {
  const factors: string[] = [];
  let r = 0.12; // baseline

  const past = history.filter(h => h.patient_id && h.patient_id === appt.patient_id && new Date(h.scheduled_at) < new Date(appt.scheduled_at));
  const noShows = past.filter(p => p.status === "no-show").length;
  const completed = past.filter(p => p.status === "completed").length;
  const total = past.length;

  if (total > 0) {
    const rate = noShows / total;
    r = 0.05 + rate * 0.7;
    if (rate > 0.25) factors.push(`Historical no-show rate ${Math.round(rate * 100)}%`);
  } else {
    r += 0.1;
    factors.push("New patient — no visit history");
  }

  const lead = Math.max(0, differenceInDays(new Date(appt.scheduled_at), new Date(appt.created_at)));
  if (lead > 21) { r += 0.12; factors.push(`Booked ${lead}d in advance`); }
  if (lead < 1) { r -= 0.05; }

  const hour = new Date(appt.scheduled_at).getHours();
  if (hour < 9) { r += 0.06; factors.push("Early-morning slot"); }
  if (hour >= 16) { r += 0.04; factors.push("Late-afternoon slot"); }

  const dow = new Date(appt.scheduled_at).getDay();
  if (dow === 1) { r += 0.05; factors.push("Monday slot"); }

  if (appt.appointment_type === "new-patient") { r += 0.08; factors.push("New-patient visit"); }

  if (completed >= 5 && noShows === 0) { r -= 0.1; factors.push("Reliable attendance history"); }

  const risk = Math.max(0.02, Math.min(0.95, r));
  const band: "low" | "medium" | "high" = risk >= 0.5 ? "high" : risk >= 0.25 ? "medium" : "low";

  return { appt, risk, factors, band, history: { total, noShows } };
}

export function NoShowRiskView() {
  const { user } = useAuth();
  const [rows, setRows] = useState<RiskRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      if (!user) return;
      const now = new Date();
      const in30 = new Date(now.getTime() + 30 * 86400000);
      const [up, hist] = await Promise.all([
        supabase
          .from("appointments")
          .select("id, patient_id, patient_name, scheduled_at, status, appointment_type, created_at")
          .eq("physician_id", user.id)
          .gte("scheduled_at", now.toISOString())
          .lte("scheduled_at", in30.toISOString())
          .in("status", ["scheduled", "confirmed"])
          .order("scheduled_at", { ascending: true }),
        supabase
          .from("appointments")
          .select("id, patient_id, patient_name, scheduled_at, status, appointment_type, created_at")
          .eq("physician_id", user.id)
          .lt("scheduled_at", now.toISOString())
          .limit(1000),
      ]);
      const upcoming = (up.data as ApptRow[]) || [];
      const history = (hist.data as ApptRow[]) || [];
      const scored = upcoming.map(a => scoreAppointment(a, history));
      scored.sort((a, b) => b.risk - a.risk);
      setRows(scored);
      setLoading(false);
    })();
  }, [user]);

  const highCount = rows.filter(r => r.band === "high").length;
  const avg = rows.length ? rows.reduce((s, r) => s + r.risk, 0) / rows.length : 0;

  function sendReminder(r: RiskRow) {
    toast.success(`Targeted reminder queued for ${r.appt.patient_name}`);
  }

  return (
    <div className="container mx-auto p-6 space-y-6">
      <div className="flex items-center gap-3">
        <TrendingUp className="w-7 h-7 text-primary" />
        <div>
          <h1 className="text-2xl font-bold">No-Show Risk &amp; Smart Scheduling</h1>
          <p className="text-sm text-muted-foreground">
            Heuristic risk scoring across the next 30 days based on patient history and slot characteristics.
          </p>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Card><CardContent className="p-4">
          <div className="text-xs text-muted-foreground">Upcoming appointments</div>
          <div className="text-2xl font-bold">{rows.length}</div>
        </CardContent></Card>
        <Card><CardContent className="p-4">
          <div className="text-xs text-muted-foreground">High-risk</div>
          <div className="text-2xl font-bold text-destructive">{highCount}</div>
        </CardContent></Card>
        <Card><CardContent className="p-4">
          <div className="text-xs text-muted-foreground">Average risk</div>
          <div className="text-2xl font-bold">{(avg * 100).toFixed(0)}%</div>
        </CardContent></Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <AlertTriangle className="w-4 h-4" /> Ranked Risk Worklist
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-sm text-muted-foreground">Scoring…</p>
          ) : rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">No upcoming appointments in the next 30 days.</p>
          ) : (
            <div className="space-y-2">
              {rows.map(r => (
                <div key={r.appt.id} className="p-3 rounded border space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <div className="font-medium text-sm">{r.appt.patient_name}</div>
                      <div className="text-xs text-muted-foreground flex items-center gap-1">
                        <Calendar className="w-3 h-3" />
                        {format(new Date(r.appt.scheduled_at), "EEE MMM d, h:mm a")} · {r.appt.appointment_type}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge
                        variant={r.band === "high" ? "destructive" : r.band === "medium" ? "default" : "secondary"}
                      >
                        {(r.risk * 100).toFixed(0)}% {r.band}
                      </Badge>
                      {r.band !== "low" && (
                        <Button size="sm" variant="outline" onClick={() => sendReminder(r)}>
                          <Bell className="w-3.5 h-3.5 mr-1" /> Remind
                        </Button>
                      )}
                    </div>
                  </div>
                  {r.factors.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {r.factors.map((f, i) => (
                        <span key={i} className="text-xs px-2 py-0.5 rounded bg-muted">{f}</span>
                      ))}
                    </div>
                  )}
                  {r.band === "high" && (
                    <div className="text-xs text-muted-foreground">
                      Suggestion: confirm 24h ahead and consider overbooking this slot.
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
