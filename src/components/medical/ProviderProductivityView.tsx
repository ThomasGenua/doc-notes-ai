import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Input } from "@/components/ui/input";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, PieChart, Pie, Cell } from "recharts";
import { BarChart3, TrendingUp, Users, Clock, DollarSign, Download, Plus } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { format, subDays, startOfDay, endOfDay } from "date-fns";

// Common CPT RVU values
const CPT_RVU_TABLE: Record<string, { work: number; practice: number; malpractice: number; description: string }> = {
  "99213": { work: 1.30, practice: 1.23, malpractice: 0.07, description: "Office visit, established, low" },
  "99214": { work: 1.92, practice: 1.56, malpractice: 0.10, description: "Office visit, established, moderate" },
  "99215": { work: 2.80, practice: 2.00, malpractice: 0.14, description: "Office visit, established, high" },
  "99203": { work: 1.60, practice: 1.40, malpractice: 0.08, description: "Office visit, new, low" },
  "99204": { work: 2.60, practice: 2.00, malpractice: 0.12, description: "Office visit, new, moderate" },
  "99205": { work: 3.50, practice: 2.50, malpractice: 0.17, description: "Office visit, new, high" },
  "99395": { work: 1.50, practice: 1.30, malpractice: 0.08, description: "Preventive visit, 18-39" },
  "99396": { work: 1.60, practice: 1.40, malpractice: 0.08, description: "Preventive visit, 40-64" },
};

const CHART_COLORS = [
  "hsl(var(--primary))",
  "hsl(var(--destructive))",
  "hsl(210, 70%, 50%)",
  "hsl(150, 60%, 40%)",
  "hsl(40, 80%, 50%)",
  "hsl(280, 60%, 50%)",
];

export function ProviderProductivityView() {
  const { user } = useAuth();
  const [data, setData] = useState<any[]>([]);
  const [dateRange, setDateRange] = useState(30);
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [newEntry, setNewEntry] = useState({ cpt_code: "", patient_name: "", visit_date: format(new Date(), "yyyy-MM-dd"), visit_duration_minutes: "30", charge_amount: "0" });

  const fetchData = async () => {
    if (!user) return;
    const startDate = subDays(new Date(), dateRange).toISOString();
    const { data: rows } = await supabase
      .from("provider_productivity")
      .select("*")
      .eq("physician_id", user.id)
      .gte("visit_date", startDate.split("T")[0])
      .order("visit_date", { ascending: false });
    if (rows) setData(rows);
  };

  useEffect(() => { fetchData(); }, [user, dateRange]);

  const totalRVU = data.reduce((s: number, d: any) => s + Number(d.rvu_total || 0), 0);
  const totalPatients = data.length;
  const avgDuration = data.length > 0 ? Math.round(data.reduce((s, d) => s + Number(d.visit_duration_minutes || 0), 0) / data.length) : 0;
  const totalRevenue = data.reduce((s, d) => s + Number(d.charge_amount || 0), 0);

  // Daily RVU trend
  const dailyData = data.reduce((acc: Record<string, number>, d) => {
    const date = d.visit_date;
    acc[date] = (acc[date] || 0) + Number(d.rvu_total || 0);
    return acc;
  }, {});
  const trendData = Object.entries(dailyData).map(([date, rvu]) => ({ date, rvu: Number(Number(rvu).toFixed(2)) })).sort((a, b) => a.date.localeCompare(b.date));

  // CPT distribution
  const cptDist = data.reduce((acc: Record<string, number>, d) => {
    if (d.cpt_code) acc[d.cpt_code] = (acc[d.cpt_code] || 0) + 1;
    return acc;
  }, {});
  const pieData = Object.entries(cptDist).map(([code, count]) => ({ name: code, value: count }));

  const handleAddEntry = async () => {
    if (!user || !newEntry.cpt_code) return;
    const cptInfo = CPT_RVU_TABLE[newEntry.cpt_code];
    const rvuWork = cptInfo?.work || 0;
    const rvuPractice = cptInfo?.practice || 0;
    const rvuMalpractice = cptInfo?.malpractice || 0;
    
    const { error } = await supabase.from("provider_productivity").insert({
      physician_id: user.id,
      cpt_code: newEntry.cpt_code,
      patient_name: newEntry.patient_name || "Unknown",
      visit_date: newEntry.visit_date,
      visit_duration_minutes: parseInt(newEntry.visit_duration_minutes) || 30,
      charge_amount: parseFloat(newEntry.charge_amount) || 0,
      rvu_work: rvuWork,
      rvu_practice: rvuPractice,
      rvu_malpractice: rvuMalpractice,
      rvu_total: rvuWork + rvuPractice + rvuMalpractice,
    });

    if (error) {
      toast.error("Failed to add entry");
    } else {
      toast.success("Productivity entry added");
      setAddDialogOpen(false);
      setNewEntry({ cpt_code: "", patient_name: "", visit_date: format(new Date(), "yyyy-MM-dd"), visit_duration_minutes: "30", charge_amount: "0" });
      fetchData();
    }
  };

  const exportCSV = () => {
    const headers = "Date,Patient,CPT,Work RVU,Total RVU,Duration (min),Charge\n";
    const rows = data.map(d => `${d.visit_date},${d.patient_name},${d.cpt_code},${d.rvu_work},${d.rvu_total},${d.visit_duration_minutes},${d.charge_amount}`).join("\n");
    const blob = new Blob([headers + rows], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `productivity_${format(new Date(), "yyyy-MM-dd")}.csv`;
    a.click();
  };

  return (
    <ScrollArea className="flex-1">
      <div className="p-4 md:p-6 space-y-6">
        <div className="flex items-center justify-between flex-wrap gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
              <BarChart3 className="w-5 h-5 text-primary" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-foreground">Provider Productivity</h1>
              <p className="text-sm text-muted-foreground">RVU tracking & metrics</p>
            </div>
          </div>
          <div className="flex gap-2">
            <Select value={String(dateRange)} onValueChange={(v) => setDateRange(Number(v))}>
              <SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="7">Last 7 days</SelectItem>
                <SelectItem value="30">Last 30 days</SelectItem>
                <SelectItem value="90">Last 90 days</SelectItem>
              </SelectContent>
            </Select>
            <Dialog open={addDialogOpen} onOpenChange={setAddDialogOpen}>
              <DialogTrigger asChild>
                <Button><Plus className="w-4 h-4 mr-2" />Add Entry</Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader><DialogTitle>Add Productivity Entry</DialogTitle></DialogHeader>
                <div className="space-y-4">
                  <div>
                    <Label>CPT Code</Label>
                    <Select value={newEntry.cpt_code} onValueChange={(v) => setNewEntry(prev => ({ ...prev, cpt_code: v }))}>
                      <SelectTrigger><SelectValue placeholder="Select CPT" /></SelectTrigger>
                      <SelectContent>
                        {Object.entries(CPT_RVU_TABLE).map(([code, info]) => (
                          <SelectItem key={code} value={code}>{code} — {info.description}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div><Label>Patient Name</Label><Input value={newEntry.patient_name} onChange={e => setNewEntry(prev => ({ ...prev, patient_name: e.target.value }))} /></div>
                  <div><Label>Visit Date</Label><Input type="date" value={newEntry.visit_date} onChange={e => setNewEntry(prev => ({ ...prev, visit_date: e.target.value }))} /></div>
                  <div><Label>Duration (min)</Label><Input type="number" value={newEntry.visit_duration_minutes} onChange={e => setNewEntry(prev => ({ ...prev, visit_duration_minutes: e.target.value }))} /></div>
                  <div><Label>Charge Amount ($)</Label><Input type="number" value={newEntry.charge_amount} onChange={e => setNewEntry(prev => ({ ...prev, charge_amount: e.target.value }))} /></div>
                  <Button onClick={handleAddEntry} className="w-full">Add Entry</Button>
                </div>
              </DialogContent>
            </Dialog>
            <Button variant="outline" onClick={exportCSV}><Download className="w-4 h-4 mr-2" />Export</Button>
          </div>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <Card><CardContent className="p-4 text-center">
            <TrendingUp className="w-8 h-8 mx-auto text-primary mb-2" />
            <p className="text-2xl font-bold text-foreground">{totalRVU.toFixed(1)}</p>
            <p className="text-sm text-muted-foreground">Total RVUs</p>
          </CardContent></Card>
          <Card><CardContent className="p-4 text-center">
            <Users className="w-8 h-8 mx-auto text-primary mb-2" />
            <p className="text-2xl font-bold text-foreground">{totalPatients}</p>
            <p className="text-sm text-muted-foreground">Patients Seen</p>
          </CardContent></Card>
          <Card><CardContent className="p-4 text-center">
            <Clock className="w-8 h-8 mx-auto text-primary mb-2" />
            <p className="text-2xl font-bold text-foreground">{avgDuration}m</p>
            <p className="text-sm text-muted-foreground">Avg Duration</p>
          </CardContent></Card>
          <Card><CardContent className="p-4 text-center">
            <DollarSign className="w-8 h-8 mx-auto text-primary mb-2" />
            <p className="text-2xl font-bold text-foreground">${totalRevenue.toLocaleString()}</p>
            <p className="text-sm text-muted-foreground">Revenue</p>
          </CardContent></Card>
        </div>

        {/* Charts */}
        <div className="grid md:grid-cols-2 gap-6">
          <Card>
            <CardHeader><CardTitle>Daily RVU Trend</CardTitle></CardHeader>
            <CardContent>
              <div className="h-[300px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={trendData}>
                    <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                    <XAxis dataKey="date" tick={{ fontSize: 12 }} />
                    <YAxis />
                    <Tooltip />
                    <Bar dataKey="rvu" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>CPT Code Distribution</CardTitle></CardHeader>
            <CardContent>
              <div className="h-[300px]">
                {pieData.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={pieData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={100} label>
                        {pieData.map((_, i) => (
                          <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip />
                      <Legend />
                    </PieChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="flex items-center justify-center h-full text-muted-foreground">No data yet</div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Recent Entries */}
        <Card>
          <CardHeader><CardTitle>Recent Entries</CardTitle></CardHeader>
          <CardContent>
            {data.length === 0 ? (
              <p className="text-center text-muted-foreground py-8">No productivity data. Add entries to track your RVUs.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border">
                      <th className="text-left p-2 font-medium text-muted-foreground">Date</th>
                      <th className="text-left p-2 font-medium text-muted-foreground">Patient</th>
                      <th className="text-left p-2 font-medium text-muted-foreground">CPT</th>
                      <th className="text-left p-2 font-medium text-muted-foreground">Work RVU</th>
                      <th className="text-left p-2 font-medium text-muted-foreground">Total RVU</th>
                      <th className="text-left p-2 font-medium text-muted-foreground">Duration</th>
                      <th className="text-left p-2 font-medium text-muted-foreground">Charge</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.slice(0, 20).map(d => (
                      <tr key={d.id} className="border-b border-border/50">
                        <td className="p-2">{d.visit_date}</td>
                        <td className="p-2">{d.patient_name}</td>
                        <td className="p-2"><Badge variant="outline">{d.cpt_code}</Badge></td>
                        <td className="p-2">{Number(d.rvu_work).toFixed(2)}</td>
                        <td className="p-2 font-medium">{Number(d.rvu_total).toFixed(2)}</td>
                        <td className="p-2">{d.visit_duration_minutes}m</td>
                        <td className="p-2">${Number(d.charge_amount).toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </ScrollArea>
  );
}
