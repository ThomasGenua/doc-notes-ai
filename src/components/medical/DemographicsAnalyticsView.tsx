import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { BarChart3 } from "lucide-react";
import { PieChart, Pie, Cell, BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer } from "recharts";
import { TableSkeleton } from "@/components/TableSkeleton";

const COLORS = ["hsl(var(--chart-1))", "hsl(var(--chart-2))", "hsl(var(--chart-3))", "hsl(var(--chart-4))", "hsl(var(--chart-5))"];

export function DemographicsAnalyticsView() {
  const { user } = useAuth();
  const [ageData, setAgeData] = useState<{ name: string; count: number }[]>([]);
  const [genderData, setGenderData] = useState<{ name: string; value: number }[]>([]);
  const [languageData, setLanguageData] = useState<{ name: string; value: number }[]>([]);
  const [insuranceData, setInsuranceData] = useState<{ name: string; count: number }[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (user) fetchData();
  }, [user]);

  const fetchData = async () => {
    if (!user) return;
    setLoading(true);

    const { data: patients } = await supabase.from("patients").select("date_of_birth, gender, language_preference").eq("physician_id", user.id);
    const { data: insurance } = await supabase.from("patient_insurance").select("plan_type").eq("physician_id", user.id);

    // Age distribution
    const ageBuckets: Record<string, number> = { "0-17": 0, "18-30": 0, "31-45": 0, "46-60": 0, "61-75": 0, "76+": 0 };
    (patients || []).forEach(p => {
      if (!p.date_of_birth) return;
      const age = Math.floor((Date.now() - new Date(p.date_of_birth).getTime()) / 31557600000);
      if (age <= 17) ageBuckets["0-17"]++;
      else if (age <= 30) ageBuckets["18-30"]++;
      else if (age <= 45) ageBuckets["31-45"]++;
      else if (age <= 60) ageBuckets["46-60"]++;
      else if (age <= 75) ageBuckets["61-75"]++;
      else ageBuckets["76+"]++;
    });
    setAgeData(Object.entries(ageBuckets).map(([name, count]) => ({ name, count })));

    // Gender
    const genderMap: Record<string, number> = {};
    (patients || []).forEach(p => { const g = p.gender || "Unknown"; genderMap[g] = (genderMap[g] || 0) + 1; });
    setGenderData(Object.entries(genderMap).map(([name, value]) => ({ name, value })));

    // Language
    const langMap: Record<string, number> = {};
    (patients || []).forEach(p => { const l = p.language_preference || "English"; langMap[l] = (langMap[l] || 0) + 1; });
    setLanguageData(Object.entries(langMap).sort((a, b) => b[1] - a[1]).map(([name, value]) => ({ name, value })));

    // Insurance
    const insMap: Record<string, number> = {};
    (insurance || []).forEach(i => { const t = i.plan_type || "Other"; insMap[t] = (insMap[t] || 0) + 1; });
    setInsuranceData(Object.entries(insMap).sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })));

    setLoading(false);
  };

  return (
    <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
      <div>
        <h1 className="text-xl md:text-2xl font-bold text-foreground flex items-center gap-2">
          <BarChart3 className="w-5 h-5 md:w-6 md:h-6 text-primary flex-shrink-0" /> Demographics Analytics
        </h1>
        <p className="text-muted-foreground">Patient population demographics breakdown</p>
      </div>

      {loading ? <TableSkeleton rows={4} /> : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card>
            <CardHeader><CardTitle>Age Distribution</CardTitle></CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={250}>
                <BarChart data={ageData}>
                  <XAxis dataKey="name" />
                  <YAxis />
                  <Tooltip />
                  <Bar dataKey="count" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Gender Breakdown</CardTitle></CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={250}>
                <PieChart>
                  <Pie data={genderData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={80} label={({ name, value }) => `${name}: ${value}`}>
                    {genderData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Language Preferences</CardTitle></CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={250}>
                <BarChart data={languageData} layout="vertical">
                  <XAxis type="number" />
                  <YAxis dataKey="name" type="category" width={100} />
                  <Tooltip />
                  <Bar dataKey="value" fill="hsl(var(--chart-2))" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Insurance Type Distribution</CardTitle></CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={250}>
                <PieChart>
                  <Pie data={insuranceData} dataKey="count" nameKey="name" cx="50%" cy="50%" outerRadius={80} label={({ name, count }) => `${name}: ${count}`}>
                    {insuranceData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
