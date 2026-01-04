import { useState, useEffect } from "react";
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
  Stethoscope
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { format, addDays, subDays, startOfDay, endOfDay, isSameDay, setHours, setMinutes } from "date-fns";
import { cn } from "@/lib/utils";
import { Appointment } from "@/types/medical";

interface DailyScheduleViewProps {
  onSelectAppointment: (appointment: Appointment) => void;
  onNewAppointment: () => void;
}

export function DailyScheduleView({ onSelectAppointment, onNewAppointment }: DailyScheduleViewProps) {
  const { user } = useAuth();
  const [selectedDate, setSelectedDate] = useState<Date>(new Date());
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [loading, setLoading] = useState(true);

  // Generate time slots from 7 AM to 7 PM
  const timeSlots = Array.from({ length: 24 }, (_, i) => {
    const hour = Math.floor(i / 2) + 7;
    const minutes = (i % 2) * 30;
    return setMinutes(setHours(new Date(), hour), minutes);
  }).filter(time => {
    const hour = time.getHours();
    return hour >= 7 && hour < 19;
  });

  useEffect(() => {
    if (user) {
      fetchAppointments();
    }
  }, [user, selectedDate]);

  const fetchAppointments = async () => {
    if (!user) return;
    setLoading(true);

    try {
      const dayStart = startOfDay(selectedDate);
      const dayEnd = endOfDay(selectedDate);

      const { data } = await supabase
        .from('appointments')
        .select('*')
        .eq('physician_id', user.id)
        .gte('scheduled_at', dayStart.toISOString())
        .lte('scheduled_at', dayEnd.toISOString())
        .neq('status', 'cancelled')
        .order('scheduled_at');

      if (data) {
        setAppointments(data.map(a => ({
          id: a.id,
          patientId: a.patient_id || undefined,
          patientName: a.patient_name,
          appointmentType: a.appointment_type as any,
          scheduledAt: new Date(a.scheduled_at),
          durationMinutes: a.duration_minutes,
          status: a.status as any,
          notes: a.notes || undefined,
          createdAt: new Date(a.created_at),
          updatedAt: new Date(a.updated_at),
        })));
      }
    } catch (error) {
      console.error('Error fetching appointments:', error);
    } finally {
      setLoading(false);
    }
  };

  const getAppointmentForSlot = (slotTime: Date) => {
    return appointments.find(apt => {
      const aptStart = apt.scheduledAt;
      const aptEnd = new Date(aptStart.getTime() + apt.durationMinutes * 60000);
      const slotHour = slotTime.getHours();
      const slotMinutes = slotTime.getMinutes();
      const aptHour = aptStart.getHours();
      const aptMinutes = aptStart.getMinutes();
      
      return aptHour === slotHour && aptMinutes === slotMinutes;
    });
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'confirmed': return 'bg-green-500';
      case 'scheduled': return 'bg-blue-500';
      case 'completed': return 'bg-muted';
      case 'checked-in': return 'bg-purple-500';
      case 'no-show': return 'bg-destructive';
      default: return 'bg-muted';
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

  const todayStats = {
    total: appointments.length,
    completed: appointments.filter(a => a.status === 'completed').length,
    upcoming: appointments.filter(a => a.status === 'scheduled' || a.status === 'confirmed').length,
    checkedIn: appointments.filter(a => (a.status as string) === 'checked-in').length,
  };

  return (
    <div className="flex-1 p-6 space-y-6 overflow-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <CalendarIcon className="w-6 h-6 text-primary" />
            Daily Schedule
          </h1>
          <p className="text-muted-foreground mt-1">
            {format(selectedDate, 'EEEE, MMMM d, yyyy')}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="icon" onClick={() => setSelectedDate(subDays(selectedDate, 1))}>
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
            onClick={() => setSelectedDate(new Date())}
            className={cn(isSameDay(selectedDate, new Date()) && "bg-primary text-primary-foreground")}
          >
            Today
          </Button>
          <Button variant="outline" size="icon" onClick={() => setSelectedDate(addDays(selectedDate, 1))}>
            <ChevronRight className="w-4 h-4" />
          </Button>
          <Button onClick={onNewAppointment}>
            New Appointment
          </Button>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-4 gap-4">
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
              <div className="w-10 h-10 rounded-lg bg-purple-500/10 flex items-center justify-center">
                <UserCheck className="w-5 h-5 text-purple-500" />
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
              <div className="w-10 h-10 rounded-lg bg-blue-500/10 flex items-center justify-center">
                <Clock className="w-5 h-5 text-blue-500" />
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
              <div className="w-10 h-10 rounded-lg bg-green-500/10 flex items-center justify-center">
                <Stethoscope className="w-5 h-5 text-green-500" />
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
          <ScrollArea className="h-[calc(100vh-380px)]">
            <div className="divide-y divide-border">
              {timeSlots.map((slot, index) => {
                const appointment = getAppointmentForSlot(slot);
                const Icon = appointment ? getTypeIcon(appointment.appointmentType) : null;
                
                return (
                  <div 
                    key={index}
                    className={cn(
                      "flex items-stretch min-h-[60px]",
                      appointment && "bg-accent/30"
                    )}
                  >
                    {/* Time Column */}
                    <div className="w-20 flex-shrink-0 p-3 text-sm text-muted-foreground border-r border-border flex items-center">
                      {format(slot, 'h:mm a')}
                    </div>
                    
                    {/* Content Column */}
                    <div className="flex-1 p-2">
                      {appointment ? (
                        <div 
                          className={cn(
                            "p-3 rounded-lg cursor-pointer transition-colors hover:opacity-90",
                            appointment.status === 'completed' ? 'bg-muted' :
                            appointment.appointmentType === 'telehealth' ? 'bg-purple-100 dark:bg-purple-900' :
                            appointment.appointmentType === 'urgent' ? 'bg-red-100 dark:bg-red-900' :
                            appointment.appointmentType === 'new-patient' ? 'bg-green-100 dark:bg-green-900' :
                            'bg-blue-100 dark:bg-blue-900'
                          )}
                          onClick={() => onSelectAppointment(appointment)}
                        >
                          <div className="flex items-start justify-between">
                            <div className="flex items-center gap-2">
                              {Icon && <Icon className="w-4 h-4" />}
                              <span className="font-medium">{appointment.patientName}</span>
                            </div>
                            <div className="flex items-center gap-2">
                              <Badge variant="outline" className="text-xs">
                                {getTypeLabel(appointment.appointmentType)}
                              </Badge>
                              <div className={cn("w-2 h-2 rounded-full", getStatusColor(appointment.status))} />
                            </div>
                          </div>
                          <div className="text-sm text-muted-foreground mt-1 flex items-center gap-4">
                            <span>{appointment.durationMinutes} min</span>
                            <span className="capitalize">{appointment.status}</span>
                            {appointment.notes && <span className="truncate">{appointment.notes}</span>}
                          </div>
                        </div>
                      ) : (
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
    </div>
  );
}
