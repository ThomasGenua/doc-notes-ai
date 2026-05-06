import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";
import { Plus, Activity, TrendingUp } from "lucide-react";
import { format } from "date-fns";
import { TableSkeleton } from "@/components/TableSkeleton";

const CONDITION_METRICS: Record<string, { key: string; label: string; unit: string; min?: number; max?: number }[]> = {
  diabetes: [
    { key: "hba1c", label: "HbA1c", unit: "%", min: 4, max: 7 },
    { key: "fasting_glucose", label: "Fasting Glucose", unit: "mg/dL", min: 70, max: 130 },
    { key: "ldl", label: "LDL", unit: "mg/dL", min: 0, max: 100 },
    { key: "blood_pressure", label: "Blood Pressure", unit: "mmHg" },
    { key: "foot_exam", label: "Foot Exam Done", unit: "yes/no" },
  ],
  hypertension: [
    { key: "systolic", label: "Systolic BP", unit: "mmHg", min: 90, max: 140 },
    { key: "diastolic", label: "Diastolic BP", unit: "mmHg", min: 60, max: 90 },
    { key: "heart_rate", label: "Heart Rate", unit: "bpm", min: 60, max: 100 },
    { key: "medication_adherence", label: "Med Adherence", unit: "" },
  ],
  asthma: [
    { key: "peak_flow", label: "Peak Flow", unit: "L/min", min: 400, max: 600 },
    { key: "fev1", label: "FEV1", unit: "%", min: 80, max: 100 },
    { key: "symptom_days", label: "Symptom Days/Week", unit: "days", min: 0, max: 2 },
    { key: "rescue_inhaler_uses", label: "Rescue Inhaler/Week", unit: "uses", min: 0, max: 2 },
    { key: "control_level", label: "Control Level", unit: "" },
  ],
};

export function DiseaseFlowsheetsView() {
  const { user } = useAuth();
  const [conditionType, setConditionType] = useState("diabetes");
  const [entries, setEntries] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [patientName, setPatientName] = useState("");
  const [recordedDate, setRecordedDate] = useState(format(new Date(), "yyyy-MM-dd"));
  const [metrics, setMetrics] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState("");
  const [patients, setPatients] = useState<{ id: string; name: string }[]>([]);
  const [selectedPatientId, setSelectedPatientId] = useState<string>("");
  const [filterPatient, setFilterPatient] = useState<string>("all");

  useEffect(() => {
    if (user) {
      fetchEntries();
      fetchPatients();
    }
  }, [user, conditionType]);

  const fetchPatients = async () => {
    if (!user) return;
    const { data } = await supabase.from("patients").select("id, first_name, last_name").eq("physician_id", user.id).order("last_name");
    if (data) setPatients(data.map(p => ({ id: p.id, name: `${p.first_name} ${p.last_name}` })));
  };

  const fetchEntries = async () => {
    if (!user) return;
    setLoading(true);
    const { data } = await supabase
      .from("disease_flowsheets")
      .select("*")
      .eq("physician_id", user.id)
      .eq("condition_type", conditionType)
      .order("recorded_date", { ascending: false });
    if (data) setEntries(data);
    setLoading(false);
  };

  const handleAdd = async () => {
    if (!user || !patientName) return;
    const metricsObj: Record<string, any> = {};
    Object.entries(metrics).forEach(([k, v]) => {
      if (v === "true" || v === "false") metricsObj[k] = v === "true";
      else if (!isNaN(Number(v)) && v !== "") metricsObj[k] = Number(v);
      else metricsObj[k] = v;
    });

    const { error } = await supabase.from("disease_flowsheets").insert({
      physician_id: user.id,
      patient_id: selectedPatientId || null,
      patient_name: patientName,
      condition_type: conditionType,
      recorded_date: recordedDate,
      metrics: metricsObj,
      notes: notes || null,
    });

    if (error) { toast.error("Failed to add entry"); return; }
    toast.success("Flowsheet entry added");
    setShowAddDialog(false);
    setMetrics({});
    setNotes("");
    fetchEntries();
  };

  const isOutOfRange = (key: string, value: any) => {
    const metricDef = CONDITION_METRICS[conditionType]?.find(m => m.key === key);
    if (!metricDef || metricDef.min === undefined || metricDef.max === undefined) return false;
    const num = Number(value);
    if (isNaN(num)) return false;
    return num < metricDef.min || num > metricDef.max;
  };

  const currentMetrics = CONDITION_METRICS[conditionType] || [];
  const filteredEntries = filterPatient === "all" ? entries : entries.filter(e => e.patient_name === filterPatient);
  const uniquePatientNames = [...new Set(entries.map(e => e.patient_name))];

  return (
    <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl md:text-2xl font-bold text-foreground flex items-center gap-2">
            <Activity className="w-5 h-5 md:w-6 md:h-6 text-primary flex-shrink-0" /> Disease Flowsheets
          </h1>
          <p className="text-sm text-muted-foreground">Track condition-specific metrics over time</p>
        </div>
        <Dialog open={showAddDialog} onOpenChange={setShowAddDialog}>
          <DialogTrigger asChild>
            <Button className="w-full sm:w-auto"><Plus className="w-4 h-4 mr-2" /> Add Entry</Button>
          </DialogTrigger>
          <DialogContent className="max-w-lg">
            <DialogHeader><DialogTitle>New Flowsheet Entry</DialogTitle></DialogHeader>
            <div className="space-y-4">
              <div>
                <Label>Patient</Label>
                <Select value={selectedPatientId} onValueChange={(v) => {
                  setSelectedPatientId(v);
                  const p = patients.find(p => p.id === v);
                  if (p) setPatientName(p.name);
                }}>
                  <SelectTrigger><SelectValue placeholder="Select patient" /></SelectTrigger>
                  <SelectContent>{patients.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div>
                <Label>Date</Label>
                <Input type="date" value={recordedDate} onChange={e => setRecordedDate(e.target.value)} />
              </div>
              {currentMetrics.map(m => (
                <div key={m.key}>
                  <Label>{m.label} {m.unit && `(${m.unit})`}</Label>
                  <Input value={metrics[m.key] || ""} onChange={e => setMetrics(prev => ({ ...prev, [m.key]: e.target.value }))} placeholder={m.unit} />
                </div>
              ))}
              <div>
                <Label>Notes</Label>
                <Textarea value={notes} onChange={e => setNotes(e.target.value)} />
              </div>
              <Button onClick={handleAdd} className="w-full">Save Entry</Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      <div className="flex gap-3 flex-wrap">
        <Select value={conditionType} onValueChange={setConditionType}>
          <SelectTrigger className="w-full sm:w-48"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="diabetes">Diabetes</SelectItem>
            <SelectItem value="hypertension">Hypertension</SelectItem>
            <SelectItem value="asthma">Asthma</SelectItem>
          </SelectContent>
        </Select>
        <Select value={filterPatient} onValueChange={setFilterPatient}>
          <SelectTrigger className="w-full sm:w-48"><SelectValue placeholder="Filter by patient" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Patients</SelectItem>
            {uniquePatientNames.map(n => <SelectItem key={n} value={n}>{n}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><TrendingUp className="w-5 h-5" /> {conditionType.charAt(0).toUpperCase() + conditionType.slice(1)} Flowsheet</CardTitle></CardHeader>
        <CardContent>
          {loading ? (
            <TableSkeleton rows={4} />
          ) : filteredEntries.length === 0 ? (
            <p className="text-muted-foreground">No entries yet. Add your first flowsheet entry.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Patient</TableHead>
                    <TableHead>Date</TableHead>
                    {currentMetrics.map(m => <TableHead key={m.key}>{m.label}</TableHead>)}
                    <TableHead>Notes</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredEntries.map(entry => (
                    <TableRow key={entry.id}>
                      <TableCell className="font-medium">{entry.patient_name}</TableCell>
                      <TableCell>{format(new Date(entry.recorded_date), "MM/dd/yyyy")}</TableCell>
                      {currentMetrics.map(m => {
                        const val = entry.metrics?.[m.key];
                        const outOfRange = isOutOfRange(m.key, val);
                        return (
                          <TableCell key={m.key}>
                            {val !== undefined && val !== null ? (
                              <Badge variant={outOfRange ? "destructive" : "secondary"}>
                                {typeof val === "boolean" ? (val ? "Yes" : "No") : String(val)}
                              </Badge>
                            ) : "—"}
                          </TableCell>
                        );
                      })}
                      <TableCell className="max-w-32 truncate">{entry.notes || "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
