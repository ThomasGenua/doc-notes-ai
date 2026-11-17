import { useState, useEffect, useRef } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { ArrowLeft, Calendar as CalendarIcon, Save, Repeat, AlertTriangle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useAuditLog } from "@/hooks/useAuditLog";
import { format } from "date-fns";
import { useUiLanguage, useUiTranslation } from "@/hooks/useUiTranslation";
import { CLINIC_TIME_ZONE, clinicAppointmentTime, clinicDayRange, clinicToday, formatClinicTime, formatUiCalendarDate, formatUiClinicTime } from "@/lib/clinicTime";
import { enCA, frCA, es, ptBR, zhCN, ja, it } from "date-fns/locale";
import { classifyScheduleRefusal, refusalNeedsRefresh, scheduleRefusalMessage, type ScheduleWriteFailure } from '@/lib/scheduleDay';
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
  { value: 'phone', label: 'Phone' },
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
  return { value: time };
});

export function AppointmentFormView({ appointment, patients, onBack, isNew = true }: AppointmentFormViewProps) {
  const { user } = useAuth();
  const userId = user?.id;
  const ui = useUiTranslation(), language = useUiLanguage();
  const dateLocale = { en: enCA, fr: frCA, es, 'pt-BR': ptBR, 'zh-Hans': zhCN, ja, it }[language];
  const busy = useRef(false);
  const [conflictState, setConflictState] = useState<'checking' | 'ready' | 'error' | 'invalid'>('checking');
  const [conflictAttempt, setConflictAttempt] = useState(0);
  const { logAction } = useAuditLog();
  const [loading, setLoading] = useState(false);
  const [conflicts, setConflicts] = useState<ConflictingAppointment[]>([]);
  const [acknowledgeConflict, setAcknowledgeConflict] = useState(false);
  const [selectedDate, setSelectedDate] = useState<Date | undefined>(
    appointment?.scheduledAt ? clinicToday(appointment.scheduledAt) : undefined
  );
  const [selectedTime, setSelectedTime] = useState(
    appointment?.scheduledAt ? formatClinicTime(appointment.scheduledAt, 'HH:mm') : '09:00'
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

  // A changed date/time invalidates both the last check and its acknowledgement.
  useEffect(() => {
    let current = true;
    setConflicts([]); setAcknowledgeConflict(false); setConflictState('checking');
    if (!selectedDate || !userId) return;
    let proposedStart: Date;
    try { proposedStart = clinicAppointmentTime(selectedDate, selectedTime); }
    catch { setConflictState('invalid'); return; }
    const proposedEnd = new Date(proposedStart.getTime() + formData.durationMinutes * 60_000);
    const { start, end } = clinicDayRange(selectedDate);
    void (async () => {
      try {
        const { data, error } = await supabase.from('appointments')
          .select('id, patient_name, scheduled_at, duration_minutes, appointment_type')
          .eq('physician_id', userId)
          .gte('scheduled_at', new Date(start.getTime() - 24 * 60 * 60_000).toISOString())
          .lt('scheduled_at', end.toISOString()).neq('status', 'cancelled');
        if (!current) return;
        if (error || !data) { setConflictState('error'); return; }
        setConflicts(data.filter(a => a.id !== appointment?.id).filter(a => {
          const existingStart = new Date(a.scheduled_at);
          return proposedStart < new Date(existingStart.getTime() + a.duration_minutes * 60_000) && proposedEnd > existingStart;
        }).map(a => ({
          id: a.id, patientName: a.patient_name, type: a.appointment_type,
          startTime: new Date(a.scheduled_at),
          endTime: new Date(new Date(a.scheduled_at).getTime() + a.duration_minutes * 60_000),
        })));
        setConflictState('ready');
      } catch { if (current) setConflictState('error'); }
    })();
    return () => { current = false; };
  }, [selectedDate, selectedTime, formData.durationMinutes, userId, appointment?.id, conflictAttempt]);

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
    if (busy.current) return;
    if (!user || !selectedDate || !formData.patientName) {
      toast.error(ui('Please fill in all required fields'));
      return;
    }

    if (conflicts.length > 0 && !acknowledgeConflict) {
      toast.error(ui('Please acknowledge the scheduling conflict before proceeding'));
      return;
    }

    if (conflictState !== 'ready') { toast.error(ui('Wait for the schedule check before saving.')); return; }
    if (formData.isRecurring && recurrenceEndDate && format(recurrenceEndDate, 'yyyy-MM-dd') < format(selectedDate, 'yyyy-MM-dd')) {
      toast.error(ui('The repeat end date must be on or after the appointment date.'));
      return;
    }
    let scheduledAt: Date;
    try { scheduledAt = clinicAppointmentTime(selectedDate, selectedTime); }
    catch { toast.error(ui('This clinic time is invalid or ambiguous because of a clock change. Choose another time.')); return; }
    busy.current = true; setLoading(true);

    const appointmentData = {
      physician_id: user.id,
      patient_id: formData.patientId || null,
      patient_name: formData.patientName,
      appointment_type: formData.appointmentType,
      scheduled_at: scheduledAt.toISOString(),
      duration_minutes: formData.durationMinutes,
      notes: formData.notes || null,
      overlap_override: acknowledgeConflict,
      last_event_reason: isNew ? 'Booked' : 'Rescheduled',
      is_recurring: formData.isRecurring,
      recurrence_pattern: formData.isRecurring ? formData.recurrencePattern : null,
      recurrence_end_date: formData.isRecurring && recurrenceEndDate ? format(recurrenceEndDate, 'yyyy-MM-dd') : null,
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
        toast.success(ui('Appointment scheduled'));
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
        toast.success(ui('Appointment updated'));
      }
      onBack();
    } catch (error) {
      const refusal = classifyScheduleRefusal(error as ScheduleWriteFailure);
      toast.error(scheduleRefusalMessage(refusal, isNew ? 'book' : 'save', ui));
      if (refusal === 'overlap') setConflictAttempt(attempt => attempt + 1);
      if (refusalNeedsRefresh(refusal)) onBack();
    } finally {
      busy.current = false; setLoading(false);
    }
  };

  return (
    <div className="flex-1 overflow-auto">
      <div className="p-6 border-b border-border">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={onBack} disabled={loading} aria-label={ui('Back')}>
            <ArrowLeft className="w-5 h-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-semibold text-foreground">
              {isNew ? ui('New Appointment') : ui('Edit Appointment')}
            </h1>
            <p className="text-muted-foreground">{ui('Schedule a patient visit')}</p>
            <p className="text-sm text-muted-foreground">{ui('All appointment times use {zone}.', { zone: CLINIC_TIME_ZONE })}</p>
          </div>
        </div>
      </div>

      <div className="p-6 max-w-2xl space-y-4">
        {conflictState === 'checking' && selectedDate && <p role="status">{ui('Checking the schedule…')}</p>}
        {conflictState === 'error' && <div role="alert"><p>{ui('The schedule could not be checked. Select the date again to retry.')}</p><Button onClick={() => setConflictAttempt(attempt => attempt + 1)}>{ui('Retry')}</Button></div>}
        {conflictState === 'invalid' && <p role="alert">{ui('This clinic time is invalid or ambiguous because of a clock change. Choose another time.')}</p>}
        {/* Conflict Warning */}
        {conflicts.length > 0 && (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>{ui('Scheduling Conflict Detected')}</AlertTitle>
            <AlertDescription className="space-y-2">
              <p>{ui('This time slot overlaps with existing appointments:')}</p>
              <ul className="list-disc list-inside space-y-1">
                {conflicts.map((c) => (
                  <li key={c.id} className="text-sm">
                    <strong>{c.patientName}</strong> - {ui(appointmentTypes.find(type => type.value === c.type)?.label ?? 'Appointment')} ({formatUiClinicTime(c.startTime, language)} - {formatUiClinicTime(c.endTime, language)})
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
                  {ui('I acknowledge this conflict and want to proceed anyway')}
                </label>
              </div>
            </AlertDescription>
          </Alert>
        )}
        <Card>
          <CardContent className="p-6"><fieldset disabled={loading} className="space-y-6">
            {/* Patient Selection */}
            <div className="space-y-2">
              <Label>{ui('Patient')}</Label>
              {patients.length > 0 ? (
                <Select value={formData.patientId} onValueChange={handlePatientSelect}>
                  <SelectTrigger aria-label={ui('Patient')}>
                    <SelectValue placeholder={ui('Select a patient')} />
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
                  placeholder={ui('Patient name')}
                  value={formData.patientName}
                  onChange={(e) => setFormData({ ...formData, patientName: e.target.value })}
                />
              )}
            </div>

            {/* Date Selection */}
            <div className="space-y-2">
              <Label>{ui('Date')}</Label>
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
                    {selectedDate ? formatUiCalendarDate(selectedDate, language) : ui('Pick a date')}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar
                    mode="single"
                    today={clinicToday()}
                    defaultMonth={selectedDate ?? clinicToday()}
                    selected={selectedDate}
                    onSelect={setSelectedDate}
                    disabled={(date) => format(date, 'yyyy-MM-dd') < format(clinicToday(), 'yyyy-MM-dd')}
                    locale={dateLocale}
                    initialFocus
                    className="pointer-events-auto"
                  />
                </PopoverContent>
              </Popover>
            </div>

            {/* Time Selection */}
            <div className="space-y-2">
              <Label>{ui('Time')}</Label>
              <Select value={selectedTime} onValueChange={setSelectedTime}>
                <SelectTrigger aria-label={ui('Time')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(timeSlots.some(slot => slot.value === selectedTime) ? timeSlots : [...timeSlots, { value: selectedTime }]).map((slot) => (
                    <SelectItem key={slot.value} value={slot.value}>
                      {slot.value}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Appointment Type */}
            <div className="space-y-2">
              <Label>{ui('Appointment Type')}</Label>
              <Select 
                value={formData.appointmentType} 
                onValueChange={(value) => setFormData({ ...formData, appointmentType: value as Appointment['appointmentType'] })}
              >
                <SelectTrigger aria-label={ui('Appointment Type')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {appointmentTypes.map((type) => (
                    <SelectItem key={type.value} value={type.value}>
                      {ui(type.label)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Duration */}
            <div className="space-y-2">
              <Label>{ui('Duration')}</Label>
              <Select 
                value={formData.durationMinutes.toString()} 
                onValueChange={(value) => setFormData({ ...formData, durationMinutes: parseInt(value) })}
              >
                <SelectTrigger aria-label={ui('Duration')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {durations.map((duration) => (
                    <SelectItem key={duration.value} value={duration.value.toString()}>
                      {ui(duration.label)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Notes */}
            <div className="space-y-2">
              <Label>{ui('Notes (Optional)')}</Label>
              <Textarea aria-label={ui('Notes (Optional)')}
                placeholder={ui('Add any notes about this appointment...')}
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
                  <Label>{ui('Recurring Appointment')}</Label>
                </div>
                <Switch aria-label={ui('Recurring Appointment')}
                  checked={formData.isRecurring}
                  onCheckedChange={(checked) => setFormData({ ...formData, isRecurring: checked })}
                />
              </div>

              {formData.isRecurring && (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label>{ui('Recurrence Pattern')}</Label>
                    <Select
                      value={formData.recurrencePattern}
                      onValueChange={(value) => setFormData({ ...formData, recurrencePattern: value as NonNullable<Appointment['recurrencePattern']> })}
                    >
                      <SelectTrigger aria-label={ui('Recurrence Pattern')}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {recurrencePatterns.map((pattern) => (
                          <SelectItem key={pattern.value} value={pattern.value}>
                            {ui(pattern.label)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>{ui('End Date')}</Label>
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
                          {recurrenceEndDate ? formatUiCalendarDate(recurrenceEndDate, language) : ui('No end date')}
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-auto p-0" align="start">
                        <Calendar
                          mode="single"
                          today={clinicToday()}
                          defaultMonth={recurrenceEndDate ?? selectedDate ?? clinicToday()}
                          selected={recurrenceEndDate}
                          onSelect={setRecurrenceEndDate}
                          disabled={(date) => format(date, 'yyyy-MM-dd') < format(selectedDate ?? clinicToday(), 'yyyy-MM-dd')}
                          locale={dateLocale}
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
                {ui('Cancel')}
              </Button>
              <Button onClick={handleSave} disabled={loading || conflictState !== 'ready'} className="flex-1">
                <Save className="w-4 h-4 mr-2" />
                {isNew ? ui('Schedule') : ui('Save Changes')}
              </Button>
            </div>
          </fieldset></CardContent>
        </Card>
      </div>
    </div>
  );
}
