import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Calendar as CalendarIcon } from "lucide-react";
import { format, setHours, setMinutes } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useAuditLog } from "@/hooks/useAuditLog";
import { Patient } from "@/types/medical";
import { toast } from "sonner";
import {
  browserTimeZone,
  clinicDateTime,
  CLINIC_TIME_ZONE,
  formatClinicTime,
} from "@/lib/clinicTime";
import type { Appointment } from "@/types/medical";

interface BookAppointmentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  patients: Patient[];
  selectedDate: Date;
  appointment?: Appointment | null;
  onBooked: () => void;
}

const TIME_SLOTS = Array.from({ length: 24 }, (_, i) => {
  const hour = Math.floor(i / 2) + 7;
  const minutes = (i % 2) * 30;
  if (hour >= 19) return null;
  const value = `${String(hour).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
  const label = format(setMinutes(setHours(new Date(), hour), minutes), "h:mm a");
  return { value, label };
}).filter((slot): slot is { value: string; label: string } => slot !== null);

/**
 * The booking path the daily schedule actually uses.
 *
 * The full appointment form is still unreviewed and is not in the pilot.
 * Sending "New Appointment" there from the schedule would be a dead end
 * behind the view gate. This dialog writes the same appointments row the
 * form would, checks the error, and stays on the day it booked.
 */
export function BookAppointmentDialog({
  open,
  onOpenChange,
  patients,
  selectedDate,
  appointment,
  onBooked,
}: BookAppointmentDialogProps) {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const { logAction } = useAuditLog();
  const [patientId, setPatientId] = useState("");
  const [time, setTime] = useState("10:00");
  const [appointmentType, setAppointmentType] = useState<Appointment["appointmentType"]>("follow-up");
  const [durationMinutes, setDurationMinutes] = useState("30");
  const [overlapAcknowledged, setOverlapAcknowledged] = useState(false);
  const [hasConflict, setHasConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const [events, setEvents] = useState<Array<{
    id: string;
    event_type: string;
    reason: string | null;
    created_at: string;
  }>>([]);

  const patient = patients.find((p) => p.id === patientId);
  const patientName = patient
    ? `${patient.firstName} ${patient.lastName}`
    : appointment?.patientName ?? "";

  useEffect(() => {
    if (!open) return;
    setPatientId(appointment?.patientId ?? "");
    setTime(appointment ? formatClinicTime(appointment.scheduledAt, "HH:mm") : "10:00");
    setAppointmentType(appointment?.appointmentType ?? "follow-up");
    setDurationMinutes(String(appointment?.durationMinutes ?? 30));
    setOverlapAcknowledged(Boolean((appointment as Appointment & { overlapOverride?: boolean } | null)?.overlapOverride));
    setHasConflict(false);
    setEvents([]);
    if (!appointment) return;
    void supabase
      .from("appointment_events")
      .select("id, event_type, reason, created_at")
      .eq("appointment_id", appointment.id)
      .order("created_at", { ascending: true })
      .then(({ data }) => {
        if (data) setEvents(data as { id: string; event_type: string; reason: string; created_at: string }[]);
      });
  }, [open, appointment]);

  const reset = () => {
    setPatientId("");
    setTime("10:00");
    setAppointmentType("follow-up");
    setDurationMinutes("30");
    setOverlapAcknowledged(false);
    setHasConflict(false);
    setEvents([]);
  };

  const handleBook = async () => {
    if (!user) return;
    if (!patientName || (!appointment && !patient)) {
      toast.error(ui("Select a patient"));
      return;
    }
    const effectivePatientId = patient?.id ?? appointment?.patientId;

    const scheduledAt = clinicDateTime(selectedDate, time);

    setSaving(true);
    const appointmentData = {
      physician_id: user.id,
      patient_id: effectivePatientId ?? null,
      patient_name: patientName,
      appointment_type: appointmentType,
      scheduled_at: scheduledAt.toISOString(),
      duration_minutes: Number(durationMinutes),
      status: appointment?.status ?? "scheduled",
      overlap_override: overlapAcknowledged,
      last_event_reason: appointment ? "Rescheduled" : "Booked",
    };

    const query = appointment
      ? supabase.from("appointments").update(appointmentData).eq("id", appointment.id).select().single()
      : supabase.from("appointments").insert(appointmentData).select().single();
    const { data, error } = await query;
    setSaving(false);

    if (error) {
      if (error.status === 409) {
        setHasConflict(true);
        toast.error(ui("This time overlaps another appointment"));
        return;
      }
      toast.error(appointment ? ui("Failed to reschedule appointment") : ui("Failed to book appointment"));
      console.error(error);
      return;
    }

    await logAction({
      action: appointment ? "update" : "create",
      tableName: "appointments",
      recordId: data?.id,
      patientId: effectivePatientId,
      patientName,
      newValues: appointmentData,
    });

    toast.success(
      ui(appointment ? 'Rescheduled {name} at {time}' : 'Booked {name} at {time}', { name: patientName, time: formatClinicTime(scheduledAt, 'HH:mm') }),
    );
    reset();
    onOpenChange(false);
    onBooked();
  };

  const cancelAppointment = async () => {
    if (!appointment) return;
    setSaving(true);
    const { error } = await supabase
      .from("appointments")
      .update({
        status: "cancelled",
        check_in_status: "cancelled",
        last_event_reason: "Cancelled",
      })
      .eq("id", appointment.id);
    setSaving(false);
    if (error) {
      toast.error(ui("Failed to cancel appointment"));
      return;
    }
    toast.success(ui('Cancelled appointment for {name}', { name: appointment.patientName }));
    reset();
    onOpenChange(false);
    onBooked();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CalendarIcon className="w-5 h-5 text-primary" />
            {appointment ? ui("Manage Appointment") : ui("New Appointment")}
          </DialogTitle>
          <DialogDescription>
            {ui(appointment ? 'Reschedule or cancel on {date}. Times use {timezone}.' : 'Book on {date}. Times use {timezone}.', { date: format(selectedDate, 'yyyy-MM-dd'), timezone: CLINIC_TIME_ZONE })}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {browserTimeZone() !== CLINIC_TIME_ZONE && (
            <Alert>
              <AlertTitle>{ui("Clinic time")}</AlertTitle>
              <AlertDescription>
                {ui('Your device uses {device}. Appointments are stored and shown in {clinic}.', { device: browserTimeZone(), clinic: CLINIC_TIME_ZONE })}
              </AlertDescription>
            </Alert>
          )}
          <div className="space-y-2">
            <Label htmlFor="book-patient">{ui("Patient")}</Label>
            <Select value={patientId} onValueChange={setPatientId}>
              <SelectTrigger id="book-patient">
                <SelectValue placeholder={ui("Choose a patient...")} />
              </SelectTrigger>
              <SelectContent>
                {patients.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.lastName}, {p.firstName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="book-time">{ui("Time")}</Label>
              <Select value={time} onValueChange={(value) => {
                setTime(value);
                setHasConflict(false);
                setOverlapAcknowledged(false);
              }}>
                <SelectTrigger id="book-time">
                  <SelectValue placeholder={ui("Choose a time...")} />
                </SelectTrigger>
                <SelectContent>
                  {TIME_SLOTS.map((slot) => (
                    <SelectItem key={slot.value} value={slot.value}>
                      {slot.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="book-duration">{ui("Duration")}</Label>
              <Select value={durationMinutes} onValueChange={(value) => {
                setDurationMinutes(value);
                setHasConflict(false);
                setOverlapAcknowledged(false);
              }}>
                <SelectTrigger id="book-duration"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {[15, 30, 45, 60, 90].map((minutes) => (
                    <SelectItem key={minutes} value={String(minutes)}>{ui('{count} minutes', { count: minutes })}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="book-type">{ui("Visit type")}</Label>
            <Select value={appointmentType} onValueChange={(value) => setAppointmentType(value as Appointment["appointmentType"])}>
              <SelectTrigger id="book-type"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="new-patient">{ui("New patient")}</SelectItem>
                <SelectItem value="follow-up">{ui("Follow-up")}</SelectItem>
                <SelectItem value="urgent">{ui("Urgent")}</SelectItem>
                <SelectItem value="telehealth">{ui("Telehealth")}</SelectItem>
                <SelectItem value="annual-physical">{ui("Annual physical")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {appointment && events.length > 0 && (
            <div className="space-y-2">
              <Label>{ui("History")}</Label>
              <ul className="text-sm text-muted-foreground space-y-1 max-h-32 overflow-y-auto">
                {events.map((event) => (
                  <li key={event.id}>
                    {format(new Date(event.created_at), "MMM d, h:mm a")} · {event.event_type.replace(/_/g, " ")}
                    {event.reason ? ` — ${event.reason}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {hasConflict && (
            <Alert variant="destructive">
              <AlertTitle>{ui("Scheduling conflict")}</AlertTitle>
              <AlertDescription className="space-y-3">{ui("This visit overlaps another active appointment. Choose another time, or confirm that this is an intentional overbook.")}<div className="flex items-start gap-2">
                  <Checkbox
                    id="allow-overlap"
                    checked={overlapAcknowledged}
                    onCheckedChange={(value) => setOverlapAcknowledged(value === true)}
                  />
                  <Label htmlFor="allow-overlap" className="font-normal">{ui("Allow this intentional overlap")}</Label>
                </div>
              </AlertDescription>
            </Alert>
          )}
        </div>

        <DialogFooter>
          {appointment && (
            <Button variant="destructive" onClick={() => void cancelAppointment()} disabled={saving}>{ui("Cancel Appointment")}</Button>
          )}
          <Button variant="outline" onClick={() => onOpenChange(false)}>{ui("Close")}</Button>
          <Button
            onClick={() => void handleBook()}
            disabled={saving || (!patientId && !appointment?.patientId) || (hasConflict && !overlapAcknowledged)}
          >
            {appointment ? ui("Save Changes") : ui("Book Appointment")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
