import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Users, AlertTriangle, Activity, TrendingUp } from "lucide-react";
import { PieChart, Pie, Cell, BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer } from "recharts";
import { TableSkeleton } from "@/components/TableSkeleton";

const RISK_COLORS = ["hsl(var(--chart-1))", "hsl(var(--chart-2))", "hsl(var(--chart-3))", "hsl(var(--chart-4))"];

export function PopulationHealthView() {
  const { user } = useAuth();
  const [stats, setStats] = useState({ total: 0, withProblems: 0, avgAge: 0 });
  const [riskDist, setRiskDist] = useState<{ name: string; value: number }[]>([]);
  const [conditionData, setConditionData] = useState<{ name: string; count: number }[]>([]);
  const [genderData, setGenderData] = useState<{ name: string; value: number }[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (user) fetchData();
  }, [user]);

  const fetchData = async () => {
    if (!user) return;
    setLoading(true);

    const { data: patients } = await supabase.from("patients").select("id, date_of_birth, gender").eq("physician_id", user.id);
    const { data: problems } = await supabase.from("patient_problems").select("patient_id, problem_name, status").eq("physician_id", user.id).eq("status", "active");
    const { data: careGaps } = await supabase.from("care_gaps").select("status, priority").eq("physician_id", user.id);

    const total = patients?.length || 0;
    const ages = (patients || []).filter(p => p.date_of_birth).map(p => {
      const dob = new Date(p.date_of_birth!);
      return Math.floor((Date.now() - dob.getTime()) / 31557600000);
    });
    const avgAge = ages.length > 0 ? Math.round(ages.reduce((a, b) => a + b, 0) / ages.length) : 0;

    const patientIdsWithProblems = new Set((problems || []).map(p => p.patient_id));
    setStats({ total, withProblems: patientIdsWithProblems.size, avgAge });

    // Risk distribution based on care gaps
    const openGaps = (careGaps || []).filter(g => g.status === "open");
    const high = openGaps.filter(g => g.priority === "high").length;
    const med = openGaps.filter(g => g.priority === "medium").length;
    const low = openGaps.filter(g => g.priority === "low").length;
    const none = Math.max(0, total - high - med - low);
    setRiskDist([
      { name: "Low Risk", value: none + low },
      { name: "Medium Risk", value: med },
      { name: "High Risk", value: high },
    ].filter(d => d.value > 0));

    // Condition prevalence
    const condMap: Record<string, number> = {};
    (problems || []).forEach(p => { condMap[p.problem_name] = (condMap[p.problem_name] || 0) + 1; });
    const sorted = Object.entries(condMap).sort((a, b) => b[1] - a[1]).slice(0, 8);
    setConditionData(sorted.map(([name, count]) => ({ name: name.substring(0, 20), count })));

    // Gender
    const genderMap: Record<string, number> = {};
    (patients || []).forEach(p => { const g = p.gender || "Unknown"; genderMap[g] = (genderMap[g] || 0) + 1; });
    setGenderData(Object.entries(genderMap).map(([name, value]) => ({ name, value })));

    setLoading(false);
  };

  return (
    <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
      <div>
        <h1 className="text-xl md:text-2xl font-bold text-foreground flex items-center gap-2">
          <Users className="w-5 h-5 md:w-6 md:h-6 text-primary flex-shrink-0" /> <span className="truncate">Population Health Dashboard</span>
        </h1>
        <p className="text-muted-foreground">Panel-level risk distribution and care gap analytics</p>
      </div>

      {loading ? <TableSkeleton rows={4} /> : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 md:gap-4">
            <Card><CardContent className="pt-4 md:pt-6 text-center"><p className="text-2xl md:text-3xl font-bold text-primary">{stats.total}</p><p className="text-xs md:text-sm text-muted-foreground">Total Patients</p></CardContent></Card>
            <Card><CardContent className="pt-4 md:pt-6 text-center"><p className="text-2xl md:text-3xl font-bold text-primary">{stats.withProblems}</p><p className="text-xs md:text-sm text-muted-foreground">Active Problems</p></CardContent></Card>
            <Card><CardContent className="pt-4 md:pt-6 text-center"><p className="text-2xl md:text-3xl font-bold text-primary">{stats.avgAge}</p><p className="text-xs md:text-sm text-muted-foreground">Average Age</p></CardContent></Card>
            <Card><CardContent className="pt-4 md:pt-6 text-center"><p className="text-2xl md:text-3xl font-bold text-primary">{riskDist.find(d => d.name === "High Risk")?.value || 0}</p><p className="text-xs md:text-sm text-muted-foreground">High Risk</p></CardContent></Card>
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
        </>
      )}
    </div>
  );
}
