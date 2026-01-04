import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Calendar, Clock, Plus, Loader2 } from 'lucide-react';
import { format, isPast, isToday, isTomorrow, addDays, setHours, setMinutes, startOfDay } from 'date-fns';
import { toast } from 'sonner';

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
  physician_id?: string;
}

const appointmentTypes = [
  { value: 'follow-up', label: 'Follow-up Visit', duration: 15 },
  { value: 'annual', label: 'Annual Checkup', duration: 30 },
  { value: 'telehealth', label: 'Telehealth Visit', duration: 20 },
];

const timeSlots = [
  '09:00', '09:30', '10:00', '10:30', '11:00', '11:30',
  '13:00', '13:30', '14:00', '14:30', '15:00', '15:30', '16:00'
];

export default function PatientPortalAppointments({ patientId }: PatientPortalAppointmentsProps) {
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [loading, setLoading] = useState(true);
  const [showBooking, setShowBooking] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [bookingData, setBookingData] = useState({
    type: '',
    date: '',
    time: '',
    notes: '',
  });
  const [physicianId, setPhysicianId] = useState<string | null>(null);

  useEffect(() => {
    fetchAppointments();
  }, [patientId]);

  const fetchAppointments = async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from('appointments')
      .select('*')
      .eq('patient_id', patientId)
      .gte('scheduled_at', new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString())
      .order('scheduled_at', { ascending: true });

    if (error) {
      console.error('Error fetching appointments:', error);
    } else {
      setAppointments(data || []);
      // Get the physician from existing appointments
      if (data && data.length > 0 && data[0].physician_id) {
        setPhysicianId(data[0].physician_id);
      }
    }
    setLoading(false);
  };

  const getAvailableDates = () => {
    const dates = [];
    for (let i = 1; i <= 14; i++) {
      const date = addDays(new Date(), i);
      // Skip weekends
      if (date.getDay() !== 0 && date.getDay() !== 6) {
        dates.push(date);
      }
    }
    return dates;
  };

  const handleBookAppointment = async () => {
    if (!bookingData.type || !bookingData.date || !bookingData.time) {
      toast.error('Please fill in all required fields');
      return;
    }

    if (!physicianId) {
      toast.error('No provider found. Please contact the office.');
      return;
    }

    setIsSubmitting(true);
    try {
      const [hours, minutes] = bookingData.time.split(':').map(Number);
      const appointmentDate = setMinutes(setHours(new Date(bookingData.date), hours), minutes);
      const appointmentType = appointmentTypes.find(t => t.value === bookingData.type);

      // Get patient name
      const { data: patient } = await supabase
        .from('patients')
        .select('first_name, last_name')
        .eq('id', patientId)
        .single();

      const { error } = await supabase.from('appointments').insert({
        patient_id: patientId,
        patient_name: patient ? `${patient.first_name} ${patient.last_name}` : 'Unknown',
        physician_id: physicianId,
        scheduled_at: appointmentDate.toISOString(),
        appointment_type: bookingData.type,
        duration_minutes: appointmentType?.duration || 15,
        status: 'scheduled',
        notes: bookingData.notes || null,
      });

      if (error) throw error;

      toast.success('Appointment booked successfully!');
      setShowBooking(false);
      setBookingData({ type: '', date: '', time: '', notes: '' });
      fetchAppointments();
    } catch (error) {
      console.error('Booking error:', error);
      toast.error('Failed to book appointment');
    } finally {
      setIsSubmitting(false);
    }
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
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Calendar className="h-5 w-5" />
                Upcoming Appointments
              </CardTitle>
              <CardDescription>Your scheduled visits</CardDescription>
            </div>
            <Dialog open={showBooking} onOpenChange={setShowBooking}>
              <DialogTrigger asChild>
                <Button size="sm">
                  <Plus className="w-4 h-4 mr-2" />
                  Book Appointment
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Book an Appointment</DialogTitle>
                  <DialogDescription>
                    Schedule a visit with your healthcare provider
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-4 pt-4">
                  <div className="space-y-2">
                    <Label>Appointment Type *</Label>
                    <Select 
                      value={bookingData.type} 
                      onValueChange={(v) => setBookingData({ ...bookingData, type: v })}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Select type" />
                      </SelectTrigger>
                      <SelectContent>
                        {appointmentTypes.map((type) => (
                          <SelectItem key={type.value} value={type.value}>
                            {type.label} ({type.duration} min)
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label>Date *</Label>
                    <Select 
                      value={bookingData.date} 
                      onValueChange={(v) => setBookingData({ ...bookingData, date: v })}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Select date" />
                      </SelectTrigger>
                      <SelectContent>
                        {getAvailableDates().map((date) => (
                          <SelectItem key={date.toISOString()} value={date.toISOString()}>
                            {format(date, 'EEEE, MMM d, yyyy')}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label>Time *</Label>
                    <Select 
                      value={bookingData.time} 
                      onValueChange={(v) => setBookingData({ ...bookingData, time: v })}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Select time" />
                      </SelectTrigger>
                      <SelectContent>
                        {timeSlots.map((time) => (
                          <SelectItem key={time} value={time}>
                            {format(setMinutes(setHours(new Date(), parseInt(time.split(':')[0])), parseInt(time.split(':')[1])), 'h:mm a')}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label>Notes (optional)</Label>
                    <Input
                      value={bookingData.notes}
                      onChange={(e) => setBookingData({ ...bookingData, notes: e.target.value })}
                      placeholder="Reason for visit or any concerns"
                    />
                  </div>

                  <Button 
                    className="w-full" 
                    onClick={handleBookAppointment}
                    disabled={isSubmitting}
                  >
                    {isSubmitting ? (
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    ) : (
                      <Calendar className="w-4 h-4 mr-2" />
                    )}
                    {isSubmitting ? 'Booking...' : 'Book Appointment'}
                  </Button>
                </div>
              </DialogContent>
            </Dialog>
          </div>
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
