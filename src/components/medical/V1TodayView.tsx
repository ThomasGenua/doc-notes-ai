import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Bell, CalendarDays, CheckCircle2, Clock, FileText, Stethoscope } from "lucide-react";
import { format } from "date-fns";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api/client";
import { canStartEncounter } from "@/lib/appointmentStatus";
import { isViewEnabled } from "@/lib/viewReadiness";
import { useAuth } from "@/hooks/useAuth";
import type { Appointment, Patient, ViewType } from "@/types/medical";
import { OnboardingChecklist } from "./OnboardingChecklist";

interface V1TodayViewProps {
  patients: Patient[];
  onNavigate: (view: ViewType) => void;
  onStartEncounter: (appointment: Appointment) => void;
}

interface TodayState {
  appointments: Appointment[];
  notesNeedingReview: number;
  unfinishedConsultations: number;
  notifications: number;
}

const EMPTY_STATE: TodayState = { appointments: [], notesNeedingReview: 0, unfinishedConsultations: 0, notifications: 0 };

export function V1TodayView({ patients, onNavigate, onStartEncounter }: V1TodayViewProps) {
  const { user } = useAuth();
  const [state, setState] = useState<TodayState>(EMPTY_STATE);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void (async () => {
      setLoading(true);
      setLoadError(false);
      const start = new Date();
      start.setHours(0, 0, 0, 0);
      const end = new Date(start);
      end.setDate(end.getDate() + 1);

      const [appointmentsResult, notesResult, alertsResult] = await Promise.all([
        api.from("appointments").select("*").eq("physician_id", user.id).gte("scheduled_at", start.toISOString()).lt("scheduled_at", end.toISOString()).order("scheduled_at", { ascending: true }),
        api.from("patient_notes").select("id, status").eq("physician_id", user.id).in("status", ["draft", "pending_review"]),
        api.from("clinical_alerts").select("id").eq("physician_id", user.id).eq("is_dismissed", false),
      ]);
      if (cancelled) return;
      if (appointmentsResult.error || notesResult.error || alertsResult.error) {
        setLoadError(true);
        setLoading(false);
        return;
      }

      const appointments: Appointment[] = (appointmentsResult.data ?? []).map((row) => ({
        id: row.id,
        patientId: row.patient_id ?? undefined,
        patientName: row.patient_name,
        appointmentType: row.appointment_type as Appointment["appointmentType"],
        scheduledAt: new Date(row.scheduled_at),
        durationMinutes: row.duration_minutes,
        status: row.status as Appointment["status"],
        notes: row.notes ?? undefined,
        checkInStatus: row.check_in_status ?? undefined,
        checkedInAt: row.checked_in_at ? new Date(row.checked_in_at) : undefined,
        lastEventReason: row.last_event_reason ?? undefined,
        createdAt: new Date(row.created_at),
        updatedAt: new Date(row.updated_at),
      }));
      setState({
        appointments,
        notesNeedingReview: notesResult.data?.length ?? 0,
        unfinishedConsultations: appointments.filter((item) => ["in-room", "with-provider"].includes(item.status)).length,
        notifications: alertsResult.data?.length ?? 0,
      });
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [user]);

  const doctorName = String(user?.user_metadata?.full_name || user?.email?.split("@")[0] || "Doctor").replace(/^dr\.?\s+/i, "");
  const nextAppointment = useMemo(
    () => state.appointments.find((item) => !["completed", "cancelled", "no-show"].includes(item.status)),
    [state.appointments],
  );
  const selectedPatient = nextAppointment?.patientId ? patients.find((patient) => patient.id === nextAppointment.patientId) : undefined;
  const canOpenConsultation = !!nextAppointment && !!selectedPatient && canStartEncounter(nextAppointment.status);

  return (
    <div className="flex-1 overflow-y-auto p-4 md:p-8">
      <div className="mx-auto max-w-5xl space-y-8">
        <div>
          <p className="text-sm font-medium uppercase tracking-[0.18em] text-primary">Today</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-foreground md:text-3xl">Hello, Dr. {doctorName}</h1>
          <p className="mt-2 text-muted-foreground">Here is what needs your attention right now.</p>
        </div>

        <OnboardingChecklist onNavigate={onNavigate} />

        {loadError && <div className="flex gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive"><AlertCircle className="h-4 w-4 shrink-0" />Today’s clinical summary could not be loaded. Your records have not been changed.</div>}

        <section aria-labelledby="next-patient-heading">
          <div className="mb-3 flex items-center justify-between"><h2 id="next-patient-heading" className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">Next patient</h2></div>
          <Card className="overflow-hidden border-primary/20">
            <CardContent className="p-0">
              {loading ? <div className="h-36 animate-pulse bg-muted" /> : nextAppointment ? (
                <div className="flex flex-col gap-5 p-5 sm:flex-row sm:items-center sm:justify-between md:p-6">
                  <div className="flex min-w-0 items-center gap-4">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><Stethoscope className="h-5 w-5" /></div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2"><h3 className="truncate text-lg font-semibold">{nextAppointment.patientName}</h3><Badge variant="secondary" className="capitalize">{nextAppointment.status.replace("-", " ")}</Badge></div>
                      <p className="mt-1 flex items-center gap-2 text-sm text-muted-foreground"><Clock className="h-4 w-4" />{format(nextAppointment.scheduledAt, "h:mm a")} · {nextAppointment.appointmentType.replace("-", " ")}</p>
                    </div>
                  </div>
                  <Button variant="medical" className="min-h-11 gap-2" onClick={() => canOpenConsultation ? onStartEncounter(nextAppointment) : onNavigate("daily-schedule")}>
                    <Stethoscope className="h-4 w-4" />{canOpenConsultation ? "Start Consultation" : "Open Schedule"}
                  </Button>
                </div>
              ) : (
                <div className="flex flex-col items-start justify-between gap-4 p-6 sm:flex-row sm:items-center"><div><h3 className="font-medium">No remaining appointments today</h3><p className="mt-1 text-sm text-muted-foreground">You can open the schedule or begin an unscheduled consultation.</p></div><Button variant="outline" onClick={() => onNavigate("daily-schedule")}>Open Schedule</Button></div>
              )}
            </CardContent>
          </Card>
        </section>

        <section aria-labelledby="schedule-heading">
          <div className="mb-3 flex items-center justify-between"><h2 id="schedule-heading" className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">Today’s schedule</h2><Button variant="ghost" size="sm" onClick={() => onNavigate("daily-schedule")}>View schedule</Button></div>
          <Card><CardContent className="divide-y p-0">{state.appointments.length ? state.appointments.slice(0, 6).map((appointment) => <button key={appointment.id} type="button" onClick={() => onNavigate("daily-schedule")} className="flex min-h-14 w-full items-center gap-4 px-5 py-3 text-left transition-colors hover:bg-muted/50"><span className="w-16 shrink-0 text-sm font-medium">{format(appointment.scheduledAt, "h:mm a")}</span><span className="min-w-0 flex-1 truncate text-sm">{appointment.patientName}</span><span className="hidden text-xs capitalize text-muted-foreground sm:block">{appointment.status.replace("-", " ")}</span></button>) : <div className="p-6 text-sm text-muted-foreground">No appointments scheduled for today.</div>}</CardContent></Card>
        </section>

        <section aria-labelledby="attention-heading">
          <h2 id="attention-heading" className="mb-3 text-sm font-semibold uppercase tracking-wider text-muted-foreground">Needs attention</h2>
          <div className="grid gap-3 md:grid-cols-3">
            <AttentionItem icon={FileText} label="Notes awaiting review" count={state.notesNeedingReview} onClick={() => onNavigate("notes")} />
            <AttentionItem icon={Stethoscope} label="Unfinished consultations" count={state.unfinishedConsultations} onClick={() => onNavigate("voice-notes")} />
            {isViewEnabled("notifications") && <AttentionItem icon={Bell} label="Important notifications" count={state.notifications} onClick={() => onNavigate("notifications")} />}
          </div>
        </section>
      </div>
    </div>
  );
}

function AttentionItem({ icon: Icon, label, count, onClick }: { icon: typeof CalendarDays; label: string; count: number; onClick: () => void }) {
  return <button type="button" onClick={onClick} className="flex min-h-20 items-center gap-3 rounded-xl border border-border bg-card p-4 text-left transition-colors hover:border-primary/30 hover:bg-muted/30"><span className="flex h-10 w-10 items-center justify-center rounded-lg bg-muted">{count ? <Icon className="h-5 w-5 text-primary" /> : <CheckCircle2 className="h-5 w-5 text-success" />}</span><span className="min-w-0 flex-1"><span className="block text-xl font-semibold">{count}</span><span className="block text-sm text-muted-foreground">{label}</span></span></button>;
}
