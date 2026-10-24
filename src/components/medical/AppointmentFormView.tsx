import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { ArrowLeft, Calendar as CalendarIcon, Clock, Save, Repeat, AlertTriangle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useAuditLog } from "@/hooks/useAuditLog";
import { format, isSameDay } from "date-fns";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { Appointment, Patient } from "@/types/medical";

interface AppointmentFormViewProps {
  appointment?: Appointment | null;
  patients: Patient[];
  onBack: () => void;
  isNew?: boolean;
}

interface ConflictingAppointment {
  id: string;
  patientName: string;
  startTime: Date;
  endTime: Date;
  type: string;
}

const appointmentTypes = [
  { value: 'new-patient', label: 'New Patient' },
  { value: 'follow-up', label: 'Follow-up' },
  { value: 'urgent', label: 'Urgent' },
  { value: 'telehealth', label: 'Telehealth' },
  { value: 'annual-physical', label: 'Annual Physical' },
];

const durations = [
  { value: 15, label: '15 minutes' },
  { value: 30, label: '30 minutes' },
  { value: 45, label: '45 minutes' },
  { value: 60, label: '1 hour' },
  { value: 90, label: '1.5 hours' },
];

const recurrencePatterns = [
  { value: 'weekly', label: 'Weekly' },
  { value: 'biweekly', label: 'Every 2 weeks' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'quarterly', label: 'Quarterly' },
  { value: 'annual', label: 'Annual' },
];

const timeSlots = Array.from({ length: 20 }, (_, i) => {
  const hour = Math.floor(i / 2) + 8; // Start at 8 AM
  const minute = (i % 2) * 30;
  const time = `${hour.toString().padStart(2, '0')}:${minute.toString().padStart(2, '0')}`;
  const label = format(new Date(2000, 0, 1, hour, minute), 'h:mm a');
  return { value: time, label };
});

export function AppointmentFormView({ appointment, patients, onBack, isNew = true }: AppointmentFormViewProps) {
  const { user } = useAuth();
  const { logAction } = useAuditLog();
  const [loading, setLoading] = useState(false);
  const [conflicts, setConflicts] = useState<ConflictingAppointment[]>([]);
  const [acknowledgeConflict, setAcknowledgeConflict] = useState(false);
  const [selectedDate, setSelectedDate] = useState<Date | undefined>(
    appointment?.scheduledAt || undefined
  );
  const [selectedTime, setSelectedTime] = useState(
    appointment?.scheduledAt ? format(appointment.scheduledAt, 'HH:mm') : '09:00'
  );
  const [recurrenceEndDate, setRecurrenceEndDate] = useState<Date | undefined>(
    appointment?.recurrenceEndDate || undefined
  );
  const [formData, setFormData] = useState({
    patientId: appointment?.patientId || '',
    patientName: appointment?.patientName || '',
    appointmentType: appointment?.appointmentType || 'follow-up',
    durationMinutes: appointment?.durationMinutes || 30,
    notes: appointment?.notes || '',
    isRecurring: appointment?.isRecurring || false,
    recurrencePattern: appointment?.recurrencePattern || 'weekly',
  });

  // Check for conflicts when date, time, or duration changes
  useEffect(() => {
    if (selectedDate && user) {
      checkForConflicts();
    }
  }, [selectedDate, selectedTime, formData.durationMinutes, user]);

  const checkForConflicts = async () => {
    if (!user || !selectedDate) return;

    const [hours, minutes] = selectedTime.split(':').map(Number);
    const proposedStart = new Date(selectedDate);
    proposedStart.setHours(hours, minutes, 0, 0);
    const proposedEnd = new Date(proposedStart.getTime() + formData.durationMinutes * 60000);

    // Fetch all appointments for the selected date
    const dayStart = new Date(selectedDate);
    dayStart.setHours(0, 0, 0, 0);
    const dayEnd = new Date(selectedDate);
    dayEnd.setHours(23, 59, 59, 999);

    const { data } = await supabase
      .from('appointments')
      .select('id, patient_name, scheduled_at, duration_minutes, appointment_type')
      .eq('physician_id', user.id)
      .gte('scheduled_at', dayStart.toISOString())
      .lte('scheduled_at', dayEnd.toISOString())
      .neq('status', 'cancelled');

    if (data) {
      const conflicting = data
        .filter(a => appointment?.id ? a.id !== appointment.id : true) // Exclude current appointment when editing
        .filter(a => {
          const existingStart = new Date(a.scheduled_at);
          const existingEnd = new Date(existingStart.getTime() + a.duration_minutes * 60000);
          
          // Check for overlap
          return (proposedStart < existingEnd && proposedEnd > existingStart);
        })
        .map(a => ({
          id: a.id,
          patientName: a.patient_name,
          startTime: new Date(a.scheduled_at),
          endTime: new Date(new Date(a.scheduled_at).getTime() + a.duration_minutes * 60000),
          type: a.appointment_type,
        }));

      setConflicts(conflicting);
      if (conflicting.length === 0) {
        setAcknowledgeConflict(false);
      }
    }
  };

  const handlePatientSelect = (patientId: string) => {
    const patient = patients.find(p => p.id === patientId);
    if (patient) {
      setFormData({
        ...formData,
        patientId,
        patientName: `${patient.firstName} ${patient.lastName}`,
      });
    }
  };

  const handleSave = async () => {
    if (!user || !selectedDate || !formData.patientName) {
      toast.error('Please fill in all required fields');
      return;
    }

    if (conflicts.length > 0 && !acknowledgeConflict) {
      toast.error('Please acknowledge the scheduling conflict before proceeding');
      return;
    }

    setLoading(true);

    const [hours, minutes] = selectedTime.split(':').map(Number);
    const scheduledAt = new Date(selectedDate);
    scheduledAt.setHours(hours, minutes, 0, 0);

    const appointmentData = {
      physician_id: user.id,
      patient_id: formData.patientId || null,
      patient_name: formData.patientName,
      appointment_type: formData.appointmentType,
      scheduled_at: scheduledAt.toISOString(),
      duration_minutes: formData.durationMinutes,
      notes: formData.notes || null,
      is_recurring: formData.isRecurring,
      recurrence_pattern: formData.isRecurring ? formData.recurrencePattern : null,
      recurrence_end_date: formData.isRecurring && recurrenceEndDate ? recurrenceEndDate.toISOString().split('T')[0] : null,
    };

    try {
      if (isNew) {
        const { data, error } = await supabase.from('appointments').insert(appointmentData).select().single();
        if (error || !data) throw error ?? new Error('Appointment not saved');
        await logAction({
          action: 'create',
          tableName: 'appointments',
          recordId: data.id,
          patientId: formData.patientId || undefined,
          patientName: formData.patientName,
          newValues: appointmentData,
        });
        toast.success('Appointment scheduled');
      } else if (appointment) {
        const { error } = await supabase.from('appointments').update(appointmentData).eq('id', appointment.id);
        if (error) throw error;
        await logAction({
          action: 'update',
          tableName: 'appointments',
          recordId: appointment.id,
          patientId: formData.patientId || undefined,
          patientName: formData.patientName,
          newValues: appointmentData,
        });
        toast.success('Appointment updated');
      }
      onBack();
    } catch (error) {
      toast.error('Failed to save appointment');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex-1 overflow-auto">
      <div className="p-6 border-b border-border">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={onBack}>
            <ArrowLeft className="w-5 h-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-semibold text-foreground">
              {isNew ? 'New Appointment' : 'Edit Appointment'}
            </h1>
            <p className="text-muted-foreground">Schedule a patient visit</p>
          </div>
        </div>
      </div>

      <div className="p-6 max-w-2xl space-y-4">
        {/* Conflict Warning */}
        {conflicts.length > 0 && (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>Scheduling Conflict Detected</AlertTitle>
            <AlertDescription className="space-y-2">
              <p>This time slot overlaps with existing appointments:</p>
              <ul className="list-disc list-inside space-y-1">
                {conflicts.map((c) => (
                  <li key={c.id} className="text-sm">
                    <strong>{c.patientName}</strong> - {c.type.replace('-', ' ')} ({format(c.startTime, 'h:mm a')} - {format(c.endTime, 'h:mm a')})
                  </li>
                ))}
              </ul>
              <div className="flex items-center gap-2 mt-3 pt-3 border-t border-destructive/20">
                <input
                  type="checkbox"
                  id="acknowledge-conflict"
                  checked={acknowledgeConflict}
                  onChange={(e) => setAcknowledgeConflict(e.target.checked)}
                  className="rounded border-destructive"
                />
                <label htmlFor="acknowledge-conflict" className="text-sm cursor-pointer">
                  I acknowledge this conflict and want to proceed anyway
                </label>
              </div>
            </AlertDescription>
          </Alert>
        )}
        <Card>
          <CardContent className="p-6 space-y-6">
            {/* Patient Selection */}
            <div className="space-y-2">
              <Label>Patient</Label>
              {patients.length > 0 ? (
                <Select value={formData.patientId} onValueChange={handlePatientSelect}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select a patient" />
                  </SelectTrigger>
                  <SelectContent>
                    {patients.map((patient) => (
                      <SelectItem key={patient.id} value={patient.id}>
                        {patient.firstName} {patient.lastName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Input
                  placeholder="Patient name"
                  value={formData.patientName}
                  onChange={(e) => setFormData({ ...formData, patientName: e.target.value })}
                />
              )}
            </div>

            {/* Date Selection */}
            <div className="space-y-2">
              <Label>Date</Label>
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    className={cn(
                      "w-full justify-start text-left font-normal",
                      !selectedDate && "text-muted-foreground"
                    )}
                  >
                    <CalendarIcon className="mr-2 h-4 w-4" />
                    {selectedDate ? format(selectedDate, "PPP") : "Pick a date"}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar
                    mode="single"
                    selected={selectedDate}
                    onSelect={setSelectedDate}
                    disabled={(date) => date < new Date()}
                    initialFocus
                    className="pointer-events-auto"
                  />
                </PopoverContent>
              </Popover>
            </div>

            {/* Time Selection */}
            <div className="space-y-2">
              <Label>Time</Label>
              <Select value={selectedTime} onValueChange={setSelectedTime}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {timeSlots.map((slot) => (
                    <SelectItem key={slot.value} value={slot.value}>
                      {slot.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Appointment Type */}
            <div className="space-y-2">
              <Label>Appointment Type</Label>
              <Select 
                value={formData.appointmentType} 
                onValueChange={(value) => setFormData({ ...formData, appointmentType: value as any })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {appointmentTypes.map((type) => (
                    <SelectItem key={type.value} value={type.value}>
                      {type.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Duration */}
            <div className="space-y-2">
              <Label>Duration</Label>
              <Select 
                value={formData.durationMinutes.toString()} 
                onValueChange={(value) => setFormData({ ...formData, durationMinutes: parseInt(value) })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {durations.map((duration) => (
                    <SelectItem key={duration.value} value={duration.value.toString()}>
                      {duration.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Notes */}
            <div className="space-y-2">
              <Label>Notes (Optional)</Label>
              <Textarea
                placeholder="Add any notes about this appointment..."
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                rows={3}
              />
            </div>

            {/* Recurring */}
            <div className="space-y-4 pt-4 border-t border-border">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Repeat className="w-4 h-4 text-muted-foreground" />
                  <Label>Recurring Appointment</Label>
                </div>
                <Switch
                  checked={formData.isRecurring}
                  onCheckedChange={(checked) => setFormData({ ...formData, isRecurring: checked })}
                />
              </div>

              {formData.isRecurring && (
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Recurrence Pattern</Label>
                    <Select
                      value={formData.recurrencePattern}
                      onValueChange={(value: any) => setFormData({ ...formData, recurrencePattern: value })}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {recurrencePatterns.map((pattern) => (
                          <SelectItem key={pattern.value} value={pattern.value}>
                            {pattern.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>End Date</Label>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button
                          variant="outline"
                          className={cn(
                            "w-full justify-start text-left font-normal",
                            !recurrenceEndDate && "text-muted-foreground"
                          )}
                        >
                          <CalendarIcon className="mr-2 h-4 w-4" />
                          {recurrenceEndDate ? format(recurrenceEndDate, "PPP") : "No end date"}
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-auto p-0" align="start">
                        <Calendar
                          mode="single"
                          selected={recurrenceEndDate}
                          onSelect={setRecurrenceEndDate}
                          disabled={(date) => date < new Date()}
                          initialFocus
                          className="pointer-events-auto"
                        />
                      </PopoverContent>
                    </Popover>
                  </div>
                </div>
              )}
            </div>

            {/* Actions */}
            <div className="flex gap-3 pt-4">
              <Button variant="outline" onClick={onBack} className="flex-1">
                Cancel
              </Button>
              <Button onClick={handleSave} disabled={loading} className="flex-1">
                <Save className="w-4 h-4 mr-2" />
                {isNew ? 'Schedule' : 'Save Changes'}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
