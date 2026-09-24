import { useCallback, useState, useEffect, useRef } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { 
  Calendar as CalendarIcon, 
  Clock,
  User,
  ChevronLeft,
  ChevronRight,
  UserCheck,
  Video,
  Stethoscope,
  DoorOpen,
  ClipboardCheck,
  LogOut,
  Upload,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { api } from "@/lib/api/client";
import { format, addDays, subDays, isSameDay, setHours, setMinutes } from "date-fns";
import { cn } from "@/lib/utils";
import { Appointment, Patient } from "@/types/medical";
import { CheckInDialog } from "./CheckInDialog";
import { BookAppointmentDialog } from "./BookAppointmentDialog";
import { useToast } from "@/hooks/use-toast";
import { clinicDayRange, clinicToday, CLINIC_TIME_ZONE, formatClinicTime } from "@/lib/clinicTime";
import { canStartEncounter } from "@/lib/appointmentStatus";
import { parseAppointmentsFromICS } from "@/utils/exportUtils";

interface DailyScheduleViewProps {
  patients: Patient[];
  onStartEncounter?: (appointment: Appointment) => void;
}

export function DailyScheduleView({ patients, onStartEncounter }: DailyScheduleViewProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [selectedDate, setSelectedDate] = useState<Date>(() => clinicToday());
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [loading, setLoading] = useState(true);
  const [checkInDialogOpen, setCheckInDialogOpen] = useState(false);
  const [bookDialogOpen, setBookDialogOpen] = useState(false);
  const [selectedAppointmentForCheckIn, setSelectedAppointmentForCheckIn] = useState<Appointment | null>(null);
  const [selectedAppointmentForManage, setSelectedAppointmentForManage] = useState<Appointment | null>(null);
  const [icsImporting, setIcsImporting] = useState(false);
  const icsInputRef = useRef<HTMLInputElement>(null);

  // Generate time slots from 7 AM to 7 PM
  const timeSlots = Array.from({ length: 24 }, (_, i) => {
    const hour = Math.floor(i / 2) + 7;
    const minutes = (i % 2) * 30;
    return setMinutes(setHours(new Date(), hour), minutes);
  }).filter(time => {
    const hour = time.getHours();
    return hour >= 7 && hour < 19;
  });

  const fetchAppointments = useCallback(async () => {
    if (!user) return;
    setLoading(true);

    try {
      const { start: dayStart, end: dayEnd } = clinicDayRange(selectedDate);

      const { data, error } = await api
        .from('appointments')
        .select('*')
        .eq('physician_id', user.id)
        .gte('scheduled_at', dayStart.toISOString())
        .lt('scheduled_at', dayEnd.toISOString())
        .neq('status', 'cancelled')
        .order('scheduled_at');

      if (error) {
        console.error('Error fetching appointments:', error);
        toast({
          title: "Error",
          description: "Failed to load today's appointments.",
          variant: "destructive",
        });
        return;
      }

      if (data) {
        setAppointments(data.map(a => ({
          id: a.id,
          patientId: a.patient_id || undefined,
          patientName: a.patient_name,
          appointmentType: a.appointment_type as Appointment['appointmentType'],
          scheduledAt: new Date(a.scheduled_at),
          durationMinutes: a.duration_minutes,
          status: a.status as Appointment['status'],
          checkInStatus: a.check_in_status || undefined,
          checkedInAt: a.checked_in_at ? new Date(a.checked_in_at) : undefined,
          lastEventReason: a.last_event_reason || undefined,
          notes: a.notes || undefined,
          overlapOverride: a.overlap_override,
          createdAt: new Date(a.created_at),
          updatedAt: new Date(a.updated_at),
        })));
      }
    } catch (error) {
      console.error('Error fetching appointments:', error);
    } finally {
      setLoading(false);
    }
  }, [selectedDate, toast, user]);

  useEffect(() => {
    if (!user) return;
    void fetchAppointments();

    const channel = api
      .channel('appointments-realtime')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'appointments',
          filter: `physician_id=eq.${user.id}`,
        },
        () => {
          void fetchAppointments();
        },
      )
      .subscribe();

    return () => {
      void api.removeChannel(channel);
    };
  }, [fetchAppointments, user]);

  const handleCheckIn = (appointment: Appointment) => {
    setSelectedAppointmentForCheckIn(appointment);
    setCheckInDialogOpen(true);
  };

  const confirmCheckIn = async (notes?: string) => {
    if (!selectedAppointmentForCheckIn) return;

    try {
      const { error } = await api
        .from('appointments')
        .update({ 
          check_in_status: 'checked-in',
          status: 'checked-in',
          last_event_reason: notes ? `Checked in: ${notes}` : 'Checked in',
          notes: notes ? `${selectedAppointmentForCheckIn.notes || ''}\nCheck-in: ${notes}`.trim() : selectedAppointmentForCheckIn.notes
        })
        .eq('id', selectedAppointmentForCheckIn.id);

      if (error) throw error;

      toast({
        title: "Patient Checked In",
        description: `${selectedAppointmentForCheckIn.patientName} has been checked in.`,
      });
      await fetchAppointments();
    } catch (error) {
      console.error('Check-in error:', error);
      toast({
        title: "Error",
        description: "Failed to check in patient.",
        variant: "destructive",
      });
    }
  };

  const startEncounter = async (appointment: Appointment) => {
    if (!appointment.patientId) {
      toast({
        title: "Patient record required",
        description: "This visit is not linked to a patient chart.",
        variant: "destructive",
      });
      return;
    }
    if (appointment.status === 'checked-in' || appointment.status === 'in-room') {
      const { error } = await api
        .from('appointments')
        .update({
          status: 'with-provider',
          check_in_status: 'with-provider',
          last_event_reason: 'Encounter started',
        })
        .eq('id', appointment.id);
      if (error) {
        toast({
          title: "Error",
          description: "Could not start the encounter.",
          variant: "destructive",
        });
        return;
      }
    }
    onStartEncounter?.(appointment);
  };

  const handleIcsUpload = async (file: File) => {
    if (!user) return;
    setIcsImporting(true);
    try {
      const text = await file.text();
      const parsed = parseAppointmentsFromICS(text);
      if (parsed.length === 0) {
        toast({
          title: "No events found",
          description: "That .ics file did not contain usable appointments.",
          variant: "destructive",
        });
        return;
      }
      let created = 0;
      let failed = 0;
      for (const event of parsed) {
        const matched = patients.find((p) => {
          const full = `${p.firstName} ${p.lastName}`.trim().toLowerCase();
          return full && event.patientName.toLowerCase().includes(full);
        });
        const { error } = await api.from('appointments').insert({
          physician_id: user.id,
          patient_id: matched?.id ?? null,
          patient_name: event.patientName,
          appointment_type: 'follow-up',
          scheduled_at: event.scheduledAt.toISOString(),
          duration_minutes: event.durationMinutes,
          status: 'scheduled',
          notes: event.notes ? `Imported from ICS (uid: ${event.uid}). ${event.notes}` : `Imported from ICS (uid: ${event.uid})`,
        });
        if (error) failed += 1;
        else created += 1;
      }
      toast({
        title: "ICS import finished",
        description: `Created ${created} appointment${created === 1 ? '' : 's'}${failed ? `, ${failed} failed` : ''}.`,
        variant: failed && !created ? "destructive" : undefined,
      });
      await fetchAppointments();
    } catch (error) {
      console.error('ICS import failed', error);
      toast({
        title: "ICS import failed",
        description: error instanceof Error ? error.message : "Could not read that calendar file.",
        variant: "destructive",
      });
    } finally {
      setIcsImporting(false);
      if (icsInputRef.current) icsInputRef.current.value = '';
    }
  };

  const updateStatus = async (appointmentId: string, newStatus: string) => {
    try {
      const { error } = await api
        .from('appointments')
        .update({ 
          status: newStatus,
          check_in_status: newStatus,
          last_event_reason: `Status changed to ${newStatus}`,
        })
        .eq('id', appointmentId);

      if (error) throw error;

      toast({
        title: "Status Updated",
        description: `Appointment status changed to ${newStatus}.`,
      });
      await fetchAppointments();
    } catch (error) {
      console.error('Status update error:', error);
    }
  };

  const getAppointmentsForSlot = (slotTime: Date) => {
    const slot = format(slotTime, 'HH:mm');
    return appointments.filter(apt => {
      return formatClinicTime(apt.scheduledAt, 'HH:mm') === slot;
    });
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'confirmed': return 'bg-success';
      case 'scheduled': return 'bg-info';
      case 'completed': return 'bg-muted';
      case 'checked-in': return 'bg-info';
      case 'in-room': return 'bg-warning';
      case 'with-provider': return 'bg-primary';
      case 'checkout': return 'bg-success';
      case 'no-show': return 'bg-destructive';
      default: return 'bg-muted';
    }
  };

  const getStatusLabel = (status: string) => {
    switch (status) {
      case 'scheduled': return 'Scheduled';
      case 'confirmed': return 'Confirmed';
      case 'checked-in': return 'Checked In';
      case 'in-room': return 'In Room';
      case 'with-provider': return 'With Provider';
      case 'checkout': return 'Checkout';
      case 'completed': return 'Completed';
      case 'no-show': return 'No Show';
      default: return status;
    }
  };

  const getTypeIcon = (type: string) => {
    switch (type) {
      case 'telehealth': return Video;
      case 'new-patient': return UserCheck;
      default: return Stethoscope;
    }
  };

  const getTypeLabel = (type: string) => {
    switch (type) {
      case 'new-patient': return 'New Patient';
      case 'follow-up': return 'Follow-up';
      case 'urgent': return 'Urgent';
      case 'telehealth': return 'Telehealth';
      case 'annual-physical': return 'Annual';
      default: return type;
    }
  };

  const getNextStatus = (currentStatus: string) => {
    const statusFlow = ['scheduled', 'confirmed', 'checked-in', 'in-room', 'with-provider', 'checkout', 'completed'];
    const currentIndex = statusFlow.indexOf(currentStatus);
    if (currentIndex === -1 || currentIndex >= statusFlow.length - 1) return null;
    return statusFlow[currentIndex + 1];
  };

  const getStatusActionIcon = (status: string) => {
    switch (status) {
      case 'checked-in': return DoorOpen;
      case 'in-room': return ClipboardCheck;
      case 'with-provider': return Stethoscope;
      case 'checkout': return LogOut;
      default: return UserCheck;
    }
  };

  const todayStats = {
    total: appointments.length,
    completed: appointments.filter(a => a.status === 'completed').length,
    upcoming: appointments.filter(a => a.status === 'scheduled' || a.status === 'confirmed').length,
    checkedIn: appointments.filter(a => (a.status as string) === 'checked-in').length,
  };

  return (
    <div className="flex-1 min-h-0 p-4 md:p-6 space-y-4 md:space-y-6 overflow-auto">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <CalendarIcon className="w-6 h-6 text-primary" />
            Daily Schedule
          </h1>
          <p className="text-muted-foreground mt-1">
            {format(selectedDate, 'EEEE, MMMM d, yyyy')} · {CLINIC_TIME_ZONE}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Button variant="outline" size="icon" className="touch-target" aria-label="Previous day" onClick={() => setSelectedDate(subDays(selectedDate, 1))}>
            <ChevronLeft className="w-4 h-4" />
          </Button>
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline">
                <CalendarIcon className="w-4 h-4 mr-2" />
                {format(selectedDate, 'MMM d')}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="center">
              <Calendar
                mode="single"
                selected={selectedDate}
                onSelect={(date) => date && setSelectedDate(date)}
                initialFocus
              />
            </PopoverContent>
          </Popover>
          <Button 
            variant="outline" 
            onClick={() => setSelectedDate(clinicToday())}
            className={cn(isSameDay(selectedDate, clinicToday()) && "bg-primary text-primary-foreground")}
          >
            Today
          </Button>
          <Button variant="outline" size="icon" className="touch-target" aria-label="Next day" onClick={() => setSelectedDate(addDays(selectedDate, 1))}>
            <ChevronRight className="w-4 h-4" />
          </Button>
          <input
            ref={icsInputRef}
            type="file"
            accept=".ics,text/calendar"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleIcsUpload(file);
            }}
          />
          <Button
            type="button"
            variant="outline"
            className="w-full sm:w-auto min-h-11 gap-2"
            disabled={icsImporting}
            onClick={() => icsInputRef.current?.click()}
          >
            <Upload className="w-4 h-4" />
            {icsImporting ? 'Importing...' : 'Import ICS'}
          </Button>
          <Button
            onClick={() => {
              setSelectedAppointmentForManage(null);
              setBookDialogOpen(true);
            }}
            className="w-full sm:w-auto min-h-11"
          >
            New Appointment
          </Button>
        </div>
      </div>
      {/* OSCAR schedule panel removed from V1 launch surface. */}

      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 md:gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
                <CalendarIcon className="w-5 h-5 text-primary" />
              </div>
              <div>
                <p className="text-2xl font-bold">{todayStats.total}</p>
                <p className="text-sm text-muted-foreground">Total</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-info/10 flex items-center justify-center">
                <UserCheck className="w-5 h-5 text-info" />
              </div>
              <div>
                <p className="text-2xl font-bold">{todayStats.checkedIn}</p>
                <p className="text-sm text-muted-foreground">Checked In</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-info/10 flex items-center justify-center">
                <Clock className="w-5 h-5 text-info" />
              </div>
              <div>
                <p className="text-2xl font-bold">{todayStats.upcoming}</p>
                <p className="text-sm text-muted-foreground">Upcoming</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-success/10 flex items-center justify-center">
                <Stethoscope className="w-5 h-5 text-success" />
              </div>
              <div>
                <p className="text-2xl font-bold">{todayStats.completed}</p>
                <p className="text-sm text-muted-foreground">Completed</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Schedule Grid */}
      <Card>
        <CardContent className="p-0">
          <ScrollArea className="h-[min(28rem,calc(100dvh-14rem))] md:h-[calc(100vh-380px)]">
            <div className="divide-y divide-border">
              {timeSlots.map((slot, index) => {
                const slotAppointments = getAppointmentsForSlot(slot);

                return (
                  <div 
                    key={index}
                    className={cn(
                      "flex items-stretch min-h-[60px]",
                      slotAppointments.length > 0 && "bg-accent/30"
                    )}
                  >
                    {/* Time Column */}
                    <div className="w-20 flex-shrink-0 p-3 text-sm text-muted-foreground border-r border-border flex items-center">
                      {format(slot, 'h:mm a')}
                    </div>
                    
                    {/* Content Column */}
                    <div className="flex-1 p-2 space-y-2">
                      {slotAppointments.length > 0 ? slotAppointments.map((appointment) => {
                        const Icon = getTypeIcon(appointment.appointmentType);
                        return (
                        <div
                          key={appointment.id}
                          className={cn(
                            "p-3 rounded-lg transition-colors",
                            appointment.status === 'completed' ? 'bg-muted' :
                            appointment.appointmentType === 'telehealth' ? 'bg-info/10' :
                            appointment.appointmentType === 'urgent' ? 'bg-destructive/10' :
                            appointment.appointmentType === 'new-patient' ? 'bg-success/10' :
                            'bg-info/10'
                          )}
                        >
                          <div className="flex items-start justify-between">
                            <button
                              type="button"
                              className="flex items-center gap-2 hover:underline"
                              onClick={() => {
                                setSelectedAppointmentForManage(appointment);
                                setBookDialogOpen(true);
                              }}
                            >
                              {Icon && <Icon className="w-4 h-4" />}
                              <span className="font-medium">{appointment.patientName}</span>
                            </button>
                            <div className="flex items-center gap-2">
                              <Badge variant="outline" className="text-xs">
                                {getTypeLabel(appointment.appointmentType)}
                              </Badge>
                              <Badge className={cn("text-xs text-primary-foreground", getStatusColor(appointment.status))}>
                                {getStatusLabel(appointment.status)}
                              </Badge>
                            </div>
                          </div>
                          <div className="flex items-center justify-between mt-2">
                            <div className="text-sm text-muted-foreground flex items-center gap-4">
                              <span>{appointment.durationMinutes} min</span>
                              {appointment.notes && <span className="truncate max-w-[200px]">{appointment.notes}</span>}
                            </div>
                            <div className="flex items-center gap-1">
                              {(appointment.status === 'scheduled' || appointment.status === 'confirmed') && (
                                <Button 
                                  size="sm" 
                                  variant="outline"
                                  onClick={() => handleCheckIn(appointment)}
                                >
                                  <UserCheck className="w-3 h-3 mr-1" />
                                  Check In
                                </Button>
                              )}
                              {canStartEncounter(appointment.status) && (
                                <Button
                                  size="sm"
                                  onClick={() => void startEncounter(appointment)}
                                >
                                  <Stethoscope className="w-3 h-3 mr-1" />
                                  Start Encounter
                                </Button>
                              )}
                              {getNextStatus(appointment.status) && appointment.status !== 'scheduled' && appointment.status !== 'confirmed' && (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => {
                                    const nextStatus = getNextStatus(appointment.status);
                                    if (nextStatus) updateStatus(appointment.id, nextStatus);
                                  }}
                                >
                                  {(() => {
                                    const NextIcon = getStatusActionIcon(getNextStatus(appointment.status) || '');
                                    return <NextIcon className="w-3 h-3 mr-1" />;
                                  })()}
                                  {getStatusLabel(getNextStatus(appointment.status) || '')}
                                </Button>
                              )}
                            </div>
                          </div>
                        </div>
                        );
                      }) : (
                        <div className="h-full flex items-center justify-center text-muted-foreground/50 text-sm">
                          {/* Empty slot */}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </ScrollArea>
        </CardContent>
      </Card>

      {/* Check-In Dialog */}
      {selectedAppointmentForCheckIn && (
        <CheckInDialog
          open={checkInDialogOpen}
          onOpenChange={setCheckInDialogOpen}
          patientName={selectedAppointmentForCheckIn.patientName}
          appointmentTime={selectedAppointmentForCheckIn.scheduledAt}
          onConfirm={confirmCheckIn}
        />
      )}

      <BookAppointmentDialog
        open={bookDialogOpen}
        onOpenChange={(next) => {
          setBookDialogOpen(next);
          if (!next) setSelectedAppointmentForManage(null);
        }}
        patients={patients}
        selectedDate={selectedDate}
        appointment={selectedAppointmentForManage}
        onBooked={() => void fetchAppointments()}
      />
    </div>
  );
}
