import { useState, useEffect, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Clock, Pill, AlertTriangle, Search } from "lucide-react";
import { format, differenceInDays, max, min, addDays, isAfter, isBefore } from "date-fns";

const MED_COLORS = [
  "bg-blue-400", "bg-green-400", "bg-purple-400", "bg-orange-400",
  "bg-pink-400", "bg-teal-400", "bg-yellow-400", "bg-indigo-400",
  "bg-red-400", "bg-cyan-400",
];

interface MedPeriod {
  id: string;
  medication_name: string;
  patient_name: string;
  start_date: Date;
  end_date: Date;
  dosage: string;
  frequency: string;
  status: string;
  colorIdx: number;
}

export function MedicationTimelineView() {
  const { user } = useAuth();
  const [prescriptions, setPrescriptions] = useState<any[]>([]);
  const [patients, setPatients] = useState<any[]>([]);
  const [selectedPatient, setSelectedPatient] = useState("all");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) return;
    const fetch = async () => {
      const [{ data: rxData }, { data: patData }] = await Promise.all([
        supabase.from("prescriptions").select("*").eq("physician_id", user.id).order("created_at", { ascending: false }),
        supabase.from("patients").select("id, first_name, last_name").eq("physician_id", user.id).order("last_name"),
      ]);
      setPrescriptions(rxData || []);
      setPatients(patData || []);
      setLoading(false);
    };
    fetch();
  }, [user]);

  const filtered = useMemo(() => {
    let rx = prescriptions;
    if (selectedPatient !== "all") rx = rx.filter(r => r.patient_id === selectedPatient);
    return rx;
  }, [prescriptions, selectedPatient]);

  const periods: MedPeriod[] = useMemo(() => {
    const medNames = [...new Set(filtered.map(r => r.medication_name))];
    return filtered.map(rx => {
      const start = new Date(rx.created_at);
      let end: Date;
      if (rx.expiration_date) end = new Date(rx.expiration_date);
      else if (rx.duration) {
        const days = parseInt(rx.duration) || 30;
        end = addDays(start, days);
      } else {
        end = rx.status === "active" ? addDays(new Date(), 30) : addDays(start, 90);
      }
      return {
        id: rx.id, medication_name: rx.medication_name, patient_name: rx.patient_name,
        start_date: start, end_date: end, dosage: rx.dosage, frequency: rx.frequency,
        status: rx.status || "active",
        colorIdx: medNames.indexOf(rx.medication_name) % MED_COLORS.length,
      };
    });
  }, [filtered]);

  // Find overlaps
  const overlaps = useMemo(() => {
    const result: Array<{ med1: string; med2: string; start: Date; end: Date }> = [];
    for (let i = 0; i < periods.length; i++) {
      for (let j = i + 1; j < periods.length; j++) {
        const a = periods[i], b = periods[j];
        if (a.patient_name !== b.patient_name) continue;
        if (a.medication_name === b.medication_name) continue;
        const overlapStart = max([a.start_date, b.start_date]);
        const overlapEnd = min([a.end_date, b.end_date]);
        if (isBefore(overlapStart, overlapEnd)) {
          result.push({ med1: a.medication_name, med2: b.medication_name, start: overlapStart, end: overlapEnd });
        }
      }
    }
    return result;
  }, [periods]);

  // Timeline bounds
  const allDates = periods.flatMap(p => [p.start_date, p.end_date]);
  const timelineStart = allDates.length > 0 ? min(allDates) : new Date();
  const timelineEnd = allDates.length > 0 ? max(allDates) : addDays(new Date(), 90);
  const totalDays = Math.max(1, differenceInDays(timelineEnd, timelineStart));

  const getPosition = (date: Date) => {
    const days = differenceInDays(date, timelineStart);
    return Math.max(0, Math.min(100, (days / totalDays) * 100));
  };

  if (loading) return <div className="flex-1 flex items-center justify-center text-muted-foreground">Loading...</div>;

  return (
    <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2"><Clock className="w-6 h-6 text-primary" />Medication Timeline</h1>
          <p className="text-muted-foreground">Visual medication periods, overlaps, and interactions</p>
        </div>
        <Select value={selectedPatient} onValueChange={setSelectedPatient}>
          <SelectTrigger className="w-48"><SelectValue placeholder="All patients" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Patients</SelectItem>
            {patients.map(p => <SelectItem key={p.id} value={p.id}>{p.first_name} {p.last_name}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {/* Overlap warnings */}
      {overlaps.length > 0 && (
        <Card className="border-orange-200 dark:border-orange-900">
          <CardHeader className="pb-2"><CardTitle className="text-sm flex items-center gap-2 text-orange-600"><AlertTriangle className="w-4 h-4" />Concurrent Medication Overlaps ({overlaps.length})</CardTitle></CardHeader>
          <CardContent>
            <div className="space-y-1">
              {overlaps.slice(0, 5).map((o, i) => (
                <p key={i} className="text-sm text-muted-foreground">
                  <span className="font-medium text-foreground">{o.med1}</span> + <span className="font-medium text-foreground">{o.med2}</span>
                  <span className="ml-2 text-xs">({format(o.start, "MMM d")} – {format(o.end, "MMM d")})</span>
                </p>
              ))}
              {overlaps.length > 5 && <p className="text-xs text-muted-foreground">...and {overlaps.length - 5} more</p>}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Timeline */}
      {periods.length === 0 ? (
        <Card><CardContent className="p-12 text-center"><Pill className="w-12 h-12 mx-auto text-muted-foreground mb-4" /><p className="text-muted-foreground">No prescriptions to display</p></CardContent></Card>
      ) : (
        <Card>
          <CardHeader><CardTitle className="text-sm">Timeline ({format(timelineStart, "MMM yyyy")} – {format(timelineEnd, "MMM yyyy")})</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {/* Timeline header */}
            <div className="relative h-6 border-b border-border">
              {[0, 25, 50, 75, 100].map(pct => {
                const d = addDays(timelineStart, (pct / 100) * totalDays);
                return <span key={pct} className="absolute text-xs text-muted-foreground -translate-x-1/2" style={{ left: `${pct}%` }}>{format(d, "MMM d")}</span>;
              })}
            </div>

            {/* Medication bars */}
            {periods.map(period => {
              const left = getPosition(period.start_date);
              const right = getPosition(period.end_date);
              const width = Math.max(1, right - left);
              return (
                <div key={period.id} className="flex items-center gap-3">
                  <div className="w-32 flex-shrink-0 text-right">
                    <p className="text-xs font-medium text-foreground truncate">{period.medication_name}</p>
                    <p className="text-xs text-muted-foreground truncate">{period.patient_name}</p>
                  </div>
                  <div className="flex-1 relative h-8 bg-muted/30 rounded">
                    <div
                      className={`absolute top-1 bottom-1 rounded ${MED_COLORS[period.colorIdx]} opacity-80 hover:opacity-100 transition-opacity cursor-pointer`}
                      style={{ left: `${left}%`, width: `${width}%` }}
                      title={`${period.medication_name} ${period.dosage} ${period.frequency}\n${format(period.start_date, "MMM d, yyyy")} – ${format(period.end_date, "MMM d, yyyy")}`}
                    />
                  </div>
                  <div className="w-20 flex-shrink-0">
                    <Badge variant={period.status === "active" ? "default" : "secondary"} className="text-xs">{period.status}</Badge>
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {/* Legend */}
      <Card>
        <CardContent className="p-4">
          <div className="flex flex-wrap gap-3">
            {[...new Set(periods.map(p => p.medication_name))].map((name, i) => (
              <div key={name} className="flex items-center gap-1.5">
                <div className={`w-3 h-3 rounded ${MED_COLORS[i % MED_COLORS.length]}`} />
                <span className="text-xs text-foreground">{name}</span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
