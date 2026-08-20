import { useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { Users, Search, Clock, AlertTriangle, Stethoscope, User, Loader2, Phone, TrendingDown, FileText } from "lucide-react";
import { format, differenceInDays, differenceInWeeks } from "date-fns";
import { TimeLogger } from "./TimeLogger";
import { BehavioralNoteTemplatePicker } from "./BehavioralNoteTemplatePicker";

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
  enrollment_date: string;
  latest_score?: number;
  latest_instrument?: string;
  weeks_in_treatment?: number;
}

type SortKey = "next_due" | "severity" | "minutes";

export function BhmCaseloadView() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [rows, setRows] = useState<CaseloadRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "overdue" | "consult">("all");
  const [sort, setSort] = useState<SortKey>("next_due");
  const [noteFor, setNoteFor] = useState<CaseloadRow | null>(null);

  useEffect(() => {
    if (user) fetchData();
  }, [user]);

  async function fetchData() {
    if (!user) return;
    setLoading(true);
    const [{ data: cas }, { data: scr }] = await Promise.all([
      supabase
        .from("bhm_caseload")
        .select("*, patients(first_name, last_name)")
        .eq("physician_id", user.id)
        .order("enrollment_date", { ascending: false }),
      supabase
        .from("behavioral_screenings")
        .select("patient_id, screening_type, total_score, completed_at")
        .eq("physician_id", user.id)
        .order("completed_at", { ascending: false }),
    ]);

    const latestByPatient = new Map<string, { score: number; instrument: string; date: string }>();
    const firstByPatient = new Map<string, string>();
    for (const s of scr || []) {
      if (!latestByPatient.has(s.patient_id))
        latestByPatient.set(s.patient_id, { score: s.total_score, instrument: s.screening_type, date: s.completed_at });
      firstByPatient.set(s.patient_id, s.completed_at); // will end at oldest
    }

    setRows(
      (cas || []).map((c: any) => {
        const latest = latestByPatient.get(c.patient_id);
        const first = firstByPatient.get(c.patient_id);
        return {
          ...c,
          patient_name: c.patients ? `${c.patients.first_name} ${c.patients.last_name}` : undefined,
          total_contact_minutes: c.total_contact_minutes ?? 0,
          latest_score: latest?.score,
          latest_instrument: latest?.instrument,
          weeks_in_treatment: first ? differenceInWeeks(new Date(), new Date(first)) : undefined,
        };
      }),
    );
    setLoading(false);
  }

  const filtered = useMemo(() => {
    let out = rows.filter((r) =>
      (r.patient_name || "").toLowerCase().includes(search.toLowerCase()),
    );
    if (filter === "overdue")
      out = out.filter(
        (r) => r.next_contact_due && differenceInDays(new Date(r.next_contact_due), new Date()) < 0,
      );
    if (filter === "consult") out = out.filter((r) => r.psychiatric_consult_needed);

    out = [...out].sort((a, b) => {
      if (sort === "minutes") return b.total_contact_minutes - a.total_contact_minutes;
      if (sort === "severity") return (b.latest_score || 0) - (a.latest_score || 0);
      // next_due
      const av = a.next_contact_due ? new Date(a.next_contact_due).getTime() : Infinity;
      const bv = b.next_contact_due ? new Date(b.next_contact_due).getTime() : Infinity;
      return av - bv;
    });
    return out;
  }, [rows, search, filter, sort]);

  async function escalate(row: CaseloadRow) {
    if (!user) return;
    // A care manager escalating a patient to psychiatry was told it worked
    // whether or not either write landed. Both are checked now, and the flag is
    // only set once the referral itself exists — the reverse order would mark
    // the caseload row as escalated with no consult behind it.
    const { error: reviewError } = await supabase.from("psych_consult_reviews").insert({
      patient_id: row.patient_id,
      physician_id: user.id,
      caseload_id: row.id,
      status: "pending",
      recommendation: "Care manager escalation",
    } as any);
    if (reviewError) {
      toast({ title: "Could not escalate", description: reviewError.message, variant: "destructive" });
      return;
    }
    const { error: flagError } = await supabase
      .from("bhm_caseload")
      .update({ psychiatric_consult_needed: true })
      .eq("id", row.id);
    if (flagError) {
      toast({
        title: "Consult requested, but the caseload flag did not save",
        description: `${flagError.message}. The referral exists; this patient will not show as awaiting a consult.`,
        variant: "destructive",
      });
      fetchData();
      return;
    }
    toast({ title: "Escalated to psychiatric consult" });
    fetchData();
  }

  async function scheduleFollowUp(row: CaseloadRow, days: number) {
    const next = new Date();
    next.setDate(next.getDate() + days);
    const { error } = await supabase
      .from("bhm_caseload")
      .update({
        next_contact_due: next.toISOString(),
        last_contact_date: new Date().toISOString(),
      })
      .eq("id", row.id);
    if (error) {
      toast({ title: "Could not schedule the follow-up", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: "Follow-up scheduled", description: format(next, "PPP") });
    fetchData();
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="border-b bg-card px-4 py-3 md:px-6 md:py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="flex items-center gap-3">
          <Users className="w-5 h-5 text-primary" />
          <div>
            <h1 className="text-lg font-semibold">BH Care Manager Workqueue</h1>
            <p className="text-xs text-muted-foreground">CoCM caseload · 99492 / 99493 / 99494</p>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4 md:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              placeholder="Search patients..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant={filter === "all" ? "default" : "outline"} onClick={() => setFilter("all")}>All</Button>
            <Button size="sm" variant={filter === "overdue" ? "default" : "outline"} onClick={() => setFilter("overdue")}>Overdue</Button>
            <Button size="sm" variant={filter === "consult" ? "default" : "outline"} onClick={() => setFilter("consult")}>Consult needed</Button>
            <select
              className="h-9 rounded-md border border-input bg-background px-2 text-sm"
              value={sort}
              onChange={(e) => setSort(e.target.value as SortKey)}
            >
              <option value="next_due">Next due</option>
              <option value="severity">Severity</option>
              <option value="minutes">Minutes logged</option>
            </select>
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-6 h-6 animate-spin text-primary" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground">No caseload entries match.</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filtered.map((r) => {
              const overdue =
                r.next_contact_due &&
                differenceInDays(new Date(r.next_contact_due), new Date()) < 0;
              const dueSoon =
                r.next_contact_due &&
                !overdue &&
                differenceInDays(new Date(r.next_contact_due), new Date()) <= 7;
              const billTier =
                r.total_contact_minutes >= 70
                  ? "99494 (add-on)"
                  : r.total_contact_minutes >= 60
                    ? "99493 (subseq)"
                    : r.total_contact_minutes >= 36
                      ? "99492 (initial)"
                      : `${36 - r.total_contact_minutes} min to 99492`;
              return (
                <Card key={r.id} className={overdue ? "border-destructive/40" : ""}>
                  <CardHeader className="pb-2">
                    <div className="flex items-start justify-between gap-2">
                      <CardTitle className="text-base flex items-center gap-2 min-w-0">
                        <User className="w-4 h-4 text-muted-foreground shrink-0" />
                        <span className="truncate">{r.patient_name || "Unknown"}</span>
                      </CardTitle>
                      <div className="flex flex-col items-end gap-1">
                        {r.psychiatric_consult_needed && (
                          <Badge variant="destructive" className="gap-1">
                            <Stethoscope className="w-3 h-3" />Consult
                          </Badge>
                        )}
                        {overdue && <Badge variant="destructive">Overdue</Badge>}
                        {dueSoon && <Badge className="bg-warning hover:bg-warning">Due this week</Badge>}
                      </div>
                    </div>
                    <p className="text-xs text-muted-foreground capitalize">
                      {r.primary_condition.replace("_", " ")} · {r.status.replace("_", " ")}
                    </p>
                  </CardHeader>
                  <CardContent className="space-y-2 text-sm">
                    {r.latest_score !== undefined && (
                      <div className="flex items-center gap-2">
                        <TrendingDown className="w-4 h-4 text-muted-foreground" />
                        <span className="uppercase text-xs">{r.latest_instrument}</span>
                        <span className="font-medium">{r.latest_score}</span>
                        {r.weeks_in_treatment !== undefined && (
                          <span className="text-muted-foreground text-xs">· {r.weeks_in_treatment}w in tx</span>
                        )}
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <Phone className="w-4 h-4 text-muted-foreground" />
                      <span>
                        {r.last_contact_date
                          ? `Last ${format(new Date(r.last_contact_date), "MMM d")}`
                          : "No contact yet"}
                      </span>
                    </div>
                    {r.next_contact_due && (
                      <div className="flex items-center gap-2">
                        <AlertTriangle className={`w-4 h-4 ${overdue ? "text-destructive" : "text-muted-foreground"}`} />
                        <span>Next: {format(new Date(r.next_contact_due), "MMM d, yyyy")}</span>
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <Clock className="w-4 h-4 text-muted-foreground" />
                      <span>{r.total_contact_minutes} min · {billTier}</span>
                    </div>
                    <div className="pt-2 border-t space-y-2">
                      <TimeLogger
                        table="bhm_caseload"
                        rowId={r.id}
                        minutesColumn="total_contact_minutes"
                        currentMinutes={r.total_contact_minutes}
                        onSaved={fetchData}
                      />
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" onClick={() => scheduleFollowUp(r, 7)}>
                          Log contact + 7d
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => scheduleFollowUp(r, 14)}>
                          +14d
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => setNoteFor(r)}>
                          <FileText className="w-3.5 h-3.5 mr-1" /> Note
                        </Button>
                        {!r.psychiatric_consult_needed && (
                          <Button size="sm" variant="destructive" onClick={() => escalate(r)}>
                            <Stethoscope className="w-3.5 h-3.5 mr-1" /> Escalate
                          </Button>
                        )}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      <BehavioralNoteTemplatePicker
        open={!!noteFor}
        onOpenChange={(o) => !o && setNoteFor(null)}
        patientId={noteFor?.patient_id}
        patientName={noteFor?.patient_name}
        defaultCategory="bh"
        onSaved={fetchData}
      />
    </div>
  );
}

export default BhmCaseloadView;
