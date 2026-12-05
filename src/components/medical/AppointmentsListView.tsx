import { useEffect, useState } from "react";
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
import { api } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import { useAuditLog } from "@/hooks/useAuditLog";
import { format, startOfWeek, endOfWeek, addWeeks, subWeeks, isSameDay, parseISO } from "date-fns";
import { Appointment } from "@/types/medical";
import { cn } from "@/lib/utils";
import { exportAppointmentsToICS } from "@/utils/exportUtils";
import { canTransitionAppointment } from "@/lib/appointmentStatus";
import { CheckInDialog } from "./CheckInDialog";
import { PreChartBriefDialog } from "./PreChartBriefDialog";
import { toast } from "sonner";

interface AppointmentsListViewProps {
  onNewAppointment: () => void;
  onSelectAppointment: (appointment: Appointment) => void;
}

export function AppointmentsListView({ onNewAppointment, onSelectAppointment }: AppointmentsListViewProps) {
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

    const { data } = await api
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
        recurrenceEndDate: (a as any).recurrence_end_date ? new Date((a as any).recurrence_end_date) : undefined,
        parentAppointmentId: (a as any).parent_appointment_id || undefined,
        createdAt: new Date(a.created_at),
        updatedAt: new Date(a.updated_at),
      })));
    }
  };

  const handleStatusChange = async (appointmentId: string, newStatus: Appointment['status']) => {
    const appt = appointments.find(a => a.id === appointmentId);
    if (!appt) return;
    const { data, error } = await api.from('appointments').update({ status: newStatus })
      .eq('id', appointmentId).eq('status', appt.status).select('id').maybeSingle();
    if (error || !data) {
      toast.error('Could not update this appointment. Refresh the list and try again.');
      return;
    }
    
    await logAction({
      action: 'update',
      tableName: 'appointments',
      recordId: appointmentId,
      patientId: appt.patientId,
      oldValues: { status: appt.status },
      newValues: { status: newStatus },
    });

    fetchAppointments();
  };

  const handleCheckIn = async (notes?: string) => {
    if (!checkInAppointment) return false;
    
    const updatedNotes = notes 
      ? `${checkInAppointment.notes || ''}\n\nCheck-in: ${notes}`.trim()
      : checkInAppointment.notes;

    const { data, error } = await api.from('appointments')
      .update({ status: 'checked-in', check_in_status: 'checked-in', notes: updatedNotes })
      .eq('id', checkInAppointment.id).eq('status', checkInAppointment.status).select('id').maybeSingle();
    if (error || !data) {
      toast.error('Could not check in this appointment.');
      return false;
    }

    await logAction({
      action: 'update',
      tableName: 'appointments',
      recordId: checkInAppointment.id,
      patientId: checkInAppointment.patientId,
      oldValues: { status: checkInAppointment.status },
      newValues: { status: 'checked-in' },
    });

    toast.success(`${checkInAppointment.patientName} checked in`);
    await fetchAppointments();
    return true;
  };

  const handleExportICS = () => {
    const toExport = selectedIds.size > 0 
      ? appointments.filter(a => selectedIds.has(a.id))
      : filteredAppointments;
    
    if (toExport.length === 0) {
      toast.error('No appointments to export');
      return;
    }
    
    exportAppointmentsToICS(toExport);
    toast.success(`${toExport.length} appointment(s) exported to iCal`);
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
    const { data, error } = await api.from('appointments').update({ status }).in('id', [...selectedIds]).select('id');
    if (error || !data) {
      toast.error('Could not update the selected appointments.');
      return;
    }
    const saved = new Set(data.map(row => row.id));
    setSelectedIds(new Set([...selectedIds].filter(id => !saved.has(id))));
    if (saved.size !== selectedIds.size) toast.error('Some selected appointments could not be updated.');
    else toast.success(`${saved.size} appointment(s) ${status}`);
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
      scheduled: { color: 'bg-info/10 text-info', icon: Clock },
      confirmed: { color: 'bg-success/10 text-success', icon: CheckCircle },
      'checked-in': { color: 'bg-success/10 text-success', icon: UserCheck },
      completed: { color: 'bg-muted text-muted-foreground', icon: CheckCircle },
      cancelled: { color: 'bg-destructive/10 text-destructive', icon: XCircle },
      'no-show': { color: 'bg-warning/10 text-warning', icon: AlertCircle },
    };
    const { color, icon: Icon } = variants[status] || variants.scheduled;
    return (
      <span className={cn("inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium", color)}>
        <Icon className="w-3 h-3" />
        {status.replace('-', ' ')}
      </span>
    );
  };

  const getAppointmentCountForDay = (day: Date) => {
    return appointments.filter(a => isSameDay(a.scheduledAt, day)).length;
  };

  return (
    <div className="flex-1 overflow-hidden flex flex-col">
      {/* Header */}
      <div className="p-6 border-b border-border">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-semibold text-foreground">Appointments</h1>
            <p className="text-muted-foreground">Manage your schedule</p>
          </div>
          <div className="flex gap-2">
            {selectedIds.size > 0 && (
              <>
                <Button variant="outline" onClick={() => handleBatchAction('confirm')}>
                  <CheckCircle className="w-4 h-4 mr-2" />
                  Confirm ({selectedIds.size})
                </Button>
                <Button variant="outline" onClick={() => handleBatchAction('cancel')}>
                  <XCircle className="w-4 h-4 mr-2" />
                  Cancel ({selectedIds.size})
                </Button>
              </>
            )}
            <Button variant="outline" onClick={handleExportICS}>
              <Download className="w-4 h-4 mr-2" />
              Export iCal
            </Button>
            <Button onClick={onNewAppointment}>
              <Plus className="w-4 h-4 mr-2" />
              New Appointment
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

            <div className="overflow-x-auto"><div className="grid min-w-[560px] grid-cols-7 gap-2 md:min-w-0">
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
            <span className="text-sm text-muted-foreground">Select all</span>
          </div>
        )}

        {/* Appointments List */}
        <div className="space-y-3">
          {filteredAppointments.length === 0 ? (
            <Card>
              <CardContent className="p-12 text-center">
                <Calendar className="w-12 h-12 mx-auto text-muted-foreground/50 mb-4" />
                <h3 className="text-lg font-medium text-foreground mb-1">No appointments</h3>
                <p className="text-muted-foreground mb-4">
                  {selectedDate ? `No appointments on ${format(selectedDate, 'MMMM d')}` : 'No appointments this week'}
                </p>
                <Button onClick={onNewAppointment}>
                  <Plus className="w-4 h-4 mr-2" />
                  Schedule Appointment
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
                      <div className="flex items-center gap-4">
                        <Checkbox
                          checked={selectedIds.has(appointment.id)}
                          onCheckedChange={() => {}}
                          onClick={(e) => toggleSelection(appointment.id, e)}
                        />
                        <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center">
                          <TypeIcon className="w-6 h-6 text-primary" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 mb-1">
                            <h3 className="font-medium text-foreground">{appointment.patientName}</h3>
                            {getStatusBadge(appointment.status)}
                            {appointment.isRecurring && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-primary/10 text-primary">
                                <Repeat className="w-3 h-3" />
                                {appointment.recurrencePattern}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-4 text-sm text-muted-foreground">
                          <span className="flex items-center gap-1">
                            <Clock className="w-4 h-4" />
                            {format(appointment.scheduledAt, 'h:mm a')}
                          </span>
                          <span>{appointment.durationMinutes} min</span>
                          <span className="capitalize">{appointment.appointmentType.replace('-', ' ')}</span>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={(e) => {
                            e.stopPropagation();
                            setBriefAppointment(appointment);
                          }}
                          title="AI pre-charting brief"
                        >
                          <Sparkles className="w-3 h-3 mr-1" />
                          Brief
                        </Button>
                        {(appointment.status === 'scheduled' || appointment.status === 'confirmed') && (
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
                              Check In
                            </Button>
                            <Button 
                              size="sm" 
                              variant="ghost"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleStatusChange(appointment.id, 'cancelled');
                              }}
                            >
                              Cancel
                            </Button>
                          </>
                        )}
                        {appointment.status !== 'completed' && canTransitionAppointment(appointment.status, 'completed') && (
                          <Button 
                            size="sm" 
                            variant="medical"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleStatusChange(appointment.id, 'completed');
                            }}
                          >
                            Complete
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
        />
      )}
    </div>
  );
}
