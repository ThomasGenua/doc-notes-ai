import { useState, useEffect, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { Users, AlertTriangle, Activity, TrendingUp, Target, PhoneOutgoing, Loader2 } from "lucide-react";
import { PieChart, Pie, Cell, BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer } from "recharts";
import { TableSkeleton } from "@/components/TableSkeleton";

const RISK_COLORS = ["hsl(var(--chart-1))", "hsl(var(--chart-2))", "hsl(var(--chart-3))", "hsl(var(--chart-4))"];

type PatientRow = {
  id: string;
  first_name: string;
  last_name: string;
  date_of_birth: string | null;
  gender: string | null;
  medical_history: string[] | null;
};

type CohortKey = "diabetes_a1c" | "htn_bp" | "preventive";

interface Cohort {
  key: CohortKey;
  title: string;
  description: string;
  patients: PatientRow[];
}

const MS_DAY = 86_400_000;

export function PopulationHealthView() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [stats, setStats] = useState({ total: 0, withProblems: 0, avgAge: 0 });
  const [riskDist, setRiskDist] = useState<{ name: string; value: number }[]>([]);
  const [conditionData, setConditionData] = useState<{ name: string; count: number }[]>([]);
  const [genderData, setGenderData] = useState<{ name: string; value: number }[]>([]);
  const [cohorts, setCohorts] = useState<Cohort[]>([]);
  const [loading, setLoading] = useState(true);
  const [outreachingId, setOutreachingId] = useState<string | null>(null);

  useEffect(() => {
    if (user) fetchData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const fetchData = async () => {
    if (!user) return;
    setLoading(true);

    const [patientsRes, problemsRes, careGapsRes, labsRes, vitalsRes, apptsRes] = await Promise.all([
      supabase.from("patients").select("id, first_name, last_name, date_of_birth, gender, medical_history").eq("physician_id", user.id),
      supabase.from("patient_problems").select("patient_id, problem_name, status").eq("physician_id", user.id).eq("status", "active"),
      supabase.from("care_gaps").select("status, priority").eq("physician_id", user.id),
      supabase.from("lab_results").select("patient_id, test_name, test_date").eq("physician_id", user.id),
      supabase.from("vitals").select("patient_id, blood_pressure_systolic, recorded_at").eq("physician_id", user.id),
      supabase.from("appointments").select("patient_id, scheduled_at, appointment_type, status").eq("physician_id", user.id).eq("status", "completed"),
    ]);

    const patients = (patientsRes.data || []) as PatientRow[];
    const problems = problemsRes.data || [];
    const careGaps = careGapsRes.data || [];
    const labs = labsRes.data || [];
    const vitals = vitalsRes.data || [];
    const appts = apptsRes.data || [];

    const total = patients.length;
    const ages = patients.filter(p => p.date_of_birth).map(p => Math.floor((Date.now() - new Date(p.date_of_birth!).getTime()) / 31557600000));
    const avgAge = ages.length ? Math.round(ages.reduce((a, b) => a + b, 0) / ages.length) : 0;
    const idsWithProblems = new Set(problems.map(p => p.patient_id));
    setStats({ total, withProblems: idsWithProblems.size, avgAge });

    const openGaps = careGaps.filter(g => g.status === "open");
    const high = openGaps.filter(g => g.priority === "high").length;
    const med = openGaps.filter(g => g.priority === "medium").length;
    const low = openGaps.filter(g => g.priority === "low").length;
    const none = Math.max(0, total - high - med - low);
    setRiskDist([
      { name: "Low Risk", value: none + low },
      { name: "Medium Risk", value: med },
      { name: "High Risk", value: high },
    ].filter(d => d.value > 0));

    const condMap: Record<string, number> = {};
    problems.forEach(p => { condMap[p.problem_name] = (condMap[p.problem_name] || 0) + 1; });
    setConditionData(Object.entries(condMap).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, count]) => ({ name: name.substring(0, 20), count })));

    const genderMap: Record<string, number> = {};
    patients.forEach(p => { const g = p.gender || "Unknown"; genderMap[g] = (genderMap[g] || 0) + 1; });
    setGenderData(Object.entries(genderMap).map(([name, value]) => ({ name, value })));

    // ---- Cohort/care-gap rules ----
    const hasCondition = (p: PatientRow, needle: string) => {
      const hay = [
        ...(p.medical_history || []),
        ...problems.filter(pr => pr.patient_id === p.id).map(pr => pr.problem_name),
      ].join(" ").toLowerCase();
      return hay.includes(needle.toLowerCase());
    };

    const mostRecent = <T extends { test_date?: string; recorded_at?: string; scheduled_at?: string }>(rows: T[], dateKey: keyof T) => {
      const dates = rows.map(r => new Date((r as any)[dateKey]).getTime()).filter(n => !isNaN(n));
      return dates.length ? Math.max(...dates) : 0;
    };

    const diabeticsOverdueA1c = patients
      .filter(p => hasCondition(p, "diabet"))
      .filter(p => {
        const a1cs = labs.filter(l => l.patient_id === p.id && /a1c|hba1c/i.test(l.test_name));
        const last = mostRecent(a1cs, "test_date");
        return !last || Date.now() - last > 180 * MS_DAY;
      });

    const htnNoBp = patients
      .filter(p => hasCondition(p, "hypertens") || hasCondition(p, "htn"))
      .filter(p => {
        const bps = vitals.filter(v => v.patient_id === p.id && v.blood_pressure_systolic != null);
        const last = mostRecent(bps, "recorded_at");
        return !last || Date.now() - last > 90 * MS_DAY;
      });

    const noPreventive = patients
      .filter(p => p.date_of_birth && (Date.now() - new Date(p.date_of_birth).getTime()) / 31557600000 >= 18)
      .filter(p => {
        const visits = appts.filter(a => a.patient_id === p.id);
        const last = mostRecent(visits, "scheduled_at");
        return !last || Date.now() - last > 365 * MS_DAY;
      });

    setCohorts([
      { key: "diabetes_a1c", title: "Diabetics overdue A1c (>6 mo)", description: "Patients with diabetes missing a recent HbA1c", patients: diabeticsOverdueA1c },
      { key: "htn_bp", title: "HTN without recent BP (>3 mo)", description: "Hypertensive patients missing a recent blood-pressure reading", patients: htnNoBp },
      { key: "preventive", title: "Adults overdue annual visit (>12 mo)", description: "Adults with no completed visit in the last year", patients: noPreventive },
    ]);

    setLoading(false);
  };

  const sendOutreach = async (p: PatientRow, cohort: Cohort) => {
    if (!user) return;
    setOutreachingId(p.id);
    try {
      const recallType = cohort.key === "diabetes_a1c" ? "lab_followup" : cohort.key === "htn_bp" ? "chronic_care" : "annual_visit";
      const dueDate = new Date(Date.now() + 14 * MS_DAY).toISOString().slice(0, 10);
      const { error } = await supabase.from("recall_list").insert({
        physician_id: user.id,
        patient_id: p.id,
        patient_name: `${p.first_name} ${p.last_name}`,
        recall_type: recallType,
        due_date: dueDate,
        status: "pending",
        attempts: 0,
        contact_method: "phone",
        notes: cohort.title,
      });
      if (error) throw error;
      toast({ title: "Recall created", description: `${p.first_name} ${p.last_name} added to recall list (due ${dueDate}).` });
    } catch (e) {
      toast({ title: "Couldn't create recall", description: e instanceof Error ? e.message : "Unknown", variant: "destructive" });
    } finally {
      setOutreachingId(null);
    }
  };

  const totalGaps = useMemo(() => cohorts.reduce((s, c) => s + c.patients.length, 0), [cohorts]);

  return (
    <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
      <div>
        <h1 className="text-xl md:text-2xl font-bold text-foreground flex items-center gap-2">
          <Users className="w-5 h-5 md:w-6 md:h-6 text-primary flex-shrink-0" /> <span className="truncate">Population Health Dashboard</span>
        </h1>
        <p className="text-muted-foreground">Panel-level risk distribution, care gap cohorts, and recall outreach</p>
      </div>

      {loading ? <TableSkeleton rows={4} /> : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 md:gap-4">
            <Card><CardContent className="pt-4 md:pt-6 text-center"><p className="text-2xl md:text-3xl font-bold text-primary">{stats.total}</p><p className="text-xs md:text-sm text-muted-foreground">Total Patients</p></CardContent></Card>
            <Card><CardContent className="pt-4 md:pt-6 text-center"><p className="text-2xl md:text-3xl font-bold text-primary">{stats.withProblems}</p><p className="text-xs md:text-sm text-muted-foreground">Active Problems</p></CardContent></Card>
            <Card><CardContent className="pt-4 md:pt-6 text-center"><p className="text-2xl md:text-3xl font-bold text-primary">{stats.avgAge}</p><p className="text-xs md:text-sm text-muted-foreground">Average Age</p></CardContent></Card>
            <Card><CardContent className="pt-4 md:pt-6 text-center"><p className="text-2xl md:text-3xl font-bold text-destructive">{totalGaps}</p><p className="text-xs md:text-sm text-muted-foreground">Open Care Gaps</p></CardContent></Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader><CardTitle className="flex items-center gap-2"><AlertTriangle className="w-5 h-5" /> Risk Distribution</CardTitle></CardHeader>
              <CardContent>
                {riskDist.length > 0 ? (
                  <ResponsiveContainer width="100%" height={250}>
                    <PieChart>
                      <Pie data={riskDist} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={80} label={({ name, value }) => `${name}: ${value}`}>
                        {riskDist.map((_, i) => <Cell key={i} fill={RISK_COLORS[i % RISK_COLORS.length]} />)}
                      </Pie>
                      <Tooltip />
                    </PieChart>
                  </ResponsiveContainer>
                ) : <p className="text-muted-foreground">No risk data available</p>}
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle className="flex items-center gap-2"><Activity className="w-5 h-5" /> Condition Prevalence</CardTitle></CardHeader>
              <CardContent>
                {conditionData.length > 0 ? (
                  <ResponsiveContainer width="100%" height={250}>
                    <BarChart data={conditionData}>
                      <XAxis dataKey="name" angle={-45} textAnchor="end" height={80} tick={{ fontSize: 10 }} />
                      <YAxis />
                      <Tooltip />
                      <Bar dataKey="count" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                ) : <p className="text-muted-foreground">No condition data</p>}
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle className="flex items-center gap-2"><TrendingUp className="w-5 h-5" /> Gender Distribution</CardTitle></CardHeader>
              <CardContent>
                {genderData.length > 0 ? (
                  <ResponsiveContainer width="100%" height={250}>
                    <PieChart>
                      <Pie data={genderData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={80} label={({ name, value }) => `${name}: ${value}`}>
                        {genderData.map((_, i) => <Cell key={i} fill={RISK_COLORS[i % RISK_COLORS.length]} />)}
                      </Pie>
                      <Tooltip />
                    </PieChart>
                  </ResponsiveContainer>
                ) : <p className="text-muted-foreground">No gender data</p>}
              </CardContent>
            </Card>
          </div>

          {/* Cohort builder / care gap outreach */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Target className="w-5 h-5 text-primary" />
                Care gap cohorts &amp; outreach
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                Rule-based cohorts identify patients who are due for follow-up. One click adds them to your recall list.
              </p>
            </CardHeader>
            <CardContent>
              {cohorts.every(c => c.patients.length === 0) ? (
                <p className="text-sm text-muted-foreground text-center py-8">No open care gaps detected. Nice work.</p>
              ) : (
                <Tabs defaultValue={cohorts[0]?.key}>
                  <TabsList className="flex flex-wrap h-auto">
                    {cohorts.map(c => (
                      <TabsTrigger key={c.key} value={c.key} className="gap-2">
                        <span className="truncate max-w-[200px]">{c.title}</span>
                        <Badge variant={c.patients.length > 0 ? "destructive" : "secondary"}>{c.patients.length}</Badge>
                      </TabsTrigger>
                    ))}
                  </TabsList>
                  {cohorts.map(c => (
                    <TabsContent key={c.key} value={c.key} className="mt-4 space-y-2">
                      <p className="text-sm text-muted-foreground">{c.description}</p>
                      {c.patients.length === 0 ? (
                        <p className="text-sm text-muted-foreground py-4 text-center">All caught up in this cohort.</p>
                      ) : (
                        <div className="border rounded-lg divide-y">
                          {c.patients.map(p => (
                            <div key={p.id} className="flex items-center justify-between p-3 hover:bg-muted/30">
                              <div className="min-w-0">
                                <p className="font-medium truncate">{p.first_name} {p.last_name}</p>
                                <p className="text-xs text-muted-foreground">
                                  {p.date_of_birth ? `${Math.floor((Date.now() - new Date(p.date_of_birth).getTime()) / 31557600000)}y` : "Age unknown"}
                                  {p.gender ? ` · ${p.gender}` : ""}
                                </p>
                              </div>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => sendOutreach(p, c)}
                                disabled={outreachingId === p.id}
                              >
                                {outreachingId === p.id ? (
                                  <Loader2 className="w-4 h-4 mr-1 animate-spin" />
                                ) : (
                                  <PhoneOutgoing className="w-4 h-4 mr-1" />
                                )}
                                Add to recall
                              </Button>
                            </div>
                          ))}
                        </div>
                      )}
                    </TabsContent>
                  ))}
                </Tabs>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
