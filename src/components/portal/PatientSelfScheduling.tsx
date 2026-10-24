import { useState, useEffect } from "react";
import { Calendar as CalendarIcon, Clock, Check, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Calendar } from "@/components/ui/calendar";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { format, addDays, setHours, setMinutes, isAfter, isBefore, isSameDay } from "date-fns";

interface PatientSelfSchedulingProps {
  patientId: string;
  patientName: string;
}

const APPOINTMENT_TYPES = [
  { value: "follow-up", label: "Follow-up Visit", duration: 15 },
  { value: "new-patient", label: "New Patient Visit", duration: 30 },
  { value: "annual-physical", label: "Annual Physical", duration: 45 },
  { value: "urgent", label: "Urgent Visit", duration: 20 },
  { value: "telehealth", label: "Telehealth Visit", duration: 15 },
];

const TIME_SLOTS = [
  "09:00", "09:30", "10:00", "10:30", "11:00", "11:30",
  "13:00", "13:30", "14:00", "14:30", "15:00", "15:30", "16:00", "16:30",
];

export default function PatientSelfScheduling({ patientId, patientName }: PatientSelfSchedulingProps) {
  const { toast } = useToast();
  const [step, setStep] = useState(1);
  const [appointmentType, setAppointmentType] = useState("");
  const [selectedDate, setSelectedDate] = useState<Date | undefined>();
  const [selectedTime, setSelectedTime] = useState("");
  const [notes, setNotes] = useState("");
  const [bookedSlots, setBookedSlots] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [loadingSlots, setLoadingSlots] = useState(false);

  useEffect(() => {
    if (selectedDate) fetchBookedSlots(selectedDate);
  }, [selectedDate]);

  const fetchBookedSlots = async (date: Date) => {
    setLoadingSlots(true);
    const dayStart = new Date(date);
    dayStart.setHours(0, 0, 0, 0);
    const dayEnd = new Date(date);
    dayEnd.setHours(23, 59, 59, 999);

    // Through an RPC rather than the table: the portal's row policy shows a
    // patient only their own appointments, so reading the table here made
    // every slot look free and left the collision to the conflict trigger's
    // raw error after the fact. The function returns times for the patient's
    // own physician — no names, no reasons.
    const { data, error } = await supabase.rpc("portal_booked_slots", {
      p_from: dayStart.toISOString(),
      p_to: dayEnd.toISOString(),
    });
    if (error) {
      toast({ title: "Could not load availability", description: error.message, variant: "destructive" });
    }

    const taken = ((data || []) as { scheduled_at: string }[]).map(a => format(new Date(a.scheduled_at), "HH:mm"));
    setBookedSlots(taken);
    setLoadingSlots(false);
  };

  const availableSlots = TIME_SLOTS.filter(slot => !bookedSlots.includes(slot));

  const handleSubmit = async () => {
    if (!selectedDate || !selectedTime || !appointmentType) return;
    setSubmitting(true);

    const [hours, minutes] = selectedTime.split(":").map(Number);
    const scheduledAt = new Date(selectedDate);
    scheduledAt.setHours(hours, minutes, 0, 0);

    const typeInfo = APPOINTMENT_TYPES.find(t => t.value === appointmentType);

    // Find the physician_id for this patient
    const { data: patient } = await supabase
      .from("patients")
      .select("physician_id")
      .eq("id", patientId)
      .single();

    if (!patient) {
      toast({ title: "Error", description: "Could not find your physician.", variant: "destructive" });
      setSubmitting(false);
      return;
    }

    const { error } = await supabase.from("appointments").insert({
      physician_id: patient.physician_id,
      patient_id: patientId,
      patient_name: patientName,
      appointment_type: appointmentType,
      scheduled_at: scheduledAt.toISOString(),
      duration_minutes: typeInfo?.duration || 30,
      status: "scheduled",
      notes: notes || null,
    });

    if (error) {
      toast({ title: "Booking failed", description: error.message, variant: "destructive" });
    } else {
      setConfirmed(true);
      toast({ title: "Appointment booked!", description: `Scheduled for ${format(scheduledAt, "MMMM d, yyyy 'at' h:mm a")}` });
    }
    setSubmitting(false);
  };

  if (confirmed) {
    return (
      <div className="max-w-lg mx-auto text-center space-y-4 py-12">
        <div className="w-16 h-16 bg-success rounded-full flex items-center justify-center mx-auto">
          <Check className="w-8 h-8 text-success" />
        </div>
        <h2 className="text-2xl font-semibold text-foreground">Appointment Confirmed!</h2>
        <p className="text-muted-foreground">
          {APPOINTMENT_TYPES.find(t => t.value === appointmentType)?.label} on{" "}
          {selectedDate && format(selectedDate, "MMMM d, yyyy")} at {selectedTime}
        </p>
        <Button onClick={() => { setConfirmed(false); setStep(1); setAppointmentType(""); setSelectedDate(undefined); setSelectedTime(""); setNotes(""); }}>
          Book Another Appointment
        </Button>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div className="flex items-center gap-3 mb-6">
        <CalendarIcon className="w-6 h-6 text-primary" />
        <h2 className="text-xl font-semibold text-foreground">Schedule an Appointment</h2>
      </div>

      {/* Steps indicator */}
      <div className="flex items-center gap-2 mb-6">
        {[1, 2, 3].map(s => (
          <div key={s} className={`flex-1 h-2 rounded-full ${s <= step ? "bg-primary" : "bg-muted"}`} />
        ))}
      </div>

      {/* Step 1: Type */}
      {step === 1 && (
        <Card>
          <CardHeader>
            <CardTitle>Select Appointment Type</CardTitle>
            <CardDescription>Choose the type of visit you need</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {APPOINTMENT_TYPES.map(type => (
              <button
                key={type.value}
                onClick={() => { setAppointmentType(type.value); setStep(2); }}
                className={`w-full p-4 rounded-lg border text-left transition-all ${
                  appointmentType === type.value
                    ? "border-primary bg-primary/5"
                    : "border-border hover:border-primary/50"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-medium text-foreground">{type.label}</span>
                  <Badge variant="secondary">{type.duration} min</Badge>
                </div>
              </button>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Step 2: Date & Time */}
      {step === 2 && (
        <Card>
          <CardHeader>
            <CardTitle>Choose Date & Time</CardTitle>
            <CardDescription>Select an available slot</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Calendar
              mode="single"
              selected={selectedDate}
              onSelect={(d) => { setSelectedDate(d); setSelectedTime(""); }}
              disabled={(date) => isBefore(date, new Date()) || date.getDay() === 0 || date.getDay() === 6}
              className="rounded-md border mx-auto"
            />
            {selectedDate && (
              <div className="space-y-2">
                <Label>Available Times for {format(selectedDate, "MMMM d, yyyy")}</Label>
                {loadingSlots ? (
                  <div className="flex justify-center py-4">
                    <Loader2 className="w-5 h-5 animate-spin text-primary" />
                  </div>
                ) : availableSlots.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No available slots. Try another date.</p>
                ) : (
                  <div className="grid grid-cols-4 gap-2">
                    {availableSlots.map(slot => (
                      <Button
                        key={slot}
                        variant={selectedTime === slot ? "default" : "outline"}
                        size="sm"
                        onClick={() => setSelectedTime(slot)}
                        className="gap-1"
                      >
                        <Clock className="w-3 h-3" />
                        {slot}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            )}
            <div className="flex justify-between pt-4">
              <Button variant="outline" onClick={() => setStep(1)}>Back</Button>
              <Button onClick={() => setStep(3)} disabled={!selectedDate || !selectedTime}>Next</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Step 3: Review & Confirm */}
      {step === 3 && (
        <Card>
          <CardHeader>
            <CardTitle>Review & Confirm</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="bg-muted p-4 rounded-lg space-y-2">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Type:</span>
                <span className="font-medium text-foreground">{APPOINTMENT_TYPES.find(t => t.value === appointmentType)?.label}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Date:</span>
                <span className="font-medium text-foreground">{selectedDate && format(selectedDate, "MMMM d, yyyy")}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Time:</span>
                <span className="font-medium text-foreground">{selectedTime}</span>
              </div>
            </div>
            <div className="space-y-2">
              <Label>Additional Notes (optional)</Label>
              <Textarea value={notes} onChange={e => setNotes(e.target.value)} placeholder="Reason for visit or special requests..." />
            </div>
            <div className="flex justify-between pt-4">
              <Button variant="outline" onClick={() => setStep(2)}>Back</Button>
              <Button variant="default" onClick={handleSubmit} disabled={submitting}>
                {submitting ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Check className="w-4 h-4 mr-2" />}
                Confirm Booking
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
