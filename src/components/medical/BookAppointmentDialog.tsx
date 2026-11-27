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
import { Input } from "@/components/ui/input";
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
import { parseCalendarDate } from '@/lib/calendarDate';
import {
  browserTimeZone,
  clinicAppointmentTime,
  CLINIC_TIME_ZONE,
  formatClinicTime,
} from "@/lib/clinicTime";
import type { Appointment } from "@/types/medical";
import {
  canCancelVisit,
  canMarkNoShow,
  classifyScheduleRefusal,
  patientChangeLocked,
  refusalNeedsRefresh,
  scheduleRefusalMessage,
  type ScheduleWriteFailure,
} from "@/lib/scheduleDay";
import { callLinkProblem, safeCallLink, visitModality } from "@/lib/virtualVisit";

interface BookAppointmentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  patients: Pick<Patient,'id'|'firstName'|'lastName'>[];
  selectedDate: Date;
  appointment?: Appointment | null;
  /** A new booking opened from one chart. The patient cannot be switched. */
  presetPatientId?: string;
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
  presetPatientId,
  onBooked,
}: BookAppointmentDialogProps) {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const { logAction } = useAuditLog();
  const [patientId, setPatientId] = useState("");
  const [bookDay, setBookDay] = useState("");
  const [time, setTime] = useState("10:00");
  const [appointmentType, setAppointmentType] = useState<Appointment["appointmentType"]>("follow-up");
  const [durationMinutes, setDurationMinutes] = useState("30");
  const [callLink, setCallLink] = useState("");
  // Said once the field is left or a save is tried, not at every keystroke.
  const [callLinkChecked, setCallLinkChecked] = useState(false);
  const [overlapAcknowledged, setOverlapAcknowledged] = useState(false);
  const [hasConflict, setHasConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState<"cancel" | "no-show" | null>(null);
  // Whether a note or recording is filed against the visit; null until read.
  const [filedAgainst, setFiledAgainst] = useState<boolean | null>(null);
  const [events, setEvents] = useState<Array<{
    id: string;
    event_type: string;
    reason: string | null;
    created_at: string;
  }>>([]);

  const patient = patients.find((p) => p.id === (patientId || presetPatientId));
  const patientName = patient
    ? `${patient.firstName} ${patient.lastName}`
    : appointment?.patientName ?? "";
  // The database refuses a change of patient once the visit has started or
  // something is filed against it; the picker says so up front.
  const startedLock = appointment ? patientChangeLocked(appointment, filedAgainst) : false;
  const patientLocked = startedLock || Boolean(!appointment && presetPatientId);

  useEffect(() => {
    if (!open) return;
    setPatientId(appointment?.patientId ?? presetPatientId ?? "");
    setBookDay(appointment
      ? formatClinicTime(appointment.scheduledAt, "yyyy-MM-dd")
      : format(selectedDate, "yyyy-MM-dd"));
    setTime(appointment ? formatClinicTime(appointment.scheduledAt, "HH:mm") : "10:00");
    setAppointmentType(appointment?.appointmentType ?? "follow-up");
    setDurationMinutes(String(appointment?.durationMinutes ?? 30));
    setCallLink(appointment?.callLink ?? "");
    setCallLinkChecked(false);
    setOverlapAcknowledged(Boolean((appointment as Appointment & { overlapOverride?: boolean } | null)?.overlapOverride));
    setHasConflict(false);
    setConfirming(null);
    setEvents([]);
    setFiledAgainst(null);
    if (!appointment) return;
    let current = true;
    void supabase
      .from("appointment_events")
      .select("id, event_type, reason, created_at")
      .eq("appointment_id", appointment.id)
      .order("created_at", { ascending: true })
      .then(({ data }) => {
        if (current && data) setEvents(data as { id: string; event_type: string; reason: string; created_at: string }[]);
      });
    // A note or recording of any status counts, as it does for the database.
    void Promise.all([
      supabase.from("patient_notes").select("id").eq("appointment_id", appointment.id).limit(1),
      supabase.from("encounter_recordings").select("id").eq("appointment_id", appointment.id).limit(1),
    ]).then(([notes, recordings]) => {
      if (!current) return;
      // An unreadable answer leaves the picker locked rather than guessing.
      if (notes.error || recordings.error) return;
      setFiledAgainst((notes.data ?? []).length > 0 || (recordings.data ?? []).length > 0);
    });
    return () => {
      current = false;
    };
  }, [open, appointment, presetPatientId, selectedDate]);

  const reset = () => {
    setPatientId("");
    setBookDay("");
    setTime("10:00");
    setAppointmentType("follow-up");
    setDurationMinutes("30");
    setCallLink("");
    setCallLinkChecked(false);
    setOverlapAcknowledged(false);
    setHasConflict(false);
    setConfirming(null);
    setFiledAgainst(null);
    setEvents([]);
  };

  const isVideoVisit = visitModality(appointmentType) === "video";
  const callLinkError = isVideoVisit ? callLinkProblem(callLink, ui) : null;

  const handleBook = async () => {
    if (!user) return;
    if (!patientName || (!appointment && !patient)) {
      toast.error(ui("Select a patient"));
      return;
    }
    if (callLinkError) {
      setCallLinkChecked(true);
      return;
    }
    const effectivePatientId = startedLock
      ? appointment?.patientId
      : patient?.id ?? presetPatientId ?? appointment?.patientId;

    let scheduledAt: Date;
    try {
      const day = /^\d{4}-\d{2}-\d{2}$/.test(bookDay) ? parseCalendarDate(bookDay) : null;
      if (!day) throw new RangeError('Invalid booking date');
      scheduledAt = clinicAppointmentTime(day, time);
    }
    catch { toast.error(ui('This clinic time is invalid or ambiguous because of a clock change. Choose another time.')); return; }

    setSaving(true);
    const schedule = {
      appointment_type: appointmentType,
      scheduled_at: scheduledAt.toISOString(),
      duration_minutes: Number(durationMinutes),
      overlap_override: overlapAcknowledged,
      last_event_reason: appointment ? "Rescheduled" : "Booked",
    };
    // An edit writes what the dialog changes and nothing else. It used to send
    // back the status it was opened with, which — if the visit had moved on in
    // the meantime — asked the database to put it back.
    const patientChanged = Boolean(appointment && !patientLocked && patient && patient.id !== appointment.patientId);
    // Only a video visit keeps a link. Left unchanged, it is not written, so a
    // screen that opened this without the link cannot erase it.
    const savedCallLink = isVideoVisit ? safeCallLink(callLink) : null;
    const callLinkChanged = savedCallLink !== (appointment?.callLink ?? null);
    const appointmentData = appointment
      ? {
          ...schedule,
          ...(callLinkChanged ? { call_link: savedCallLink } : {}),
          ...(patientChanged ? { patient_id: patient?.id ?? null, patient_name: patientName } : {}),
        }
      : {
          ...schedule,
          call_link: savedCallLink,
          physician_id: user.id,
          patient_id: effectivePatientId ?? null,
          patient_name: patientName,
          status: "scheduled",
        };

    const query = appointment
      ? supabase.from("appointments").update(appointmentData).eq("id", appointment.id).select().single()
      : supabase.from("appointments").insert(appointmentData).select().single();
    const { data, error } = await query;
    setSaving(false);

    if (error) {
      const refusal = classifyScheduleRefusal(error as ScheduleWriteFailure);
      if (refusal === "overlap") {
        setHasConflict(true);
      }
      toast.error(scheduleRefusalMessage(refusal, appointment ? "save" : "book", ui));
      if (refusalNeedsRefresh(refusal)) {
        // What this dialog shows is no longer what the visit is.
        reset();
        onOpenChange(false);
        onBooked();
      } else if (refusal === "other") {
        console.error(error);
      }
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

  /** Cancel or record a no-show: one confirmed status change. */
  const changeVisitStatus = async (status: "cancelled" | "no-show") => {
    if (!appointment) return;
    setSaving(true);
    const { error } = await supabase
      .from("appointments")
      .update({
        status,
        check_in_status: status,
        last_event_reason: status === "cancelled" ? "Cancelled" : "No show",
      })
      .eq("id", appointment.id);
    setSaving(false);
    if (error) {
      const refusal = classifyScheduleRefusal(error as ScheduleWriteFailure);
      toast.error(scheduleRefusalMessage(refusal, status === "cancelled" ? "cancel" : "no-show", ui));
      if (refusal === "other") console.error(error);
      setConfirming(null);
      if (refusalNeedsRefresh(refusal)) {
        reset();
        onOpenChange(false);
        onBooked();
      }
      return;
    }
    toast.success(
      status === "cancelled"
        ? ui('Cancelled appointment for {name}', { name: appointment.patientName })
        : ui('Recorded a no-show for {name}', { name: appointment.patientName }),
    );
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
            {ui(appointment ? 'Reschedule or cancel on {date}. Times use {timezone}.' : 'Book on {date}. Times use {timezone}.', { date: bookDay || format(selectedDate, 'yyyy-MM-dd'), timezone: CLINIC_TIME_ZONE })}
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
            <Select value={patientId} onValueChange={setPatientId} disabled={patientLocked}>
              <SelectTrigger id="book-patient" aria-describedby={startedLock ? "book-patient-locked" : undefined}>
                <SelectValue placeholder={ui("Choose a patient...")}>
                  {patientLocked ? patientName : undefined}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {patients.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.lastName}, {p.firstName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {startedLock && (
              <p id="book-patient-locked" className="text-xs text-muted-foreground">
                {ui("The patient cannot be changed once the visit has started or a note or recording is filed against it.")}
              </p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="book-date">{ui("Date")}</Label>
            <Input
              id="book-date"
              type="date"
              value={bookDay}
              onChange={(event) => {
                setBookDay(event.target.value);
                setHasConflict(false);
                setOverlapAcknowledged(false);
              }}
            />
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
                <SelectItem value="telehealth">{ui("Video visit")}</SelectItem>
                <SelectItem value="phone">{ui("Phone visit")}</SelectItem>
                <SelectItem value="annual-physical">{ui("Annual physical")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {isVideoVisit && (
            <div className="space-y-2">
              <Label htmlFor="book-call-link">{ui("Call link")}</Label>
              <Input
                id="book-call-link"
                type="url"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                value={callLink}
                onChange={(event) => setCallLink(event.target.value)}
                onBlur={() => setCallLinkChecked(true)}
                aria-invalid={callLinkChecked && callLinkError ? true : undefined}
                aria-describedby={callLinkChecked && callLinkError ? "book-call-link-help book-call-link-error" : "book-call-link-help"}
              />
              <p id="book-call-link-help" className="text-xs text-muted-foreground">
                {ui("Paste the meeting link from your video platform. Join call opens it from today’s visits. This app does not send it to the patient.")}
              </p>
              {callLinkChecked && callLinkError && (
                <p id="book-call-link-error" role="alert" className="text-xs text-destructive">{callLinkError}</p>
              )}
            </div>
          )}
          {appointment && events.length > 0 && (
            <div className="space-y-2">
              <Label>{ui("History")}</Label>
              <ul className="text-sm text-muted-foreground space-y-1 max-h-32 overflow-y-auto">
                {events.map((event) => (
                  <li key={event.id}>
                    {formatClinicTime(new Date(event.created_at), "MMM d, h:mm a")} · {event.event_type.replace(/_/g, " ")}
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

        {confirming && appointment ? (
          <DialogFooter className="flex-col gap-3 sm:flex-col sm:space-x-0">
            <div role="alertdialog" aria-labelledby="visit-confirm-title" className="space-y-1">
              <p id="visit-confirm-title" className="text-sm font-medium">
                {confirming === "cancel" ? ui("Cancel this appointment?") : ui("Record a no-show?")}
              </p>
              <p className="text-sm text-muted-foreground">
                {confirming === "cancel"
                  ? ui("The appointment for {name} will be marked cancelled and removed from the schedule.", { name: appointment.patientName })
                  : ui("The appointment for {name} will be marked as a no-show. This cannot be undone.", { name: appointment.patientName })}
              </p>
            </div>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="outline" onClick={() => setConfirming(null)} disabled={saving}>
                {ui("Keep appointment")}
              </Button>
              <Button
                variant="destructive"
                onClick={() => void changeVisitStatus(confirming === "cancel" ? "cancelled" : "no-show")}
                disabled={saving}
              >
                {confirming === "cancel" ? ui("Yes, cancel appointment") : ui("Record no-show")}
              </Button>
            </div>
          </DialogFooter>
        ) : (
          <DialogFooter>
            {appointment && canMarkNoShow(appointment, new Date()) && (
              <Button variant="outline" onClick={() => setConfirming("no-show")} disabled={saving}>{ui("No Show")}</Button>
            )}
            {appointment && canCancelVisit(appointment.status) && (
              <Button variant="destructive" onClick={() => setConfirming("cancel")} disabled={saving}>{ui("Cancel Appointment")}</Button>
            )}
            <Button variant="outline" onClick={() => onOpenChange(false)}>{ui("Close")}</Button>
            <Button
              onClick={() => void handleBook()}
              disabled={saving || !bookDay || (!patientId && !appointment?.patientId) || (hasConflict && !overlapAcknowledged)}
            >
              {appointment ? ui("Save Changes") : ui("Book Appointment")}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
