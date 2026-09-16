import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";
import { AlertTriangle, Plus, Search, Clock } from "lucide-react";
import { format } from "date-fns";
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from "recharts";
import { TableSkeleton } from "@/components/TableSkeleton";

const CATEGORIES = ["medication_error", "fall", "equipment_failure", "near_miss", "infection", "procedure_complication", "communication_failure", "other"];
const SEVERITIES = ["low", "moderate", "high", "critical"];
const STATUSES = ["reported", "under_review", "action_taken", "resolved"];

const SEV_COLORS: Record<string, string> = {
  low: "bg-success text-success dark:bg-success/10 dark:text-success",
  moderate: "bg-warning text-warning dark:bg-warning/10 dark:text-warning",
  high: "bg-warning text-warning dark:bg-warning/10 dark:text-warning",
  critical: "bg-destructive text-destructive dark:bg-destructive/10 dark:text-destructive",
};

const PIE_COLORS = ["hsl(var(--primary))", "hsl(var(--chart-2))", "hsl(var(--chart-3))", "hsl(var(--chart-4))", "hsl(var(--chart-5))", "#8884d8", "#82ca9d", "#ffc658"];

export function IncidentReportingView() {
  const { user } = useAuth();
  const [incidents, setIncidents] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState({
    patient_name: "", incident_date: format(new Date(), "yyyy-MM-dd'T'HH:mm"),
    category: "other", severity: "low", location: "", description: "",
    contributing_factors: "", immediate_actions: "", reported_by: "",
  });

  const fetchIncidents = async () => {
    if (!user) return;
    const { data } = await supabase.from("incident_reports").select("*")
      .eq("physician_id", user.id).order("incident_date", { ascending: false });
    setIncidents(data || []);
    setLoading(false);
  };

  useEffect(() => { fetchIncidents(); }, [user]);

  const handleCreate = async () => {
    if (!user || !form.description) { toast.error("Description is required"); return; }
    await supabase.from("incident_reports").insert({
      physician_id: user.id, ...form,
      patient_name: form.patient_name || null, location: form.location || null,
      contributing_factors: form.contributing_factors || null,
      immediate_actions: form.immediate_actions || null,
      reported_by: form.reported_by || null,
    });
    toast.success("Incident reported");
    setDialogOpen(false);
    setForm({ patient_name: "", incident_date: format(new Date(), "yyyy-MM-dd'T'HH:mm"), category: "other", severity: "low", location: "", description: "", contributing_factors: "", immediate_actions: "", reported_by: "" });
    fetchIncidents();
  };

  const updateStatus = async (id: string, status: string) => {
    const { error } = await supabase.from("incident_reports").update({ status }).eq("id", id);
    if (error) toast.error("Could not update incident status");
    fetchIncidents();
  };

  const catCounts = CATEGORIES.map(c => ({
    name: c.replace(/_/g, " "), value: incidents.filter(i => i.category === c).length,
  })).filter(c => c.value > 0);

  const sevCounts = SEVERITIES.reduce((a, s) => { a[s] = incidents.filter(i => i.severity === s).length; return a; }, {} as Record<string, number>);

  const filtered = incidents.filter(i => !search || i.description?.toLowerCase().includes(search.toLowerCase()) || i.patient_name?.toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2"><AlertTriangle className="w-6 h-6 text-primary" />Incident Reporting</h1>
          <p className="text-muted-foreground">Safety event logging and root cause tracking</p>
        </div>
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogTrigger asChild><Button><Plus className="w-4 h-4 mr-2" />Report Incident</Button></DialogTrigger>
          <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
            <DialogHeader><DialogTitle>Report Safety Incident</DialogTitle></DialogHeader>
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div><Label>Patient Name</Label><Input value={form.patient_name} onChange={e => setForm({...form, patient_name: e.target.value})} /></div>
                <div><Label>Reported By</Label><Input value={form.reported_by} onChange={e => setForm({...form, reported_by: e.target.value})} /></div>
              </div>
              <div><Label>Date/Time</Label><Input type="datetime-local" value={form.incident_date} onChange={e => setForm({...form, incident_date: e.target.value})} /></div>
              <div className="grid grid-cols-2 gap-4">
                <div><Label>Category</Label>
                  <Select value={form.category} onValueChange={v => setForm({...form, category: v})}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{CATEGORIES.map(c => <SelectItem key={c} value={c} className="capitalize">{c.replace(/_/g, " ")}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div><Label>Severity</Label>
                  <Select value={form.severity} onValueChange={v => setForm({...form, severity: v})}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{SEVERITIES.map(s => <SelectItem key={s} value={s} className="capitalize">{s}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              </div>
              <div><Label>Location</Label><Input value={form.location} onChange={e => setForm({...form, location: e.target.value})} placeholder="e.g. Exam Room 3" /></div>
              <div><Label>Description *</Label><Textarea value={form.description} onChange={e => setForm({...form, description: e.target.value})} rows={3} /></div>
              <div><Label>Contributing Factors</Label><Textarea value={form.contributing_factors} onChange={e => setForm({...form, contributing_factors: e.target.value})} rows={2} /></div>
              <div><Label>Immediate Actions Taken</Label><Textarea value={form.immediate_actions} onChange={e => setForm({...form, immediate_actions: e.target.value})} rows={2} /></div>
              <Button className="w-full" onClick={handleCreate}>Submit Report</Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {/* Summary */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <Card><CardContent className="p-4 text-center"><p className="text-2xl font-bold text-foreground">{incidents.length}</p><p className="text-xs text-muted-foreground">Total</p></CardContent></Card>
        {SEVERITIES.map(s => (
          <Card key={s}><CardContent className="p-4 text-center"><p className="text-2xl font-bold text-foreground">{sevCounts[s] || 0}</p><p className="text-xs text-muted-foreground capitalize">{s}</p></CardContent></Card>
        ))}
      </div>

      {catCounts.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-sm">Incidents by Category</CardTitle></CardHeader>
          <CardContent>
            <ResponsiveContainer width="100%" height={200}>
              <PieChart>
                <Pie data={catCounts} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={70} label={({ name, value }) => `${name} (${value})`}>
                  {catCounts.map((_, i) => <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />)}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      )}

      <div className="relative"><Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" /><Input className="pl-10" placeholder="Search incidents..." value={search} onChange={e => setSearch(e.target.value)} /></div>

      <div className="space-y-3">
        {loading ? <TableSkeleton rows={4} /> :
         filtered.length === 0 ? <p className="text-center text-muted-foreground py-8">No incidents</p> :
         filtered.map(inc => (
          <Card key={inc.id}>
            <CardContent className="p-4">
              <div className="flex items-start justify-between gap-4">
                <div className="flex-1 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge className={SEV_COLORS[inc.severity]}>{inc.severity}</Badge>
                    <Badge variant="outline" className="capitalize text-xs">{inc.category.replace(/_/g, " ")}</Badge>
                    <Badge variant="secondary" className="text-xs">{inc.status.replace(/_/g, " ")}</Badge>
                  </div>
                  <p className="text-sm text-foreground">{inc.description}</p>
                  <div className="flex items-center gap-3 text-xs text-muted-foreground">
                    {inc.patient_name && <span>Patient: {inc.patient_name}</span>}
                    {inc.location && <span>Location: {inc.location}</span>}
                    <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{format(new Date(inc.incident_date), "MMM d, yyyy h:mm a")}</span>
                  </div>
                </div>
                <Select onValueChange={v => updateStatus(inc.id, v)}>
                  <SelectTrigger className="w-32"><SelectValue placeholder="Update" /></SelectTrigger>
                  <SelectContent>{STATUSES.filter(s => s !== inc.status).map(s => <SelectItem key={s} value={s} className="capitalize">{s.replace(/_/g, " ")}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
