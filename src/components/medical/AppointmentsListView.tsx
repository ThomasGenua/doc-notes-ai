import { useEffect, useState } from "react";
import { parseCalendarDate } from '@/lib/calendarDate';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { 
  Calendar, 
  Plus, 
  Clock, 
  User,
  Phone,
  Video,
  AlertCircle,
  CheckCircle,
  XCircle,
  ChevronLeft,
  ChevronRight,
  Repeat,
  Download,
  UserCheck,
  Sparkles
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useAuditLog } from "@/hooks/useAuditLog";
import { format, startOfWeek, endOfWeek, addWeeks, subWeeks, isSameDay, parseISO } from "date-fns";
import { Appointment } from "@/types/medical";
import { cn } from "@/lib/utils";
import { exportAppointmentsToICS } from "@/utils/exportUtils";
import { CheckInDialog } from "./CheckInDialog";
import { PreChartBriefDialog } from "./PreChartBriefDialog";
import { toast } from "sonner";
import { useUiTranslation } from "@/hooks/useUiTranslation";

interface AppointmentsListViewProps {
  onNewAppointment: () => void;
  onSelectAppointment: (appointment: Appointment) => void;
  /** Opens a clinical note the pre-visit brief points at. */
  onOpenNote?: (noteId: string) => void;
}

export function AppointmentsListView({ onNewAppointment, onSelectAppointment, onOpenNote }: AppointmentsListViewProps) {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const { logAction } = useAuditLog();
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [currentWeek, setCurrentWeek] = useState(new Date());
  const [selectedDate, setSelectedDate] = useState<Date | null>(new Date());
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [checkInAppointment, setCheckInAppointment] = useState<Appointment | null>(null);
  const [briefAppointment, setBriefAppointment] = useState<Appointment | null>(null);

  useEffect(() => {
    if (user) {
      fetchAppointments();
    }
  }, [user, currentWeek]);

  const fetchAppointments = async () => {
    if (!user) return;

    const weekStart = startOfWeek(currentWeek, { weekStartsOn: 1 });
    const weekEnd = endOfWeek(currentWeek, { weekStartsOn: 1 });

    const { data } = await supabase
      .from('appointments')
      .select('*')
      .eq('physician_id', user.id)
      .gte('scheduled_at', weekStart.toISOString())
      .lte('scheduled_at', weekEnd.toISOString())
      .order('scheduled_at', { ascending: true });

    if (data) {
      setAppointments(data.map(a => ({
        id: a.id,
        patientId: a.patient_id || undefined,
        patientName: a.patient_name,
        appointmentType: a.appointment_type as Appointment['appointmentType'],
        scheduledAt: new Date(a.scheduled_at),
        durationMinutes: a.duration_minutes,
        status: a.status as Appointment['status'],
        notes: a.notes || undefined,
        isRecurring: (a as any).is_recurring || false,
        recurrencePattern: (a as any).recurrence_pattern || undefined,
        recurrenceEndDate: a.recurrence_end_date ? parseCalendarDate(a.recurrence_end_date) ?? undefined : undefined,
        parentAppointmentId: (a as any).parent_appointment_id || undefined,
        createdAt: new Date(a.created_at),
        updatedAt: new Date(a.updated_at),
      })));
    }
  };

  const handleStatusChange = async (appointmentId: string, newStatus: Appointment['status']) => {
    const appt = appointments.find(a => a.id === appointmentId);
    const { error } = await supabase
      .from('appointments')
      .update({ status: newStatus })
      .eq('id', appointmentId);

    // Unchecked, this fell through to logAction below and recorded an audit
    // entry for a status change that never happened.
    if (error) {
      toast.error(ui('Failed to update appointment status'));
      return;
    }

    if (appt) {
      await logAction({
        action: 'update',
        tableName: 'appointments',
        recordId: appointmentId,
        patientId: appt.patientId,
        patientName: appt.patientName,
        oldValues: { status: appt.status },
        newValues: { status: newStatus },
      });
    }
    
    fetchAppointments();
  };

  const handleCheckIn = async (notes?: string) => {
    if (!checkInAppointment) return;
    
    const updatedNotes = notes 
      ? `${checkInAppointment.notes || ''}\n\nCheck-in: ${notes}`.trim()
      : checkInAppointment.notes;

    const { error } = await supabase
      .from('appointments')
      .update({
        status: 'confirmed',
        notes: updatedNotes
      })
      .eq('id', checkInAppointment.id);

    if (error) {
      toast.error(ui('Failed to check in patient'));
      return;
    }

    await logAction({
      action: 'update',
      tableName: 'appointments',
      recordId: checkInAppointment.id,
      patientId: checkInAppointment.patientId,
      patientName: checkInAppointment.patientName,
      oldValues: { status: checkInAppointment.status },
      newValues: { status: 'confirmed', checkedIn: true },
    });

    toast.success(ui('{name} checked in', { name: checkInAppointment.patientName }));
    setCheckInAppointment(null);
    fetchAppointments();
  };

  const handleExportICS = () => {
    const toExport = selectedIds.size > 0 
      ? appointments.filter(a => selectedIds.has(a.id))
      : filteredAppointments;
    
    if (toExport.length === 0) {
      toast.error(ui('No appointments to export'));
      return;
    }
    
    exportAppointmentsToICS(toExport);
    toast.success(ui('{count} appointment(s) exported to iCal', { count: toExport.length }));
  };

  const toggleSelection = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === filteredAppointments.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredAppointments.map(a => a.id)));
    }
  };

  const handleBatchAction = async (action: 'confirm' | 'cancel') => {
    const status = action === 'confirm' ? 'confirmed' : 'cancelled';
    await Promise.all(
      Array.from(selectedIds).map(id =>
        supabase.from('appointments').update({ status }).eq('id', id)
      )
    );
    toast.success(
      action === 'confirm'
        ? ui('Confirmed {count} appointment(s)', { count: selectedIds.size })
        : ui('Cancelled {count} appointment(s)', { count: selectedIds.size }),
    );
    setSelectedIds(new Set());
    fetchAppointments();
  };

  const weekDays = Array.from({ length: 7 }, (_, i) => {
    const weekStart = startOfWeek(currentWeek, { weekStartsOn: 1 });
    const day = new Date(weekStart);
    day.setDate(weekStart.getDate() + i);
    return day;
  });

  const filteredAppointments = selectedDate
    ? appointments.filter(a => isSameDay(a.scheduledAt, selectedDate))
    : appointments;

  const getTypeIcon = (type: Appointment['appointmentType']) => {
    switch (type) {
      case 'telehealth': return Video;
      case 'urgent': return AlertCircle;
      case 'new-patient': return User;
      default: return Calendar;
    }
  };

  const getStatusBadge = (status: Appointment['status']) => {
    const variants: Record<string, { color: string; icon: typeof CheckCircle }> = {
      // text-<token> on bg-<token>/10, not on solid bg-<token>: the solid pair is
      // one colour in light mode and the status word disappeared inside the pill.
      scheduled: { color: 'bg-info/10 text-info', icon: Clock },
      confirmed: { color: 'bg-success/10 text-success', icon: CheckCircle },
      completed: { color: 'bg-muted text-muted-foreground', icon: CheckCircle },
      cancelled: { color: 'bg-destructive/10 text-destructive', icon: XCircle },
      'no-show': { color: 'bg-warning/10 text-warning', icon: AlertCircle },
    };
    const { color, icon: Icon } = variants[status] || variants.scheduled;
    const label = status === 'scheduled' ? ui('Scheduled')
      : status === 'confirmed' ? ui('Confirmed')
      : status === 'completed' ? ui('Completed')
      : status === 'cancelled' ? ui('Cancelled')
      : status === 'no-show' ? ui('No-show')
      : status;
    return (
      <span className={cn("inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium", color)}>
        <Icon className="w-3 h-3" />
        {label}
      </span>
    );
  };

  const getAppointmentCountForDay = (day: Date) => {
    return appointments.filter(a => isSameDay(a.scheduledAt, day)).length;
  };

  return (
    <div className="flex-1 overflow-hidden flex flex-col">
      {/* Header */}
      <div className="p-4 md:p-6 border-b border-border">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold text-foreground">{ui("Appointments")}</h1>
            <p className="text-muted-foreground">{ui("Manage your schedule")}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {selectedIds.size > 0 && (
              <>
                <Button variant="outline" onClick={() => handleBatchAction('confirm')}>
                  <CheckCircle className="w-4 h-4 mr-2" />
                  {ui("Confirm ({count})", { count: selectedIds.size })}
                </Button>
                <Button variant="outline" onClick={() => handleBatchAction('cancel')}>
                  <XCircle className="w-4 h-4 mr-2" />
                  {ui("Cancel ({count})", { count: selectedIds.size })}
                </Button>
              </>
            )}
            <Button variant="outline" onClick={handleExportICS}>
              <Download className="w-4 h-4 mr-2" />
              {ui("Export iCal")}
            </Button>
            <Button onClick={onNewAppointment}>
              <Plus className="w-4 h-4 mr-2" />
              {ui("New Appointment")}
            </Button>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4 md:p-6">
        {/* Week Navigation */}
        <Card className="mb-6">
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-4">
              <Button variant="ghost" size="icon" onClick={() => setCurrentWeek(subWeeks(currentWeek, 1))}>
                <ChevronLeft className="w-5 h-5" />
              </Button>
              <h2 className="text-lg font-medium">
                {format(startOfWeek(currentWeek, { weekStartsOn: 1 }), 'MMM d')} - {format(endOfWeek(currentWeek, { weekStartsOn: 1 }), 'MMM d, yyyy')}
              </h2>
              <Button variant="ghost" size="icon" onClick={() => setCurrentWeek(addWeeks(currentWeek, 1))}>
                <ChevronRight className="w-5 h-5" />
              </Button>
            </div>

            <div className="grid grid-cols-7 gap-2">
              {weekDays.map((day) => {
                const count = getAppointmentCountForDay(day);
                const isSelected = selectedDate && isSameDay(day, selectedDate);
                const isToday = isSameDay(day, new Date());

                return (
                  <button
                    key={day.toISOString()}
                    onClick={() => setSelectedDate(isSelected ? null : day)}
                    className={cn(
                      "p-3 rounded-lg text-center transition-all",
                      isSelected
                        ? "bg-primary text-primary-foreground"
                        : isToday
                        ? "bg-accent text-accent-foreground"
                        : "hover:bg-muted"
                    )}
                  >
                    <p className="text-xs font-medium opacity-70">{format(day, 'EEE')}</p>
                    <p className="text-lg font-semibold">{format(day, 'd')}</p>
                    {count > 0 && (
                      <div className={cn(
                        "mt-1 text-xs rounded-full px-2 py-0.5",
                        isSelected ? "bg-primary-foreground/20" : "bg-primary/10 text-primary"
                      )}>
                        {count}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </CardContent>
        </Card>

        {/* Select All */}
        {filteredAppointments.length > 0 && (
          <div className="flex items-center gap-2 mb-2">
            <Checkbox
              checked={selectedIds.size === filteredAppointments.length && filteredAppointments.length > 0}
              onCheckedChange={toggleSelectAll}
            />
            <span className="text-sm text-muted-foreground">{ui("Select all")}</span>
          </div>
        )}

        {/* Appointments List */}
        <div className="space-y-3">
          {filteredAppointments.length === 0 ? (
            <Card>
              <CardContent className="p-12 text-center">
                <Calendar className="w-12 h-12 mx-auto text-muted-foreground/50 mb-4" />
                <h3 className="text-lg font-medium text-foreground mb-1">{ui("No appointments")}</h3>
                <p className="text-muted-foreground mb-4">
                  {selectedDate
                    ? ui('No appointments on {date}', { date: format(selectedDate, 'MMMM d') })
                    : ui('No appointments this week')}
                </p>
                <Button onClick={onNewAppointment}>
                  <Plus className="w-4 h-4 mr-2" />
                  {ui("Schedule Appointment")}
                </Button>
              </CardContent>
            </Card>
          ) : (
            filteredAppointments.map((appointment) => {
              const TypeIcon = getTypeIcon(appointment.appointmentType);
              return (
                <Card 
                  key={appointment.id} 
                  className={cn(
                    "cursor-pointer hover:shadow-md transition-shadow",
                    selectedIds.has(appointment.id) && "ring-2 ring-primary"
                  )}
                  onClick={() => onSelectAppointment(appointment)}
                >
                  <CardContent className="p-4">
                      <div className="flex flex-wrap items-center gap-3 sm:gap-4">
                        <Checkbox
                          checked={selectedIds.has(appointment.id)}
                          onCheckedChange={() => {}}
                          onClick={(e) => toggleSelection(appointment.id, e)}
                        />
                        <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center">
                          <TypeIcon className="w-6 h-6 text-primary" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 mb-1">
                            <h3 className="font-medium text-foreground">{appointment.patientName}</h3>
                            {getStatusBadge(appointment.status)}
                            {appointment.isRecurring && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-primary/10 text-primary">
                                <Repeat className="w-3 h-3" />
                                {appointment.recurrencePattern}
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                          <span className="flex items-center gap-1">
                            <Clock className="w-4 h-4" />
                            {format(appointment.scheduledAt, 'h:mm a')}
                          </span>
                          <span>{ui('{count} min', { count: appointment.durationMinutes })}</span>
                          <span className="capitalize">{appointment.appointmentType.replace('-', ' ')}</span>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2 w-full sm:w-auto">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={(e) => {
                            e.stopPropagation();
                            setBriefAppointment(appointment);
                          }}
                          title={ui("AI pre-charting brief")}
                        >
                          <Sparkles className="w-3 h-3 mr-1" />
                          {ui("Brief")}
                        </Button>
                        {appointment.status === 'scheduled' && (
                          <>
                            <Button 
                              size="sm" 
                              variant="outline"
                              onClick={(e) => {
                                e.stopPropagation();
                                setCheckInAppointment(appointment);
                              }}
                            >
                              <UserCheck className="w-3 h-3 mr-1" />
                              {ui("Check In")}
                            </Button>
                            <Button 
                              size="sm" 
                              variant="ghost"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleStatusChange(appointment.id, 'cancelled');
                              }}
                            >
                              {ui("Cancel")}
                            </Button>
                          </>
                        )}
                        {appointment.status === 'confirmed' && (
                          <Button 
                            size="sm" 
                            variant="medical"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleStatusChange(appointment.id, 'completed');
                            }}
                          >
                            {ui("Complete")}
                          </Button>
                        )}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })
          )}
        </div>
      </div>

      {/* Check-in Dialog */}
      {checkInAppointment && (
        <CheckInDialog
          open={!!checkInAppointment}
          onOpenChange={(open) => !open && setCheckInAppointment(null)}
          patientName={checkInAppointment.patientName}
          appointmentTime={checkInAppointment.scheduledAt}
          onConfirm={handleCheckIn}
        />
      )}
      {briefAppointment && (
        <PreChartBriefDialog
          open={!!briefAppointment}
          onOpenChange={(open) => !open && setBriefAppointment(null)}
          appointmentId={briefAppointment.id}
          patientName={briefAppointment.patientName}
          onOpenNote={onOpenNote}
        />
      )}
    </div>
  );
}
