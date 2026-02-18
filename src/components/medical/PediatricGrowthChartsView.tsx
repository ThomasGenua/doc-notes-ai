import { useState, useEffect, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, Area } from "recharts";
import { TrendingUp, Printer, Baby } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

// CDC Weight-for-age percentile data (boys, 0-36 months, kg) - simplified
const CDC_WEIGHT_BOYS = [
  { age: 0, p3: 2.5, p10: 2.9, p25: 3.2, p50: 3.5, p75: 3.9, p90: 4.3, p97: 4.6 },
  { age: 3, p3: 4.8, p10: 5.3, p25: 5.8, p50: 6.4, p75: 7.0, p90: 7.5, p97: 8.0 },
  { age: 6, p3: 6.2, p10: 6.8, p25: 7.4, p50: 8.0, p75: 8.7, p90: 9.3, p97: 9.9 },
  { age: 9, p3: 7.2, p10: 7.9, p25: 8.6, p50: 9.2, p75: 10.0, p90: 10.7, p97: 11.3 },
  { age: 12, p3: 7.8, p10: 8.6, p25: 9.4, p50: 10.2, p75: 11.0, p90: 11.8, p97: 12.5 },
  { age: 18, p3: 8.9, p10: 9.8, p25: 10.6, p50: 11.5, p75: 12.5, p90: 13.4, p97: 14.2 },
  { age: 24, p3: 9.8, p10: 10.8, p25: 11.8, p50: 12.7, p75: 13.8, p90: 14.8, p97: 15.7 },
  { age: 36, p3: 11.3, p10: 12.4, p25: 13.5, p50: 14.6, p75: 15.9, p90: 17.1, p97: 18.2 },
  { age: 48, p3: 12.6, p10: 13.9, p25: 15.2, p50: 16.5, p75: 18.0, p90: 19.5, p97: 20.8 },
  { age: 60, p3: 14.0, p10: 15.4, p25: 16.9, p50: 18.4, p75: 20.2, p90: 21.9, p97: 23.5 },
  { age: 72, p3: 15.4, p10: 17.0, p25: 18.7, p50: 20.5, p75: 22.6, p90: 24.7, p97: 26.6 },
  { age: 96, p3: 18.3, p10: 20.3, p25: 22.5, p50: 25.0, p75: 28.0, p90: 31.0, p97: 33.7 },
  { age: 120, p3: 21.6, p10: 24.1, p25: 27.0, p50: 30.5, p75: 34.7, p90: 39.0, p97: 43.0 },
  { age: 144, p3: 25.8, p10: 29.1, p25: 33.0, p50: 37.8, p75: 43.5, p90: 49.5, p97: 55.0 },
  { age: 168, p3: 31.0, p10: 35.5, p25: 40.5, p50: 47.0, p75: 54.5, p90: 62.0, p97: 69.0 },
  { age: 192, p3: 37.0, p10: 42.5, p25: 49.0, p50: 57.0, p75: 66.0, p90: 75.0, p97: 83.0 },
  { age: 216, p3: 43.0, p10: 50.0, p25: 57.5, p50: 66.0, p75: 75.5, p90: 85.0, p97: 93.0 },
];

const CDC_WEIGHT_GIRLS = [
  { age: 0, p3: 2.4, p10: 2.7, p25: 3.0, p50: 3.3, p75: 3.7, p90: 4.0, p97: 4.4 },
  { age: 3, p3: 4.4, p10: 4.8, p25: 5.3, p50: 5.8, p75: 6.4, p90: 6.9, p97: 7.4 },
  { age: 6, p3: 5.6, p10: 6.2, p25: 6.7, p50: 7.3, p75: 8.0, p90: 8.6, p97: 9.2 },
  { age: 9, p3: 6.5, p10: 7.1, p25: 7.8, p50: 8.5, p75: 9.3, p90: 10.0, p97: 10.7 },
  { age: 12, p3: 7.0, p10: 7.8, p25: 8.5, p50: 9.2, p75: 10.1, p90: 10.9, p97: 11.7 },
  { age: 18, p3: 8.1, p10: 8.9, p25: 9.7, p50: 10.6, p75: 11.7, p90: 12.6, p97: 13.5 },
  { age: 24, p3: 9.0, p10: 10.0, p25: 10.9, p50: 12.0, p75: 13.2, p90: 14.3, p97: 15.3 },
  { age: 36, p3: 10.6, p10: 11.7, p25: 12.8, p50: 14.1, p75: 15.5, p90: 16.9, p97: 18.1 },
  { age: 48, p3: 12.1, p10: 13.4, p25: 14.8, p50: 16.3, p75: 18.0, p90: 19.7, p97: 21.2 },
  { age: 60, p3: 13.5, p10: 15.0, p25: 16.7, p50: 18.5, p75: 20.6, p90: 22.7, p97: 24.6 },
  { age: 72, p3: 15.0, p10: 16.7, p25: 18.7, p50: 20.9, p75: 23.5, p90: 26.1, p97: 28.4 },
  { age: 96, p3: 18.1, p10: 20.3, p25: 22.9, p50: 26.0, p75: 29.8, p90: 33.8, p97: 37.2 },
  { age: 120, p3: 21.8, p10: 24.8, p25: 28.3, p50: 32.5, p75: 37.8, p90: 43.5, p97: 48.5 },
  { age: 144, p3: 26.5, p10: 30.5, p25: 35.2, p50: 41.0, p75: 48.0, p90: 55.5, p97: 62.0 },
  { age: 168, p3: 32.0, p10: 37.0, p25: 43.0, p50: 50.0, p75: 58.0, p90: 66.0, p97: 73.0 },
  { age: 192, p3: 37.0, p10: 43.0, p25: 49.5, p50: 57.0, p75: 65.0, p90: 73.0, p97: 80.0 },
  { age: 216, p3: 40.0, p10: 46.0, p25: 52.5, p50: 60.0, p75: 68.5, p90: 77.0, p97: 84.0 },
];

// CDC Height-for-age (cm)
const CDC_HEIGHT_BOYS = [
  { age: 0, p3: 46.3, p10: 47.5, p25: 48.6, p50: 49.9, p75: 51.1, p90: 52.3, p97: 53.4 },
  { age: 3, p3: 57.0, p10: 58.4, p25: 59.8, p50: 61.4, p75: 63.0, p90: 64.3, p97: 65.7 },
  { age: 6, p3: 63.4, p10: 64.9, p25: 66.4, p50: 67.9, p75: 69.4, p90: 70.9, p97: 72.4 },
  { age: 12, p3: 71.3, p10: 72.8, p25: 74.4, p50: 76.1, p75: 77.7, p90: 79.4, p97: 80.9 },
  { age: 24, p3: 81.0, p10: 83.0, p25: 85.0, p50: 87.0, p75: 89.5, p90: 91.3, p97: 93.5 },
  { age: 36, p3: 89.0, p10: 91.3, p25: 93.5, p50: 96.0, p75: 98.5, p90: 101.0, p97: 103.0 },
  { age: 48, p3: 95.0, p10: 97.5, p25: 100.0, p50: 103.0, p75: 106.0, p90: 108.5, p97: 111.0 },
  { age: 60, p3: 100.5, p10: 103.5, p25: 106.5, p50: 109.5, p75: 112.5, p90: 115.5, p97: 118.0 },
  { age: 72, p3: 106.0, p10: 109.0, p25: 112.0, p50: 115.5, p75: 119.0, p90: 122.0, p97: 125.0 },
  { age: 96, p3: 115.0, p10: 118.5, p25: 122.0, p50: 126.0, p75: 130.0, p90: 133.5, p97: 137.0 },
  { age: 120, p3: 123.0, p10: 127.0, p25: 131.0, p50: 135.5, p75: 140.0, p90: 144.0, p97: 148.0 },
  { age: 144, p3: 131.0, p10: 135.5, p25: 140.0, p50: 145.0, p75: 150.5, p90: 155.5, p97: 160.0 },
  { age: 168, p3: 140.0, p10: 145.0, p25: 150.5, p50: 156.5, p75: 162.5, p90: 168.0, p97: 173.0 },
  { age: 192, p3: 150.0, p10: 156.0, p25: 161.5, p50: 167.5, p75: 173.5, p90: 178.5, p97: 183.0 },
  { age: 216, p3: 157.0, p10: 162.0, p25: 167.0, p50: 173.0, p75: 178.5, p90: 183.0, p97: 187.0 },
];

const CDC_HEIGHT_GIRLS = [
  { age: 0, p3: 45.6, p10: 46.8, p25: 47.9, p50: 49.1, p75: 50.3, p90: 51.5, p97: 52.7 },
  { age: 3, p3: 55.4, p10: 56.7, p25: 58.1, p50: 59.5, p75: 61.0, p90: 62.4, p97: 63.8 },
  { age: 6, p3: 61.8, p10: 63.2, p25: 64.5, p50: 65.9, p75: 67.3, p90: 68.7, p97: 70.1 },
  { age: 12, p3: 69.2, p10: 70.8, p25: 72.4, p50: 74.0, p75: 75.6, p90: 77.2, p97: 78.8 },
  { age: 24, p3: 80.0, p10: 82.0, p25: 84.0, p50: 86.0, p75: 88.0, p90: 90.0, p97: 92.0 },
  { age: 36, p3: 87.5, p10: 90.0, p25: 92.5, p50: 95.0, p75: 97.5, p90: 100.0, p97: 102.5 },
  { age: 48, p3: 94.0, p10: 96.5, p25: 99.5, p50: 102.5, p75: 105.5, p90: 108.0, p97: 110.5 },
  { age: 60, p3: 99.5, p10: 102.5, p25: 105.5, p50: 109.0, p75: 112.0, p90: 115.0, p97: 118.0 },
  { age: 72, p3: 105.0, p10: 108.0, p25: 111.5, p50: 115.0, p75: 118.5, p90: 122.0, p97: 125.0 },
  { age: 96, p3: 114.5, p10: 118.0, p25: 122.0, p50: 126.0, p75: 130.0, p90: 133.5, p97: 137.0 },
  { age: 120, p3: 123.0, p10: 127.0, p25: 131.0, p50: 135.5, p75: 140.5, p90: 145.0, p97: 149.0 },
  { age: 144, p3: 131.0, p10: 136.0, p25: 141.0, p50: 146.5, p75: 152.0, p90: 157.0, p97: 162.0 },
  { age: 168, p3: 139.5, p10: 144.5, p25: 149.5, p50: 155.5, p75: 161.0, p90: 165.5, p97: 169.5 },
  { age: 192, p3: 145.0, p10: 150.0, p25: 155.0, p50: 160.5, p75: 165.5, p90: 169.5, p97: 173.0 },
  { age: 216, p3: 147.0, p10: 152.0, p25: 157.0, p50: 162.5, p75: 167.5, p90: 171.5, p97: 175.0 },
];

type ChartType = "weight" | "height";

interface PatientOption {
  id: string;
  name: string;
  dob: string | null;
  gender: string | null;
}

export function PediatricGrowthChartsView() {
  const { user } = useAuth();
  const [patients, setPatients] = useState<PatientOption[]>([]);
  const [selectedPatientId, setSelectedPatientId] = useState<string>("");
  const [chartType, setChartType] = useState<ChartType>("weight");
  const [gender, setGender] = useState<"male" | "female">("male");
  const [vitalsData, setVitalsData] = useState<any[]>([]);

  useEffect(() => {
    if (!user) return;
    // Fetch pediatric patients (under 18)
    const fetchPatients = async () => {
      const eighteenYearsAgo = new Date();
      eighteenYearsAgo.setFullYear(eighteenYearsAgo.getFullYear() - 18);
      const { data } = await supabase
        .from("patients")
        .select("id, first_name, last_name, date_of_birth, gender")
        .eq("physician_id", user.id)
        .gte("date_of_birth", eighteenYearsAgo.toISOString().split("T")[0])
        .order("last_name");
      if (data) {
        setPatients(data.map(p => ({
          id: p.id,
          name: `${p.first_name} ${p.last_name}`,
          dob: p.date_of_birth,
          gender: p.gender,
        })));
      }
    };
    fetchPatients();
  }, [user]);

  useEffect(() => {
    if (!selectedPatientId || !user) return;
    const fetchVitals = async () => {
      const { data } = await supabase
        .from("vitals")
        .select("*")
        .eq("physician_id", user.id)
        .eq("patient_id", selectedPatientId)
        .order("recorded_at", { ascending: true });
      if (data) setVitalsData(data);
    };
    fetchVitals();
    // Set gender from patient
    const patient = patients.find(p => p.id === selectedPatientId);
    if (patient?.gender) {
      setGender(patient.gender === "female" ? "female" : "male");
    }
  }, [selectedPatientId, user, patients]);

  const referenceData = useMemo(() => {
    if (chartType === "weight") return gender === "male" ? CDC_WEIGHT_BOYS : CDC_WEIGHT_GIRLS;
    return gender === "male" ? CDC_HEIGHT_BOYS : CDC_HEIGHT_GIRLS;
  }, [chartType, gender]);

  const selectedPatient = patients.find(p => p.id === selectedPatientId);

  const chartData = useMemo(() => {
    const refPoints = referenceData.map(d => ({ ...d }));
    
    if (!selectedPatient?.dob || vitalsData.length === 0) return refPoints;

    const dobDate = new Date(selectedPatient.dob);
    const patientPoints: Record<number, number> = {};
    
    vitalsData.forEach(v => {
      const recordDate = new Date(v.recorded_at);
      const ageMonths = Math.round((recordDate.getTime() - dobDate.getTime()) / (1000 * 60 * 60 * 24 * 30.44));
      const value = chartType === "weight" ? v.weight : v.height;
      if (value != null && ageMonths >= 0 && ageMonths <= 216) {
        patientPoints[ageMonths] = Number(value);
      }
    });

    // Merge patient data into reference
    const merged = refPoints.map(d => ({
      ...d,
      patient: patientPoints[d.age] ?? null,
    }));

    // Add any patient points at ages not in reference
    Object.entries(patientPoints).forEach(([age, val]) => {
      const ageNum = Number(age);
      if (!refPoints.find(r => r.age === ageNum)) {
        merged.push({ age: ageNum, p3: 0, p10: 0, p25: 0, p50: 0, p75: 0, p90: 0, p97: 0, patient: val } as any);
      }
    });

    return merged.sort((a, b) => a.age - b.age);
  }, [referenceData, selectedPatient, vitalsData, chartType]);

  const hasPatientData = chartData.some((d: any) => d.patient != null);

  return (
    <ScrollArea className="flex-1">
      <div className="p-4 md:p-6 space-y-6">
        <div className="flex items-center justify-between flex-wrap gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
              <Baby className="w-5 h-5 text-primary" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-foreground">Pediatric Growth Charts</h1>
              <p className="text-sm text-muted-foreground">CDC percentile curves</p>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={() => window.print()}>
            <Printer className="w-4 h-4 mr-2" /> Print
          </Button>
        </div>

        {/* Controls */}
        <div className="flex flex-wrap gap-4">
          <Select value={selectedPatientId} onValueChange={setSelectedPatientId}>
            <SelectTrigger className="w-[250px]"><SelectValue placeholder="Select patient" /></SelectTrigger>
            <SelectContent>
              {patients.length === 0 && <SelectItem value="none" disabled>No pediatric patients</SelectItem>}
              {patients.map(p => (
                <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={chartType} onValueChange={(v) => setChartType(v as ChartType)}>
            <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="weight">Weight-for-Age</SelectItem>
              <SelectItem value="height">Height-for-Age</SelectItem>
            </SelectContent>
          </Select>

          <Select value={gender} onValueChange={(v) => setGender(v as "male" | "female")}>
            <SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="male">Boys</SelectItem>
              <SelectItem value="female">Girls</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* Chart */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TrendingUp className="w-5 h-5" />
              {chartType === "weight" ? "Weight" : "Height"}-for-Age ({gender === "male" ? "Boys" : "Girls"})
              {selectedPatient && <Badge variant="outline">{selectedPatient.name}</Badge>}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="h-[500px]">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData} margin={{ top: 5, right: 30, left: 20, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                  <XAxis dataKey="age" label={{ value: "Age (months)", position: "insideBottom", offset: -5 }} />
                  <YAxis label={{ value: chartType === "weight" ? "Weight (kg)" : "Height (cm)", angle: -90, position: "insideLeft" }} />
                  <Tooltip />
                  <Legend />
                  <Area type="monotone" dataKey="p97" stroke="none" fill="hsl(var(--primary) / 0.05)" />
                  <Area type="monotone" dataKey="p3" stroke="none" fill="hsl(var(--background))" />
                  <Line type="monotone" dataKey="p97" stroke="hsl(var(--muted-foreground))" strokeDasharray="5 5" strokeWidth={1} dot={false} name="97th" />
                  <Line type="monotone" dataKey="p90" stroke="hsl(var(--muted-foreground))" strokeDasharray="3 3" strokeWidth={1} dot={false} name="90th" />
                  <Line type="monotone" dataKey="p75" stroke="hsl(var(--muted-foreground))" strokeWidth={1} dot={false} name="75th" />
                  <Line type="monotone" dataKey="p50" stroke="hsl(var(--primary))" strokeWidth={2} dot={false} name="50th" />
                  <Line type="monotone" dataKey="p25" stroke="hsl(var(--muted-foreground))" strokeWidth={1} dot={false} name="25th" />
                  <Line type="monotone" dataKey="p10" stroke="hsl(var(--muted-foreground))" strokeDasharray="3 3" strokeWidth={1} dot={false} name="10th" />
                  <Line type="monotone" dataKey="p3" stroke="hsl(var(--muted-foreground))" strokeDasharray="5 5" strokeWidth={1} dot={false} name="3rd" />
                  {hasPatientData && (
                    <Line type="monotone" dataKey="patient" stroke="hsl(var(--destructive))" strokeWidth={3} dot={{ r: 5 }} name="Patient" connectNulls />
                  )}
                </LineChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        {/* Measurements Table */}
        {selectedPatientId && vitalsData.length > 0 && (
          <Card>
            <CardHeader><CardTitle>Measurement History</CardTitle></CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border">
                      <th className="text-left p-2 font-medium text-muted-foreground">Date</th>
                      <th className="text-left p-2 font-medium text-muted-foreground">Age</th>
                      <th className="text-left p-2 font-medium text-muted-foreground">Weight (kg)</th>
                      <th className="text-left p-2 font-medium text-muted-foreground">Height (cm)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {vitalsData.map(v => {
                      const dobDate = selectedPatient?.dob ? new Date(selectedPatient.dob) : null;
                      const recordDate = new Date(v.recorded_at);
                      let ageStr = "";
                      if (dobDate) {
                        const months = Math.round((recordDate.getTime() - dobDate.getTime()) / (1000 * 60 * 60 * 24 * 30.44));
                        ageStr = months < 24 ? `${months}mo` : `${Math.floor(months / 12)}y ${months % 12}mo`;
                      }
                      return (
                        <tr key={v.id} className="border-b border-border/50">
                          <td className="p-2">{recordDate.toLocaleDateString()}</td>
                          <td className="p-2">{ageStr}</td>
                          <td className="p-2">{v.weight ?? "—"}</td>
                          <td className="p-2">{v.height ?? "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    </ScrollArea>
  );
}
