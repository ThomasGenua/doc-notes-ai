import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { Activity, Plus, Loader2, AlertTriangle, CheckCircle, Clock, TrendingUp, User, Heart } from "lucide-react";
import { format, differenceInDays } from "date-fns";
import { TimeLogger } from "./TimeLogger";

interface EnrollmentRow {
  id: string;
  patient_id: string;
  patient_name?: string;
  device_type: string;
  device_name: string | null;
  status: string;
  enrollment_date: string;
  target_readings_per_day: number;
  billing_code: string | null;
  total_care_minutes: number;
  latest_reading?: ReadingRow;
  open_alert_count?: number;
}


interface ReadingRow {
  id: string;
  patient_id: string;
  patient_name?: string;
  recorded_at: string;
  systolic: number | null;
  diastolic: number | null;
  heart_rate: number | null;
  blood_glucose: number | null;
  oxygen_saturation: number | null;
  weight: number | null;
  temperature: number | null;
}

interface AlertRow {
  id: string;
  patient_id: string;
  patient_name?: string;
  alert_type: string;
  severity: string;
  status: string;
  message: string;
  triggered_at: string;
}

const DEVICE_LABELS: Record<string, string> = {
  bp_cuff: "Blood Pressure Cuff",
  glucose_meter: "Glucose Meter",
  pulse_oximeter: "Pulse Oximeter",
  scale: "Digital Scale",
  thermometer: "Thermometer",
};

export function RpmDashboardView() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [enrollments, setEnrollments] = useState<EnrollmentRow[]>([]);
  const [readings, setReadings] = useState<ReadingRow[]>([]);
  const [alerts, setAlerts] = useState<AlertRow[]>([]);
  const [patients, setPatients] = useState<{ id: string; first_name: string; last_name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selectedPatientId, setSelectedPatientId] = useState("");
  const [deviceType, setDeviceType] = useState("bp_cuff");
  const [filter, setFilter] = useState<"all" | "alerts" | "non_adherent">("all");

  useEffect(() => {
    if (user) fetchData();
  }, [user]);

  const fetchData = async () => {
    if (!user) return;
    setLoading(true);
    const [{ data: pats }, { data: enr }, { data: rdg }, { data: alr }] = await Promise.all([
      supabase.from("patients").select("id, first_name, last_name").eq("physician_id", user.id),
      supabase.from("rpm_enrollments").select("*, patients(first_name, last_name)").eq("physician_id", user.id).order("enrollment_date", { ascending: false }),
      supabase.from("rpm_readings").select("*, patients(first_name, last_name)").order("recorded_at", { ascending: false }).limit(200),
      supabase.from("rpm_alerts").select("*, patients(first_name, last_name)").eq("status", "open").order("triggered_at", { ascending: false }),
    ]);

    setPatients(pats || []);
    const readingsMapped: ReadingRow[] = (rdg || []).map((r: any) => ({ ...r, patient_name: r.patients ? `${r.patients.first_name} ${r.patients.last_name}` : undefined }));
    const alertsMapped: AlertRow[] = (alr || []).map((a: any) => ({ ...a, patient_name: a.patients ? `${a.patients.first_name} ${a.patients.last_name}` : undefined }));

    // roll up latest reading + open-alert counts per enrollment
    const latestByEnrollment = new Map<string, ReadingRow>();
    for (const r of readingsMapped) {
      if (!latestByEnrollment.has((r as any).enrollment_id)) {
        latestByEnrollment.set((r as any).enrollment_id, r);
      }
    }
    const alertCountByEnrollment = new Map<string, number>();
    for (const a of alertsMapped) {
      const k = (a as any).enrollment_id;
      alertCountByEnrollment.set(k, (alertCountByEnrollment.get(k) || 0) + 1);
    }

    setEnrollments((enr || []).map((e: any) => ({
      ...e,
      patient_name: e.patients ? `${e.patients.first_name} ${e.patients.last_name}` : undefined,
      total_care_minutes: e.total_care_minutes ?? 0,
      latest_reading: latestByEnrollment.get(e.id),
      open_alert_count: alertCountByEnrollment.get(e.id) || 0,
    })));
    setReadings(readingsMapped.slice(0, 50));
    setAlerts(alertsMapped);
    setLoading(false);
  };


  const handleEnroll = async () => {
    if (!user || !selectedPatientId) return;
    setSaving(true);
    const { error } = await supabase.from("rpm_enrollments").insert({
      patient_id: selectedPatientId,
      physician_id: user.id,
      device_type: deviceType,
      status: "pending_setup",
    } as any);
    if (error) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    } else {
      toast({ title: "Patient enrolled in RPM" });
      setDialogOpen(false);
      setSelectedPatientId("");
      fetchData();
    }
    setSaving(false);
  };

  const getDeviceIcon = (type: string) => {
    switch (type) {
      case "bp_cuff": return Heart;
      case "glucose_meter": return Activity;
      case "pulse_oximeter": return Activity;
      default: return Activity;
    }
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="border-b bg-card px-4 py-3 md:px-6 md:py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <Activity className="w-5 h-5 text-primary shrink-0" />
          <h1 className="text-lg font-semibold truncate">Remote Patient Monitoring</h1>
        </div>
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogTrigger asChild>
            <Button size="sm">
              <Plus className="w-4 h-4 mr-2" />
              Enroll Patient
            </Button>
          </DialogTrigger>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>Enroll Patient in RPM</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div className="space-y-2">
                <Label>Patient</Label>
                <Select value={selectedPatientId} onValueChange={setSelectedPatientId}>
                  <SelectTrigger><SelectValue placeholder="Select patient" /></SelectTrigger>
                  <SelectContent>
                    {patients.map((p) => (
                      <SelectItem key={p.id} value={p.id}>{p.first_name} {p.last_name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Device Type</Label>
                <Select value={deviceType} onValueChange={setDeviceType}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Object.entries(DEVICE_LABELS).map(([key, label]) => (
                      <SelectItem key={key} value={key}>{label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button onClick={handleEnroll} disabled={!selectedPatientId || saving} className="w-full">
                {saving ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
                Enroll
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      <div className="flex-1 overflow-auto p-4 md:p-6">
        <Tabs defaultValue="enrollments">
          <TabsList className="flex flex-wrap h-auto">
            <TabsTrigger value="enrollments" className="gap-1.5">
              <Activity className="w-4 h-4" />
              <span className="hidden sm:inline">Enrollments</span>
              <span className="sm:hidden">Enroll</span>
              <span>({enrollments.length})</span>
            </TabsTrigger>
            <TabsTrigger value="readings" className="gap-1.5">
              <TrendingUp className="w-4 h-4" />
              <span className="hidden sm:inline">Recent Readings</span>
              <span className="sm:hidden">Readings</span>
            </TabsTrigger>
            <TabsTrigger value="alerts" className="gap-1.5">
              <AlertTriangle className="w-4 h-4" />
              Alerts ({alerts.length})
            </TabsTrigger>
          </TabsList>

          <TabsContent value="enrollments" className="mt-4 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant={filter === "all" ? "default" : "outline"} onClick={() => setFilter("all")}>All ({enrollments.length})</Button>
              <Button size="sm" variant={filter === "alerts" ? "default" : "outline"} onClick={() => setFilter("alerts")}>
                With alerts ({enrollments.filter((e) => (e.open_alert_count || 0) > 0).length})
              </Button>
              <Button size="sm" variant={filter === "non_adherent" ? "default" : "outline"} onClick={() => setFilter("non_adherent")}>
                Non-adherent ({enrollments.filter((e) => !e.latest_reading || differenceInDays(new Date(), new Date(e.latest_reading.recorded_at)) >= 3).length})
              </Button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {loading ? (
                <div className="col-span-full flex items-center justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>
              ) : enrollments.length === 0 ? (
                <div className="col-span-full text-center py-12 text-muted-foreground">No RPM enrollments.</div>
              ) : (
                enrollments
                  .filter((e) => {
                    if (filter === "alerts") return (e.open_alert_count || 0) > 0;
                    if (filter === "non_adherent") {
                      const days = e.latest_reading ? differenceInDays(new Date(), new Date(e.latest_reading.recorded_at)) : 999;
                      return days >= 3;
                    }
                    return true;
                  })
                  .map((e) => {
                    const Icon = getDeviceIcon(e.device_type);
                    const lr = e.latest_reading;
                    const daysSince = lr ? differenceInDays(new Date(), new Date(lr.recorded_at)) : null;
                    const adherenceBad = daysSince === null || daysSince >= 3;
                    return (
                      <Card key={e.id} className={e.open_alert_count ? "border-destructive/40" : ""}>
                        <CardHeader className="pb-2">
                          <div className="flex items-center justify-between gap-2">
                            <CardTitle className="text-base flex items-center gap-2 min-w-0">
                              <User className="w-4 h-4 text-muted-foreground shrink-0" />
                              <span className="truncate">{e.patient_name || "Unknown"}</span>
                            </CardTitle>
                            <div className="flex items-center gap-1 shrink-0">
                              {(e.open_alert_count || 0) > 0 && (
                                <Badge variant="destructive" className="gap-1">
                                  <AlertTriangle className="w-3 h-3" />{e.open_alert_count}
                                </Badge>
                              )}
                              <Badge variant={e.status === "active" ? "default" : "outline"}>{e.status.replace("_", " ")}</Badge>
                            </div>
                          </div>
                        </CardHeader>
                        <CardContent className="space-y-2 text-sm">
                          <div className="flex items-center gap-2">
                            <Icon className="w-4 h-4 text-muted-foreground" />
                            <span>{DEVICE_LABELS[e.device_type] || e.device_type}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <TrendingUp className={`w-4 h-4 ${adherenceBad ? "text-destructive" : "text-muted-foreground"}`} />
                            {lr ? (
                              <span>
                                Last reading {formatReading(lr)} · {daysSince === 0 ? "today" : `${daysSince}d ago`}
                              </span>
                            ) : (
                              <span className="text-destructive">No readings yet</span>
                            )}
                          </div>
                          {adherenceBad && lr && (
                            <p className="text-xs text-destructive">Adherence flag: no reading in {daysSince}+ days</p>
                          )}
                          <div className="flex items-center justify-between pt-2 border-t">
                            <span className="text-xs text-muted-foreground">
                              {e.total_care_minutes} min this month
                              {e.total_care_minutes >= 20 && " · 99457 met"}
                              {e.total_care_minutes >= 40 && " + 99458"}
                            </span>
                            <TimeLogger
                              table="rpm_enrollments"
                              rowId={e.id}
                              minutesColumn="total_care_minutes"
                              currentMinutes={e.total_care_minutes}
                              onSaved={fetchData}
                              compact
                            />
                          </div>
                        </CardContent>
                      </Card>
                    );
                  })
              )}
            </div>

          </TabsContent>

          <TabsContent value="readings" className="mt-4">
            <div className="space-y-3">
              {readings.length === 0 ? (
                <div className="text-center py-12 text-muted-foreground">No readings yet.</div>
              ) : (
                readings.map((r) => (
                  <Card key={r.id}>
                    <CardContent className="py-3 px-4 flex flex-col md:flex-row md:items-center gap-2 md:gap-4">
                      <div className="flex items-center gap-2 flex-1">
                        <User className="w-4 h-4 text-muted-foreground" />
                        <span className="font-medium">{r.patient_name || "Unknown"}</span>
                      </div>
                      <div className="flex items-center gap-4 text-sm flex-1">
                        {r.systolic && r.diastolic && (
                          <span className="flex items-center gap-1">
                            <Heart className="w-3.5 h-3.5 text-muted-foreground" />
                            {r.systolic}/{r.diastolic}
                          </span>
                        )}
                        {r.heart_rate && <span>HR {r.heart_rate}</span>}
                        {r.blood_glucose && <span>Glucose {r.blood_glucose}</span>}
                        {r.oxygen_saturation && <span>SpO₂ {r.oxygen_saturation}%</span>}
                        {r.weight && <span>Wt {r.weight}</span>}
                        {r.temperature && <span>Temp {r.temperature}°F</span>}
                      </div>
                      <span className="text-xs text-muted-foreground md:ml-auto">
                        {format(new Date(r.recorded_at), "MMM d, h:mm a")}
                      </span>
                    </CardContent>
                  </Card>
                ))
              )}
            </div>
          </TabsContent>

          <TabsContent value="alerts" className="mt-4">
            <div className="space-y-3">
              {alerts.length === 0 ? (
                <div className="text-center py-12 text-muted-foreground">No open alerts.</div>
              ) : (
                alerts.map((a) => (
                  <Card key={a.id}>
                    <CardContent className="py-3 px-4 flex flex-col md:flex-row md:items-center gap-2">
                      <div className="flex items-center gap-2 flex-1">
                        <AlertTriangle className={`w-4 h-4 ${a.severity === "high" ? "text-destructive" : "text-warning"}`} />
                        <span className="font-medium text-sm">{a.patient_name || "Unknown"}</span>
                      </div>
                      <span className="text-sm flex-1">{a.message}</span>
                      <Badge variant={a.severity === "high" ? "destructive" : a.severity === "medium" ? "default" : "secondary"}>{a.severity}</Badge>
                      <span className="text-xs text-muted-foreground md:ml-auto">{format(new Date(a.triggered_at), "MMM d, h:mm a")}</span>
                    </CardContent>
                  </Card>
                ))
              )}
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}

function formatReading(r: ReadingRow): string {
  const parts: string[] = [];
  if (r.systolic && r.diastolic) parts.push(`BP ${r.systolic}/${r.diastolic}`);
  if (r.heart_rate) parts.push(`HR ${r.heart_rate}`);
  if (r.blood_glucose) parts.push(`Glc ${r.blood_glucose}`);
  if (r.oxygen_saturation) parts.push(`SpO₂ ${r.oxygen_saturation}%`);
  if (r.weight) parts.push(`Wt ${r.weight}`);
  if (r.temperature) parts.push(`T ${r.temperature}°`);
  return parts.join(", ") || "—";
}

