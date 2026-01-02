import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Calendar, Clock, MapPin } from 'lucide-react';
import { format, isPast, isToday, isTomorrow } from 'date-fns';

interface PatientPortalAppointmentsProps {
  patientId: string;
}

interface Appointment {
  id: string;
  scheduled_at: string;
  duration_minutes: number;
  appointment_type: string;
  status: string;
  notes?: string;
}

export default function PatientPortalAppointments({ patientId }: PatientPortalAppointmentsProps) {
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchAppointments();
  }, [patientId]);

  const fetchAppointments = async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from('appointments')
      .select('*')
      .eq('patient_id', patientId)
      .gte('scheduled_at', new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()) // Last 30 days
      .order('scheduled_at', { ascending: true });

    if (error) {
      console.error('Error fetching appointments:', error);
    } else {
      setAppointments(data || []);
    }
    setLoading(false);
  };

  const getDateLabel = (date: Date) => {
    if (isToday(date)) return 'Today';
    if (isTomorrow(date)) return 'Tomorrow';
    return format(date, 'EEEE, MMM d, yyyy');
  };

  const getStatusBadge = (appointment: Appointment) => {
    const appointmentDate = new Date(appointment.scheduled_at);
    
    if (appointment.status === 'cancelled') {
      return <Badge variant="destructive">Cancelled</Badge>;
    }
    if (appointment.status === 'completed') {
      return <Badge variant="secondary">Completed</Badge>;
    }
    if (isPast(appointmentDate)) {
      return <Badge variant="secondary">Past</Badge>;
    }
    if (isToday(appointmentDate)) {
      return <Badge className="bg-green-500 hover:bg-green-600">Today</Badge>;
    }
    return <Badge variant="outline">Scheduled</Badge>;
  };

  const getAppointmentTypeLabel = (type: string) => {
    const types: Record<string, string> = {
      'initial': 'Initial Consultation',
      'follow-up': 'Follow-up Visit',
      'annual': 'Annual Checkup',
      'urgent': 'Urgent Care',
      'telehealth': 'Telehealth',
      'procedure': 'Procedure',
    };
    return types[type] || type;
  };

  const upcomingAppointments = appointments.filter(
    a => !isPast(new Date(a.scheduled_at)) && a.status !== 'cancelled'
  );
  const pastAppointments = appointments.filter(
    a => isPast(new Date(a.scheduled_at)) || a.status === 'cancelled'
  );

  if (loading) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-muted-foreground">
          Loading appointments...
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* Upcoming Appointments */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Calendar className="h-5 w-5" />
            Upcoming Appointments
          </CardTitle>
          <CardDescription>Your scheduled visits</CardDescription>
        </CardHeader>
        <CardContent>
          {upcomingAppointments.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <Calendar className="h-12 w-12 mx-auto mb-4 opacity-50" />
              <p>No upcoming appointments</p>
              <p className="text-sm">Contact your healthcare provider to schedule a visit</p>
            </div>
          ) : (
            <div className="space-y-4">
              {upcomingAppointments.map((appointment) => {
                const date = new Date(appointment.scheduled_at);
                return (
                  <div 
                    key={appointment.id} 
                    className="border rounded-lg p-4 hover:bg-muted/50 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-2">
                          <span className="font-semibold">
                            {getAppointmentTypeLabel(appointment.appointment_type)}
                          </span>
                          {getStatusBadge(appointment)}
                        </div>
                        <div className="space-y-1 text-sm text-muted-foreground">
                          <div className="flex items-center gap-2">
                            <Calendar className="h-4 w-4" />
                            {getDateLabel(date)}
                          </div>
                          <div className="flex items-center gap-2">
                            <Clock className="h-4 w-4" />
                            {format(date, 'h:mm a')} ({appointment.duration_minutes} minutes)
                          </div>
                        </div>
                        {appointment.notes && (
                          <p className="mt-2 text-sm text-muted-foreground">
                            Note: {appointment.notes}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Past Appointments */}
      {pastAppointments.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-muted-foreground">Past Appointments</CardTitle>
            <CardDescription>Your visit history</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {pastAppointments.slice(0, 5).map((appointment) => {
                const date = new Date(appointment.scheduled_at);
                return (
                  <div 
                    key={appointment.id} 
                    className="border rounded-lg p-3 opacity-75"
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <span className="font-medium">
                          {getAppointmentTypeLabel(appointment.appointment_type)}
                        </span>
                        <div className="text-sm text-muted-foreground">
                          {format(date, 'MMM d, yyyy')} at {format(date, 'h:mm a')}
                        </div>
                      </div>
                      {getStatusBadge(appointment)}
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
