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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Calendar as CalendarIcon } from "lucide-react";
import { format, setHours, setMinutes } from "date-fns";
import { api } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import { useAuditLog } from "@/hooks/useAuditLog";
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
  /** Kept for call-site compatibility; GPTDoc appointments no longer select patients. */
  patients?: unknown[];
  selectedDate: Date;
  appointment?: Appointment | null;
  defaultType?: Appointment["appointmentType"];
  defaultColor?: string;
  onBooked: () => void;
  onStartConsultation?: (appointment: Appointment) => void;
}

const APPOINTMENT_COLORS = [
  { value: "#0f9f95", label: "Teal" },
  { value: "#2563eb", label: "Blue" },
  { value: "#7c3aed", label: "Purple" },
  { value: "#d97706", label: "Amber" },
  { value: "#dc2626", label: "Red" },
  { value: "#475569", label: "Slate" },
] as const;

const VISIT_TYPE_LABELS: Record<Appointment["appointmentType"], string> = {
  "new-patient": "New patient",
  "follow-up": "Follow-up",
  urgent: "Urgent",
  telehealth: "Telehealth",
  "annual-physical": "Annual physical",
};

const TIME_SLOTS = Array.from({ length: 27 }, (_, i) => {
  const hour = Math.floor(i / 2) + 7;
  const minutes = (i % 2) * 30;
  if (hour > 20) return null;
  const value = `${String(hour).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
  const label = format(setMinutes(setHours(new Date(), hour), minutes), "h:mm a");
  return { value, label };
}).filter((slot): slot is { value: string; label: string } => slot !== null);

/**
 * Schedule booking dialog. Appointments are time blocks — GPTDoc does not
 * collect patient names here. An optional label can help identify the slot.
 */
export function BookAppointmentDialog({
  open,
  onOpenChange,
  selectedDate,
  appointment,
  defaultType,
  defaultColor,
  onBooked,
  onStartConsultation,
}: BookAppointmentDialogProps) {
  const { user } = useAuth();
  const { logAction } = useAuditLog();
  const [visitLabel, setVisitLabel] = useState("");
  const [time, setTime] = useState("10:00");
  const [appointmentType, setAppointmentType] = useState<Appointment["appointmentType"]>("follow-up");
  const [durationMinutes, setDurationMinutes] = useState("30");
  const [calendarColor, setCalendarColor] = useState("#0f9f95");
  const [overlapAcknowledged, setOverlapAcknowledged] = useState(false);
  const [hasConflict, setHasConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const [events, setEvents] = useState<Array<{
    id: string;
    event_type: string;
    reason: string | null;
    created_at: string;
  }>>([]);

  useEffect(() => {
    if (!open) return;
    setVisitLabel(appointment?.patientName ?? "");
    setTime(appointment ? formatClinicTime(appointment.scheduledAt, "HH:mm") : format(selectedDate, "HH:mm"));
    setAppointmentType(appointment?.appointmentType ?? defaultType ?? "follow-up");
    setDurationMinutes(String(appointment?.durationMinutes ?? 30));
    setCalendarColor(appointment?.calendarColor ?? defaultColor ?? "#0f9f95");
    setOverlapAcknowledged(Boolean((appointment as Appointment & { overlapOverride?: boolean } | null)?.overlapOverride));
    setHasConflict(false);
    setEvents([]);
    if (!appointment) return;
    void api
      .from("appointment_events")
      .select("id, event_type, reason, created_at")
      .eq("appointment_id", appointment.id)
      .order("created_at", { ascending: true })
      .then(({ data }) => {
        if (data) setEvents(data);
      });
  }, [open, appointment, defaultType, defaultColor, selectedDate]);

  const reset = () => {
    setVisitLabel("");
    setTime("10:00");
    setAppointmentType("follow-up");
    setDurationMinutes("30");
    setCalendarColor("#0f9f95");
    setOverlapAcknowledged(false);
    setHasConflict(false);
    setEvents([]);
  };

  const handleBook = async () => {
    if (!user) return;
    const displayLabel = visitLabel.trim() || VISIT_TYPE_LABELS[appointmentType] || "Appointment";
    const scheduledAt = clinicDateTime(selectedDate, time);

    setSaving(true);
    const appointmentData = {
      physician_id: user.id,
      patient_id: appointment?.patientId ?? null,
      patient_name: displayLabel,
      appointment_type: appointmentType,
      scheduled_at: scheduledAt.toISOString(),
      duration_minutes: Number(durationMinutes),
      calendar_color: calendarColor,
      status: appointment?.status ?? "scheduled",
      overlap_override: overlapAcknowledged,
      last_event_reason: appointment ? "Rescheduled" : "Booked",
    };

    const query = appointment
      ? api.from("appointments").update(appointmentData).eq("id", appointment.id).select().single()
      : api.from("appointments").insert(appointmentData).select().single();
    const { data, error } = await query;
    setSaving(false);

    if (error) {
      if (error.status === 409) {
        setHasConflict(true);
        toast.error("This time overlaps another appointment");
        return;
      }
      toast.error(appointment ? "Failed to reschedule appointment" : "Failed to book appointment");
      console.error(error);
      return;
    }

    await logAction({
      action: appointment ? "update" : "create",
      tableName: "appointments",
      recordId: data?.id,
      patientId: appointment?.patientId,
      patientName: displayLabel,
      newValues: appointmentData,
    });

    toast.success(
      `${appointment ? "Rescheduled" : "Booked"} ${displayLabel} at ${formatClinicTime(scheduledAt, "h:mm a")}`,
    );
    reset();
    onOpenChange(false);
    onBooked();
  };

  const cancelAppointment = async () => {
    if (!appointment) return;
    setSaving(true);
    const { error } = await api
      .from("appointments")
      .update({
        status: "cancelled",
        check_in_status: "cancelled",
        last_event_reason: "Cancelled",
      })
      .eq("id", appointment.id);
    setSaving(false);
    if (error) {
      toast.error("Failed to cancel appointment");
      return;
    }
    toast.success(`Cancelled ${appointment.patientName}`);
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
      <DialogContent className="flex max-h-[calc(100dvh-1rem)] w-[calc(100vw-1rem)] max-w-lg flex-col gap-0 overflow-hidden p-0 sm:max-h-[calc(100dvh-2rem)]">
        <DialogHeader className="shrink-0 border-b px-5 py-4 pr-12 sm:px-6">
          <DialogTitle className="flex items-center gap-2">
            <CalendarIcon className="w-5 h-5 text-primary" />
            {appointment ? "Manage Appointment" : "New Appointment"}
          </DialogTitle>
          <DialogDescription>
            {appointment ? "Reschedule or cancel" : "Book onto"}{" "}
            {format(selectedDate, "EEEE, MMMM d, yyyy")}. Times use {CLINIC_TIME_ZONE}.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6">
          {browserTimeZone() !== CLINIC_TIME_ZONE && (
            <Alert>
              <AlertTitle>Clinic time</AlertTitle>
              <AlertDescription>
                Your device is set to {browserTimeZone()}; appointments are stored and shown in{" "}
                {CLINIC_TIME_ZONE}.
              </AlertDescription>
            </Alert>
          )}
          <div className="space-y-2">
            <Label htmlFor="book-label">Label (optional)</Label>
            <Input
              id="book-label"
              placeholder="e.g. Room 3 or chart #"
              value={visitLabel}
              onChange={(e) => setVisitLabel(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              GPTDoc does not collect patient names for appointments. Leave blank to use the visit type.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="book-time">Time</Label>
              <Select value={time} onValueChange={(value) => {
                setTime(value);
                setHasConflict(false);
                setOverlapAcknowledged(false);
              }}>
                <SelectTrigger id="book-time">
                  <SelectValue placeholder="Choose a time..." />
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
              <Label htmlFor="book-duration">Duration</Label>
              <Select value={durationMinutes} onValueChange={(value) => {
                setDurationMinutes(value);
                setHasConflict(false);
                setOverlapAcknowledged(false);
              }}>
                <SelectTrigger id="book-duration"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {[15, 30, 45, 60, 90].map((minutes) => (
                    <SelectItem key={minutes} value={String(minutes)}>{minutes} minutes</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="book-type">Visit type</Label>
            <Select value={appointmentType} onValueChange={(value) => setAppointmentType(value as Appointment["appointmentType"])}>
              <SelectTrigger id="book-type"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="new-patient">New patient</SelectItem>
                <SelectItem value="follow-up">Follow-up</SelectItem>
                <SelectItem value="urgent">Urgent</SelectItem>
                <SelectItem value="telehealth">Telehealth</SelectItem>
                <SelectItem value="annual-physical">Annual physical</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Calendar colour</Label>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Calendar colour">
              {APPOINTMENT_COLORS.map((colour) => (
                <button
                  key={colour.value}
                  type="button"
                  role="radio"
                  aria-checked={calendarColor === colour.value}
                  aria-label={colour.label}
                  title={colour.label}
                  onClick={() => setCalendarColor(colour.value)}
                  className={`h-8 w-8 rounded-full border-2 transition-transform hover:scale-105 ${
                    calendarColor === colour.value
                      ? "border-foreground ring-2 ring-ring ring-offset-2"
                      : "border-transparent"
                  }`}
                  style={{ backgroundColor: colour.value }}
                />
              ))}
            </div>
          </div>
          {appointment && events.length > 0 && (
            <div className="space-y-2">
              <Label>History</Label>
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
              <AlertTitle>Scheduling conflict</AlertTitle>
              <AlertDescription className="space-y-3">
                This visit overlaps another active appointment. Choose another time, or confirm
                that this is an intentional overbook.
                <div className="flex items-start gap-2">
                  <Checkbox
                    id="allow-overlap"
                    checked={overlapAcknowledged}
                    onCheckedChange={(value) => setOverlapAcknowledged(value === true)}
                  />
                  <Label htmlFor="allow-overlap" className="font-normal">
                    Allow this intentional overlap
                  </Label>
                </div>
              </AlertDescription>
            </Alert>
          )}
        </div>

        <DialogFooter className="shrink-0 gap-2 border-t bg-background px-5 py-4 sm:flex-wrap sm:px-6 sm:space-x-0">
          {appointment?.id && onStartConsultation && (
            <Button
              className="w-full sm:w-auto sm:mr-auto"
              variant="medical"
              onClick={() => {
                if (!appointment?.id) return;
                onStartConsultation(appointment);
                onOpenChange(false);
              }}
              disabled={saving}
            >
              Start consultation
            </Button>
          )}
          {appointment && (
            <Button className="w-full sm:w-auto" variant="destructive" onClick={() => void cancelAppointment()} disabled={saving}>
              Cancel Appointment
            </Button>
          )}
          <Button className="w-full sm:w-auto" variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button
            className="w-full sm:w-auto"
            onClick={() => void handleBook()}
            disabled={saving || (hasConflict && !overlapAcknowledged)}
          >
            {appointment ? "Save Changes" : "Book Appointment"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
