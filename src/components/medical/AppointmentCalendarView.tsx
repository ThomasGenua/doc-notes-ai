import { useState, useEffect, useRef, useCallback } from 'react';
import { canStartEncounter } from '@/lib/appointmentStatus';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { 
  ChevronLeft, 
  ChevronRight, 
  Plus, 
  Calendar as CalendarIcon,
  Video,
  User,
  AlertCircle,
  Clock
} from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { 
  format, 
  startOfMonth, 
  endOfMonth, 
  startOfWeek, 
  endOfWeek, 
  addMonths, 
  subMonths,
  addDays,
  isSameMonth,
  isSameDay
} from 'date-fns';
import { Appointment } from '@/types/medical';
import { CLINIC_TIME_ZONE, clinicDayRange, clinicToday, formatClinicTime, formatUiClinicTime, formatUiCalendarDate, formatUiCalendarMonth, uiWeekdays } from '@/lib/clinicTime';
import { parseCalendarDate } from '@/lib/calendarDate';
import { useUiLanguage, useUiTranslation } from '@/hooks/useUiTranslation';
import { cn } from '@/lib/utils';
import { AppointmentImportButton } from './AppointmentImportDialog';

interface AppointmentCalendarViewProps {
  onNewAppointment: () => void;
  onSelectAppointment: (appointment: Appointment) => void;
  onOpenPatient?: (patientId: string) => void;
  onStartConsultation?: (appointment: Appointment) => Promise<boolean>;
}

export function AppointmentCalendarView({ onNewAppointment, onSelectAppointment, onOpenPatient, onStartConsultation }: AppointmentCalendarViewProps) {
  const { user } = useAuth();
  const ui = useUiTranslation(), language = useUiLanguage();
  const userId = user?.id;
  const [currentMonth, setCurrentMonth] = useState(clinicToday);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [starting, setStarting] = useState<string | null>(null);
  const sequence = useRef(0);
  const detailsRef = useRef<HTMLDivElement>(null);
  const selectDay = (day: Date) => {
    setSelectedDate(day);
    // Below lg the day's appointments sit under the month grid, off screen on a phone.
    if (typeof window !== 'undefined' && window.matchMedia?.('(max-width: 1023px)').matches) {
      requestAnimationFrame(() => detailsRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
    }
  };

  const fetchMonthAppointments = useCallback(async () => {
    if (!userId) return;
    const request = ++sequence.current;
    setLoading(true); setLoadError(false); setAppointments([]);
    
    const start = startOfWeek(startOfMonth(currentMonth), { weekStartsOn: 0 });
    const end = endOfWeek(endOfMonth(currentMonth), { weekStartsOn: 0 });

    const { data, error } = await supabase
      .from('appointments')
      .select('*')
      .eq('physician_id', userId)
      .gte('scheduled_at', clinicDayRange(start).start.toISOString())
      .lt('scheduled_at', clinicDayRange(end).end.toISOString())
      .order('scheduled_at', { ascending: true });

    if (request !== sequence.current) return;
    setLoading(false); setLoadError(Boolean(error));
    if (data && !error) {
      setAppointments(data.map(a => ({
        id: a.id,
        patientId: a.patient_id || undefined,
        patientName: a.patient_name,
        appointmentType: a.appointment_type as Appointment['appointmentType'],
        scheduledAt: new Date(a.scheduled_at),
        durationMinutes: a.duration_minutes,
        status: a.status as Appointment['status'],
        notes: a.notes || undefined,
        isRecurring: a.is_recurring || false,
        recurrencePattern: a.recurrence_pattern as Appointment['recurrencePattern'],
        recurrenceEndDate: a.recurrence_end_date ? parseCalendarDate(a.recurrence_end_date) ?? undefined : undefined,
        callLink: a.call_link ?? undefined,
        createdAt: new Date(a.created_at),
        updatedAt: new Date(a.updated_at),
      })));
    }
  }, [userId, currentMonth]);

  useEffect(() => {
    setAppointments([]);
    if (userId) void fetchMonthAppointments();
    else { setLoading(false); setLoadError(false); }
    return () => { sequence.current += 1; };
  }, [userId, fetchMonthAppointments]);

  const getTypeColor = (type: Appointment['appointmentType']) => {
    switch (type) {
      case 'new-patient': return 'bg-info';
      case 'follow-up': return 'bg-success';
      case 'urgent': return 'bg-destructive';
      case 'telehealth': return 'bg-info';
      case 'annual-physical': return 'bg-warning';
      default: return 'bg-primary';
    }
  };

  const getTypeIcon = (type: Appointment['appointmentType']) => {
    switch (type) {
      case 'telehealth': return Video;
      case 'urgent': return AlertCircle;
      case 'new-patient': return User;
      default: return CalendarIcon;
    }
  };

  const getDaysInMonth = () => {
    const start = startOfWeek(startOfMonth(currentMonth), { weekStartsOn: 0 });
    const end = endOfWeek(endOfMonth(currentMonth), { weekStartsOn: 0 });
    const days: Date[] = [];
    let day = start;
    while (day <= end) {
      days.push(day);
      day = addDays(day, 1);
    }
    return days;
  };

  const getAppointmentsForDay = (date: Date) => {
    return appointments.filter(a => formatClinicTime(a.scheduledAt, 'yyyy-MM-dd') === format(date, 'yyyy-MM-dd'));
  };

  const selectedDayAppointments = selectedDate 
    ? getAppointmentsForDay(selectedDate) 
    : [];

  return (
    <div className="flex-1 overflow-y-auto lg:overflow-hidden flex flex-col p-4 sm:p-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-6">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">{ui('Calendar')}</h1>
          <p className="text-muted-foreground">{ui('View and manage appointments')}</p>
          <p className="text-sm text-muted-foreground">{ui('All appointment times use {zone}.', { zone: CLINIC_TIME_ZONE })}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <AppointmentImportButton onImported={() => void fetchMonthAppointments()} />
          <Button onClick={onNewAppointment}>
            <Plus className="w-4 h-4 mr-2" />
            {ui('New Appointment')}
          </Button>
        </div>
      </div>

      {loading && <p role="status" className="mb-4">{ui('Loading appointments…')}</p>}
      {loadError && <div role="alert" className="mb-4">{ui('Appointments could not be loaded.')} <Button variant="link" onClick={() => void fetchMonthAppointments()}>{ui('Retry schedule')}</Button></div>}
      <div aria-busy={loading} className="flex flex-col lg:flex-row gap-6 flex-1 lg:overflow-hidden">
        {/* Calendar Grid */}
        <Card className="lg:flex-1 min-w-0">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <Button variant="ghost" size="icon" onClick={() => setCurrentMonth(subMonths(currentMonth, 1))} aria-label={ui('Previous month')}>
                <ChevronLeft className="w-5 h-5" />
              </Button>
              <CardTitle className="text-lg">{formatUiCalendarMonth(currentMonth, language)}</CardTitle>
              <Button variant="ghost" size="icon" onClick={() => setCurrentMonth(addMonths(currentMonth, 1))} aria-label={ui('Next month')}>
                <ChevronRight className="w-5 h-5" />
              </Button>
            </div>
          </CardHeader>
          <CardContent className="p-2 sm:p-4">
            {/* Day headers */}
            <div className="grid grid-cols-7 gap-1 mb-2">
              {uiWeekdays(language).map(day => (
                <div key={day} className="text-center text-xs font-medium text-muted-foreground py-2">
                  {day}
                </div>
              ))}
            </div>

            {/* Calendar days */}
            <div className="grid grid-cols-7 gap-1">
              {getDaysInMonth().map((day, index) => {
                const dayAppointments = getAppointmentsForDay(day);
                const isCurrentMonth = isSameMonth(day, currentMonth);
                const isSelected = selectedDate && isSameDay(day, selectedDate);
                const today = isSameDay(day, clinicToday());

                return (
                  <button
                    key={index}
                    type="button"
                    onClick={() => selectDay(day)}
                    aria-pressed={Boolean(isSelected)}
                    aria-current={today ? 'date' : undefined}
                    className={cn(
                      "min-h-[56px] sm:min-h-[80px] min-w-0 p-1 rounded-lg text-left transition-all border",
                      isCurrentMonth ? "bg-card" : "bg-muted/30",
                      isSelected ? "ring-2 ring-primary border-primary" : "border-transparent hover:border-border",
                      today && "bg-primary/5"
                    )}
                  >
                    <span className="sr-only">{formatUiCalendarMonth(day, language)}</span>{' '}
                    <span className={cn(
                      "text-sm font-medium block mb-1",
                      // A day number is real text a clinician reads, so no alpha on it: /50
                      // measured 2.04:1 against the bg-muted/30 cell, where AA needs 4.5:1.
                      // Full strength is 5.3:1. e2e/accessibility.spec.ts holds this.
                      !isCurrentMonth && "text-muted-foreground",
                      today && "text-primary"
                    )}>
                      {format(day, 'd')}
                    </span>
                    <div className="space-y-0.5">
                      {dayAppointments.slice(0, 3).map((appt, i) => (
                        <div 
                          key={i} 
                          className={cn(
                            "text-xs px-1 py-0.5 rounded truncate text-primary-foreground",
                            getTypeColor(appt.appointmentType)
                          )}
                        >
                          {formatClinicTime(appt.scheduledAt, 'HH:mm')}
                        </div>
                      ))}
                      {dayAppointments.length > 3 && (
                        <div className="text-xs text-muted-foreground px-1">
                          {ui('+{count} more', { count: dayAppointments.length - 3 })}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Legend */}
            <div className="flex gap-4 mt-4 pt-4 border-t border-border flex-wrap">
              <div className="flex items-center gap-2">
                <div className="w-3 h-3 rounded bg-info" />
                <span className="text-xs text-muted-foreground">{ui('New Patient')}</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-3 h-3 rounded bg-success" />
                <span className="text-xs text-muted-foreground">{ui('Follow-up')}</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-3 h-3 rounded bg-destructive" />
                <span className="text-xs text-muted-foreground">{ui('Urgent')}</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-3 h-3 rounded bg-info" />
                <span className="text-xs text-muted-foreground">{ui('Telehealth')}</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-3 h-3 rounded bg-warning" />
                <span className="text-xs text-muted-foreground">{ui('Physical')}</span>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Selected Day Details */}
        <Card ref={detailsRef} className="w-full lg:w-80 lg:shrink-0 flex flex-col">
          <CardHeader>
            <CardTitle className="text-lg">
              {selectedDate ? formatUiCalendarDate(selectedDate, language) : ui('Select a day')}
            </CardTitle>
          </CardHeader>
          <CardContent className="flex-1 overflow-y-auto">
            {selectedDate ? (
              selectedDayAppointments.length > 0 ? (
                <div className="space-y-3">
                  {selectedDayAppointments.map((appt) => {
                    const TypeIcon = getTypeIcon(appt.appointmentType);
                    return (
                      <div
                        key={appt.id}
                        className="w-full p-3 rounded-lg border border-border hover:border-primary/30 hover:shadow-sm transition-all text-left"
                      >
                        <button type="button" className="w-full text-left" onClick={() => onSelectAppointment(appt)} aria-label={ui('Edit appointment for {patient}', { patient: appt.patientName })}>
                        <div className="flex items-center gap-3">
                          <div className={cn(
                            "w-10 h-10 rounded-lg flex items-center justify-center text-primary-foreground",
                            getTypeColor(appt.appointmentType)
                          )}>
                            <TypeIcon className="w-5 h-5" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="font-medium text-foreground truncate">{appt.patientName}</p>
                            <div className="flex items-center gap-2 text-sm text-muted-foreground">
                              <Clock className="w-3 h-3" />
                              {formatUiClinicTime(appt.scheduledAt, language)}
                              <span>•</span>
                              <span>{ui('{minutes} min', { minutes: appt.durationMinutes })}</span>
                            </div>
                          </div>
                        </div>
                        <Badge 
                          variant="outline" 
                          className={cn(
                            "mt-2 capitalize",
                            appt.status === 'confirmed' && "border-success text-success",
                            appt.status === 'cancelled' && "border-destructive text-destructive"
                          )}
                        >
                          {ui(({ scheduled: 'Scheduled', confirmed: 'Confirmed', 'checked-in': 'Checked in', 'in-room': 'In room', 'with-provider': 'With provider', checkout: 'Checkout', completed: 'Completed', cancelled: 'Cancelled', 'no-show': 'No-show' })[appt.status])}
                        </Badge>
                        </button>
                        <div className="mt-3 flex flex-wrap gap-2">
                          {appt.patientId && onOpenPatient && <Button size="sm" variant="outline" onClick={() => onOpenPatient(appt.patientId!)}>{ui('Open patient')}</Button>}
                          {appt.patientId && onStartConsultation && canStartEncounter(appt.status) && <Button size="sm" disabled={starting !== null} onClick={async () => {
                            setStarting(appt.id);
                            try { await onStartConsultation(appt); } finally { setStarting(null); }
                          }}>{starting === appt.id ? ui('Opening consultation…') : ui('Start consultation')}</Button>}
                          {!appt.patientId && <p className="text-xs text-muted-foreground">{ui('Edit this appointment to link a patient before starting a consultation.')}</p>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="text-center py-8 text-muted-foreground">
                  <CalendarIcon className="w-12 h-12 mx-auto mb-3 opacity-30" />
                  <p>{ui('No appointments')}</p>
                  <Button variant="link" size="sm" onClick={onNewAppointment}>
                    {ui('Schedule one')}
                  </Button>
                </div>
              )
            ) : (
              <div className="text-center py-8 text-muted-foreground">
                <CalendarIcon className="w-12 h-12 mx-auto mb-3 opacity-30" />
                <p>{ui('Click a day to view appointments')}</p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
