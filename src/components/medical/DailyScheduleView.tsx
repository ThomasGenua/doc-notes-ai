import { useUiTranslation } from '@/hooks/useUiTranslation';
import { CallLink } from './CallLink';
import { useCallback, useState, useEffect } from "react";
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
  Phone,
  Stethoscope,
  DoorOpen,
  ClipboardCheck,
  LogOut
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { format, addDays, subDays, isSameDay, setHours, setMinutes } from "date-fns";
import { cn } from "@/lib/utils";
import { Appointment, Patient } from "@/types/medical";
import { CheckInDialog } from "./CheckInDialog";
import { BookAppointmentDialog } from "./BookAppointmentDialog";
import { AppointmentImportButton } from "./AppointmentImportDialog";
import { useToast } from "@/hooks/use-toast";
import { clinicDayRange, clinicToday, CLINIC_TIME_ZONE, formatClinicTime } from "@/lib/clinicTime";
import { canStartEncounter } from "@/lib/appointmentStatus";
import { writesToReach } from "@/lib/advanceAppointment";
import { safeCallLink, visitModality } from "@/lib/virtualVisit";
import {
  canMarkNoShow,
  classifyScheduleRefusal,
  isNotCheckedIn,
  refusalNeedsRefresh,
  scheduleCounts,
  scheduleRefusalMessage,
  type ScheduleAction,
  type ScheduleWriteFailure,
} from "@/lib/scheduleDay";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

import {MyVisitBookings} from './MyVisitBookings';
import {ClinicBookingRoutines} from './ClinicBookingRoutines';

interface DailyScheduleViewProps {
  patients: Patient[];
  onStartEncounter?: (appointment: Appointment) => void;
  /** Opens the note filed for a visit. It does not change the visit. */
  onOpenNote?: (noteId: string) => void;
  /** Opens the chart linked to this visit. It does not check in, start, or rebook it. */
  onOpenPatient?: (patientId: string) => void;
  /** Starts a letter from the signed note on this visit. It does not save or send one. */
  onStartLetter?: (kind: 'referral_letter' | 'work_note', patientId: string, sourceNoteId: string) => void;
}

export function DailyScheduleView({ patients, onStartEncounter, onOpenNote, onOpenPatient, onStartLetter }: DailyScheduleViewProps) {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const { toast } = useToast();
  const [selectedDate, setSelectedDate] = useState<Date>(() => clinicToday());
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [visitNotes, setVisitNotes] = useState<Record<string, { signed: boolean }>>({});
  const [visitNotesError, setVisitNotesError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [checkInDialogOpen, setCheckInDialogOpen] = useState(false);
  const [bookDialogOpen, setBookDialogOpen] = useState(false);
  const [selectedAppointmentForCheckIn, setSelectedAppointmentForCheckIn] = useState<Appointment | null>(null);
  const [selectedAppointmentForManage, setSelectedAppointmentForManage] = useState<Appointment | null>(null);
  const [noShowTarget, setNoShowTarget] = useState<Appointment | null>(null);
  // "Upcoming" and "Not checked in" depend on the time of day, so the counts
  // are recomputed every minute rather than only when the data changes.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // Half-hour rows from 7 AM to 7 PM, stretched to take in any visit booked
  // earlier or later. A visit outside the rows used to be counted above and
  // drawn nowhere; the front desk and an imported list can both book one.
  const visitHours = appointments.map((apt) => Number(formatClinicTime(apt.scheduledAt, 'H')));
  const firstHour = Math.min(7, ...visitHours);
  const lastHour = Math.max(18, ...visitHours);
  const timeSlots = Array.from({ length: (lastHour - firstHour + 1) * 2 }, (_, i) =>
    setMinutes(setHours(new Date(), firstHour + Math.floor(i / 2)), (i % 2) * 30));

  const fetchAppointments = useCallback(async () => {
    if (!user) return;
    setLoading(true);

    try {
      const { start: dayStart, end: dayEnd } = clinicDayRange(selectedDate);

      const { data, error } = await supabase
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
          title: ui("Error"),
          description: ui("Failed to load today's appointments."),
          variant: "destructive",
        });
        return;
      }

      if (data) {
        const mapped = data.map(a => ({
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
          documentingNoteId: typeof a.documenting_note_id === 'string' && a.documenting_note_id ? a.documenting_note_id : undefined,
          callLink: a.call_link || undefined,
          createdAt: new Date(a.created_at),
          updatedAt: new Date(a.updated_at),
        }));
        const noteIds = [...new Set(mapped.map((visit) => visit.documentingNoteId).filter((id): id is string => Boolean(id)))];
        let notes: Record<string, { signed: boolean }> = {};
        let notesFailed = false;
        if (noteIds.length > 0) {
          // Status only. The schedule must not receive the note, the complaint, or the plan.
          const { data: noteRows, error: noteError } = await supabase
            .from('patient_notes')
            .select('id, status, signed_at')
            .eq('physician_id', user.id)
            .in('id', noteIds);
          if (noteError || !Array.isArray(noteRows)) {
            notesFailed = true;
          } else {
            for (const row of noteRows) {
              if (!row || typeof row.id !== 'string' || typeof row.status !== 'string') {
                notesFailed = true;
                notes = {};
                break;
              }
              notes[row.id] = { signed: row.status === 'approved' || Boolean(row.signed_at) };
            }
          }
        }
        setAppointments(mapped);
        setVisitNotes(notesFailed ? {} : notes);
        setVisitNotesError(notesFailed);
      }
    } catch (error) {
      console.error('Error fetching appointments:', error);
    } finally {
      setLoading(false);
    }
  }, [selectedDate, toast, user, ui]);

  useEffect(() => {
    if (!user) return;
    void fetchAppointments();

    let joined = false;
    const channel = supabase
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
      .subscribe((status) => {
        if (status !== 'SUBSCRIBED') return;
        // Back after the connection dropped: anything booked, moved or
        // cancelled meanwhile was never announced to this screen.
        if (joined) void fetchAppointments();
        joined = true;
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [fetchAppointments, user]);

  /** Says why a write was refused and, when the screen was out of date, brings it up to date. */
  const reportRefusal = async (error: unknown, action: ScheduleAction) => {
    const refusal = classifyScheduleRefusal(error as ScheduleWriteFailure);
    if (refusal === "other") console.error(`Schedule ${action} error:`, error);
    toast({
      title: ui("Error"),
      description: scheduleRefusalMessage(refusal, action, ui),
      variant: "destructive",
    });
    if (refusalNeedsRefresh(refusal)) await fetchAppointments();
  };

  const handleCheckIn = (appointment: Appointment) => {
    setSelectedAppointmentForCheckIn(appointment);
    setCheckInDialogOpen(true);
  };

  const confirmCheckIn = async (notes?: string) => {
    if (!selectedAppointmentForCheckIn) return;

    // `notes` is written only when the front desk typed one: sending the copy
    // this screen loaded would overwrite an edit made since.
    const { error } = await supabase
      .from('appointments')
      .update({
        check_in_status: 'checked-in',
        status: 'checked-in',
        last_event_reason: notes ? `Checked in: ${notes}` : 'Checked in',
        ...(notes ? { notes: `${selectedAppointmentForCheckIn.notes || ''}\nCheck-in: ${notes}`.trim() } : {}),
      })
      .eq('id', selectedAppointmentForCheckIn.id);

    if (error) {
      await reportRefusal(error, 'check-in');
      return;
    }

    toast({
      title: ui("Patient Checked In"),
      description: ui('{name} has been checked in.', { name: selectedAppointmentForCheckIn.patientName }),
    });
    await fetchAppointments();
  };

  const startEncounter = async (appointment: Appointment) => {
    if (!appointment.patientId) {
      toast({
        title: ui("Patient record required"),
        description: ui("This visit is not linked to a patient chart."),
        variant: "destructive",
      });
      return;
    }
    // The encounter opens only for a chart in the loaded list (an archived
    // patient is not in it). Writing "with provider" first would mark the
    // patient as being seen while nothing opened.
    if (!patients.some((p) => p.id === appointment.patientId)) {
      toast({
        title: ui("Patient record required"),
        description: ui("This patient’s chart is not in your active patient list, so the encounter cannot open. The visit has not been changed."),
        variant: "destructive",
      });
      return;
    }
    const writes = writesToReach(appointment.status, 'with-provider', 'Encounter started');
    if (writes) {
      for (const values of writes) {
        const { error } = await supabase
          .from('appointments')
          .update(values)
          .eq('id', appointment.id);
        if (error) {
          await reportRefusal(error, 'start');
          return;
        }
      }
    }
    onStartEncounter?.(appointment);
  };

  const updateStatus = async (appointmentId: string, newStatus: string) => {
    const { error } = await supabase
      .from('appointments')
      .update({
        status: newStatus,
        check_in_status: newStatus,
        last_event_reason: `Status changed to ${newStatus}`,
      })
      .eq('id', appointmentId);

    if (error) {
      await reportRefusal(error, 'status');
      return;
    }

    toast({
      title: ui("Status Updated"),
      description: ui('Appointment status changed to {status}.', { status: getStatusLabel(newStatus) }),
    });
    await fetchAppointments();
  };

  const recordNoShow = async (appointment: Appointment) => {
    setNoShowTarget(null);
    const { error } = await supabase
      .from('appointments')
      .update({ status: 'no-show', check_in_status: 'no-show', last_event_reason: 'No show' })
      .eq('id', appointment.id);
    if (error) {
      await reportRefusal(error, 'no-show');
      return;
    }
    toast({
      title: ui("Status Updated"),
      description: ui('Recorded a no-show for {name}', { name: appointment.patientName }),
    });
    await fetchAppointments();
  };

  // A visit sits in the half-hour row it starts in: 9:15 under 9:00, 9:40
  // under 9:30. Matching the row's exact time drew only visits on the hour
  // or the half hour.
  const getAppointmentsForSlot = (slotTime: Date) => {
    const hour = slotTime.getHours();
    const secondHalf = slotTime.getMinutes() >= 30;
    return appointments.filter(apt => {
      const [h, m] = formatClinicTime(apt.scheduledAt, 'HH:mm').split(':').map(Number);
      return h === hour && (m! >= 30) === secondHalf;
    });
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'confirmed': return 'bg-success';
      case 'scheduled': return 'bg-info';
      // White text on the muted background was unreadable: "Completed" all but
      // vanished. The muted badges carry their own text colour.
      case 'completed': return 'bg-muted text-muted-foreground border border-border';
      case 'checked-in': return 'bg-info';
      case 'in-room': return 'bg-warning';
      case 'with-provider': return 'bg-primary';
      case 'checkout': return 'bg-success';
      case 'no-show': return 'bg-destructive';
      default: return 'bg-muted text-muted-foreground border border-border';
    }
  };

  const getStatusLabel = (status: string) => {
    switch (status) {
      case 'scheduled': return ui('Scheduled');
      case 'confirmed': return ui('Confirmed');
      case 'checked-in': return ui('Checked In');
      case 'in-room': return ui('In Room');
      case 'with-provider': return ui('With Provider');
      case 'checkout': return ui('Checkout');
      case 'completed': return ui('Completed');
      case 'no-show': return ui('No Show');
      default: return status;
    }
  };

  const getTypeIcon = (type: string) => {
    switch (type) {
      case 'telehealth': return Video;
      case 'phone': return Phone;
      case 'new-patient': return UserCheck;
      default: return Stethoscope;
    }
  };

  const getTypeLabel = (type: string) => {
    switch (type) {
      case 'new-patient': return ui('New Patient');
      case 'follow-up': return ui('Follow-up');
      case 'urgent': return ui('Urgent');
      case 'telehealth': return ui('Video visit');
      case 'phone': return ui('Phone visit');
      case 'annual-physical': return ui('Annual');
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

  const todayStats = scheduleCounts(appointments, now);

  return (
    <div className="flex-1 min-h-0 p-4 md:p-6 space-y-4 md:space-y-6 overflow-auto">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <CalendarIcon className="w-6 h-6 text-primary" />{ui("Daily Schedule")}</h1>
          <p className="text-muted-foreground mt-1">
            {format(selectedDate, 'EEEE, MMMM d, yyyy')} · {CLINIC_TIME_ZONE}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Button variant="outline" size="icon" className="touch-target" aria-label={ui("Previous day")} onClick={() => setSelectedDate(subDays(selectedDate, 1))}>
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
          >{ui("Today")}</Button>
          <Button variant="outline" size="icon" className="touch-target" aria-label={ui("Next day")} onClick={() => setSelectedDate(addDays(selectedDate, 1))}>
            <ChevronRight className="w-4 h-4" />
          </Button>
          <Button
            onClick={() => {
              setSelectedAppointmentForManage(null);
              setBookDialogOpen(true);
            }}
            className="w-full sm:w-auto min-h-11"
          >{ui("New Appointment")}</Button>
          <AppointmentImportButton onImported={() => void fetchAppointments()} />
        </div>
      </div>

      <MyVisitBookings key={user?.id} onOpenNote={onOpenNote}/>
      {user&&<ClinicBookingRoutines key={'routines:'+user.id} onOpenNote={onOpenNote}/>}

      {/* Stats */}
      <div className={cn("grid grid-cols-2 gap-3 md:gap-4", todayStats.notCheckedIn > 0 ? "md:grid-cols-5" : "md:grid-cols-4")}>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
                <CalendarIcon className="w-5 h-5 text-primary" />
              </div>
              <div>
                <p className="text-2xl font-bold">{todayStats.total}</p>
                <p className="text-sm text-muted-foreground">{ui("Total")}</p>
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
                <p className="text-sm text-muted-foreground">{ui("Checked In")}</p>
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
                <p className="text-sm text-muted-foreground">{ui("Upcoming")}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        {todayStats.notCheckedIn > 0 && (
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-warning/10 flex items-center justify-center">
                  <Clock className="w-5 h-5 text-warning" />
                </div>
                <div>
                  <p className="text-2xl font-bold">{todayStats.notCheckedIn}</p>
                  <p className="text-sm text-muted-foreground">{ui("Not checked in")}</p>
                </div>
              </div>
            </CardContent>
          </Card>
        )}
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-success/10 flex items-center justify-center">
                <Stethoscope className="w-5 h-5 text-success" />
              </div>
              <div>
                <p className="text-2xl font-bold">{todayStats.completed}</p>
                <p className="text-sm text-muted-foreground">{ui("Completed")}</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Schedule Grid */}
      <Card>
        <CardContent className="p-0">
          {visitNotesError && (
            <p role="alert" className="px-4 pt-3 text-sm text-destructive">
              {ui('Notes for the visits on this day could not be checked. Do not treat that as none.')}
            </p>
          )}
          {/* The viewport's inner box sizes to its content by default, so a visit
              card with its badges and buttons made each row wider than a phone
              and the viewport hides horizontal overflow: the status and the
              Start Encounter button were past the edge, out of reach. !block
              holds the rows to the viewport's width; the card wraps instead. */}
          <ScrollArea
            className="h-[min(28rem,calc(100dvh-14rem))] md:h-[calc(100vh-380px)] [&>[data-radix-scroll-area-viewport]>div]:!block"
            // An empty day has nothing focusable in it, so without this a
            // keyboard could not scroll the grid at all.
            viewportProps={{ tabIndex: 0, 'aria-label': ui('Schedule') }}
          >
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
                    <div className="flex-1 min-w-0 p-2 space-y-2">
                      {slotAppointments.length > 0 ? slotAppointments.map((appointment) => {
                        const Icon = getTypeIcon(appointment.appointmentType);
                        const joinLink = appointment.status !== 'completed' && appointment.status !== 'no-show'
                          && visitModality(appointment.appointmentType) === 'video'
                          ? safeCallLink(appointment.callLink)
                          : null;
                        return (
                        <div
                          key={appointment.id}
                          role="group"
                          aria-label={appointment.patientName}
                          className={cn(
                            "p-3 rounded-lg transition-colors",
                            appointment.status === 'completed' ? 'bg-muted' :
                            appointment.appointmentType === 'telehealth' ? 'bg-info/10' :
                            appointment.appointmentType === 'urgent' ? 'bg-destructive/10' :
                            appointment.appointmentType === 'new-patient' ? 'bg-success/10' :
                            'bg-info/10'
                          )}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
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
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge variant="outline" className="text-xs">
                                {getTypeLabel(appointment.appointmentType)}
                              </Badge>
                              <Badge className={cn("text-xs text-primary-foreground", getStatusColor(appointment.status))}>
                                {getStatusLabel(appointment.status)}
                              </Badge>
                              {isNotCheckedIn(appointment, now) && (
                                <Badge variant="outline" className="text-xs border-warning text-warning-foreground">
                                  {ui("Not checked in")}
                                </Badge>
                              )}
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 mt-2">
                            <div className="min-w-0 text-sm text-muted-foreground dark:text-foreground">
                              <div className="flex items-center gap-4">
                                <span>{ui('{count} min', { count: appointment.durationMinutes })}</span>
                                {appointment.notes && <span className="truncate max-w-[200px]">{appointment.notes}</span>}
                              </div>
                              {!visitNotesError && appointment.documentingNoteId && visitNotes[appointment.documentingNoteId] && !visitNotes[appointment.documentingNoteId]!.signed && (
                                <p>{ui('Note still needs signing')}</p>
                              )}
                              {!visitNotesError && appointment.documentingNoteId && !visitNotes[appointment.documentingNoteId] && (
                                <p>{ui('The note for this visit could not be checked.')}</p>
                              )}
                              {!appointment.documentingNoteId && (appointment.status === 'completed' || appointment.status === 'checkout') && (
                                <p>{ui('No note saved for this visit')}</p>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-1">
                              {joinLink && (
                                <Button asChild size="sm" variant="outline">
                                  <CallLink href={joinLink} aria-label={ui('Join call with {name}', { name: appointment.patientName })}>
                                    <Video className="w-3 h-3 mr-1" aria-hidden="true" />{ui('Join call')}
                                  </CallLink>
                                </Button>
                              )}
                              {appointment.patientId && onOpenPatient && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => onOpenPatient(appointment.patientId!)}
                                >
                                  {ui('Open the chart')}
                                </Button>
                              )}
                              {(appointment.status === 'scheduled' || appointment.status === 'confirmed') && (
                                <Button 
                                  size="sm" 
                                  variant="outline"
                                  onClick={() => handleCheckIn(appointment)}
                                >
                                  <UserCheck className="w-3 h-3 mr-1" />{ui("Check In")}</Button>
                              )}
                              {canMarkNoShow(appointment, now) && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setNoShowTarget(appointment)}
                                >{ui("No Show")}</Button>
                              )}
                              {canStartEncounter(appointment.status) && (
                                <Button
                                  size="sm"
                                  onClick={() => void startEncounter(appointment)}
                                >
                                  <Stethoscope className="w-3 h-3 mr-1" />{ui("Start Encounter")}</Button>
                              )}
                              {!visitNotesError && appointment.documentingNoteId && visitNotes[appointment.documentingNoteId] && onOpenNote && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => onOpenNote(appointment.documentingNoteId!)}
                                >
                                  {ui('Open the note')}
                                </Button>
                              )}
                              {!visitNotesError && appointment.patientId && appointment.documentingNoteId && visitNotes[appointment.documentingNoteId]?.signed && onStartLetter && (
                                <>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => onStartLetter('referral_letter', appointment.patientId!, appointment.documentingNoteId!)}
                                  >
                                    {ui('Prepare referral letter')}
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => onStartLetter('work_note', appointment.patientId!, appointment.documentingNoteId!)}
                                  >
                                    {ui('Prepare work or school note')}
                                  </Button>
                                </>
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

      <AlertDialog open={noShowTarget !== null} onOpenChange={(next) => { if (!next) setNoShowTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{ui("Record a no-show?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {ui('The appointment for {name} will be marked as a no-show. This cannot be undone.', { name: noShowTarget?.patientName ?? '' })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{ui("Keep appointment")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => noShowTarget && void recordNoShow(noShowTarget)}>
              {ui("Record no-show")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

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
