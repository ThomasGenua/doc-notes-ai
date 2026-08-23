import { useState } from "react";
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
import { Calendar as CalendarIcon } from "lucide-react";
import { format, setHours, setMinutes } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useAuditLog } from "@/hooks/useAuditLog";
import { Patient } from "@/types/medical";
import { toast } from "sonner";

interface BookAppointmentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  patients: Patient[];
  selectedDate: Date;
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
  onBooked,
}: BookAppointmentDialogProps) {
  const { user } = useAuth();
  const { logAction } = useAuditLog();
  const [patientId, setPatientId] = useState("");
  const [time, setTime] = useState("10:00");
  const [saving, setSaving] = useState(false);

  const patient = patients.find((p) => p.id === patientId);
  const patientName = patient ? `${patient.firstName} ${patient.lastName}` : "";

  const reset = () => {
    setPatientId("");
    setTime("10:00");
  };

  const handleBook = async () => {
    if (!user) return;
    if (!patient || !patientName) {
      toast.error("Select a patient");
      return;
    }

    const [hours, minutes] = time.split(":").map(Number);
    const scheduledAt = new Date(selectedDate);
    scheduledAt.setHours(hours, minutes, 0, 0);

    setSaving(true);
    const appointmentData = {
      physician_id: user.id,
      patient_id: patient.id,
      patient_name: patientName,
      appointment_type: "follow-up",
      scheduled_at: scheduledAt.toISOString(),
      duration_minutes: 30,
      status: "scheduled",
    };

    const { data, error } = await supabase.from("appointments").insert(appointmentData).select().single();
    setSaving(false);

    if (error) {
      toast.error("Failed to book appointment");
      console.error(error);
      return;
    }

    await logAction({
      action: "create",
      tableName: "appointments",
      recordId: data?.id,
      patientId: patient.id,
      patientName,
      newValues: appointmentData,
    });

    toast.success(`Booked ${patientName} at ${format(scheduledAt, "h:mm a")}`);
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
            New Appointment
          </DialogTitle>
          <DialogDescription>
            Book onto {format(selectedDate, "EEEE, MMMM d, yyyy")}. Thirty minutes, follow-up.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="space-y-2">
            <Label htmlFor="book-patient">Patient</Label>
            <Select value={patientId} onValueChange={setPatientId}>
              <SelectTrigger id="book-patient">
                <SelectValue placeholder="Choose a patient..." />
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
          <div className="space-y-2">
            <Label htmlFor="book-time">Time</Label>
            <Select value={time} onValueChange={setTime}>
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
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void handleBook()} disabled={saving || !patientId}>
            Book Appointment
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
