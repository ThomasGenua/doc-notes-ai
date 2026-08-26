import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { TableSkeleton } from "@/components/TableSkeleton";
import { 
  Video, 
  Phone, 
  Monitor, 
  Clock, 
  User,
  Camera,
  Mic,
  MicOff,
  VideoOff,
  PhoneOff,
  MessageSquare,
  FileText
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { format, isToday } from "date-fns";
import { toast } from "sonner";

interface TelehealthAppointment {
  id: string;
  patientName: string;
  patientId?: string;
  scheduledAt: Date;
  durationMinutes: number;
  status: string;
  notes?: string;
}

export function TelehealthView() {
  const { user } = useAuth();
  const [appointments, setAppointments] = useState<TelehealthAppointment[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeSession, setActiveSession] = useState<TelehealthAppointment | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [isVideoOff, setIsVideoOff] = useState(false);

  useEffect(() => {
    if (user) {
      fetchTelehealthAppointments();
    }
  }, [user]);

  const fetchTelehealthAppointments = async () => {
    if (!user) return;
    setLoading(true);

    try {
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const { data } = await supabase
        .from('appointments')
        .select('*')
        .eq('physician_id', user.id)
        .eq('appointment_type', 'telehealth')
        .gte('scheduled_at', today.toISOString())
        .order('scheduled_at');

      if (data) {
        setAppointments(data.map(a => ({
          id: a.id,
          patientName: a.patient_name,
          patientId: a.patient_id || undefined,
          scheduledAt: new Date(a.scheduled_at),
          durationMinutes: a.duration_minutes,
          status: a.status,
          notes: a.notes || undefined,
        })));
      }
    } catch (error) {
      console.error('Error fetching telehealth appointments:', error);
    } finally {
      setLoading(false);
    }
  };

  const startSession = (appointment: TelehealthAppointment) => {
    setActiveSession(appointment);
    toast.success(`Starting telehealth session with ${appointment.patientName}`);
  };

  const endSession = async () => {
    if (activeSession) {
      const { error } = await supabase
        .from('appointments')
        .update({ status: 'completed' })
        .eq('id', activeSession.id);

      if (error) {
        toast.error(`Session ended, but the appointment was not marked complete: ${error.message}`);
        setActiveSession(null);
        fetchTelehealthAppointments();
        return;
      }

      toast.success('Telehealth session ended');
      setActiveSession(null);
      fetchTelehealthAppointments();
    }
  };

  const todayAppointments = appointments.filter(a => isToday(a.scheduledAt));
  const upcomingAppointments = appointments.filter(a => !isToday(a.scheduledAt));

  if (activeSession) {
    return (
      <div className="flex-1 p-6 space-y-6 overflow-auto">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
              <Video className="w-6 h-6 text-primary" />
              Telehealth Session
            </h1>
            <p className="text-muted-foreground mt-1">
              {activeSession.patientName} • {format(activeSession.scheduledAt, 'h:mm a')}
            </p>
          </div>
          <Button variant="destructive" onClick={endSession}>
            <PhoneOff className="w-4 h-4 mr-2" />
            End Session
          </Button>
        </div>

        <div className="grid grid-cols-3 gap-6">
          {/* Video Area */}
          <div className="col-span-2 space-y-4">
            {/* Main Video */}
            <Card className="overflow-hidden">
              <div className="aspect-video bg-muted flex items-center justify-center relative">
                <div className="text-center">
                  <User className="w-24 h-24 text-muted-foreground mx-auto mb-4" />
                  <p className="text-xl font-medium">{activeSession.patientName}</p>
                  <p className="text-muted-foreground">Waiting for patient to join...</p>
                </div>
                
                {/* Self View */}
                <div className="absolute bottom-4 right-4 w-48 h-36 bg-background border border-border rounded-lg flex items-center justify-center">
                  <div className="text-center">
                    <Camera className="w-8 h-8 text-muted-foreground mx-auto mb-1" />
                    <p className="text-xs text-muted-foreground">Your camera</p>
                  </div>
                </div>
              </div>
            </Card>

            {/* Controls */}
            <div className="flex items-center justify-center gap-4">
              <Button 
                variant={isMuted ? "destructive" : "outline"} 
                size="icon" 
                className="w-12 h-12 rounded-full"
                onClick={() => setIsMuted(!isMuted)}
              >
                {isMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              </Button>
              <Button 
                variant={isVideoOff ? "destructive" : "outline"} 
                size="icon" 
                className="w-12 h-12 rounded-full"
                onClick={() => setIsVideoOff(!isVideoOff)}
              >
                {isVideoOff ? <VideoOff className="w-5 h-5" /> : <Video className="w-5 h-5" />}
              </Button>
              <Button variant="outline" size="icon" className="w-12 h-12 rounded-full">
                <Monitor className="w-5 h-5" />
              </Button>
              <Button variant="destructive" size="icon" className="w-12 h-12 rounded-full" onClick={endSession}>
                <PhoneOff className="w-5 h-5" />
              </Button>
            </div>
          </div>

          {/* Side Panel */}
          <div className="space-y-4">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm flex items-center gap-2">
                  <User className="w-4 h-4" />
                  Patient Info
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <p className="font-medium">{activeSession.patientName}</p>
                <p className="text-sm text-muted-foreground">
                  Appointment: {format(activeSession.scheduledAt, 'h:mm a')}
                </p>
                <p className="text-sm text-muted-foreground">
                  Duration: {activeSession.durationMinutes} minutes
                </p>
                {activeSession.notes && (
                  <p className="text-sm text-muted-foreground">
                    Notes: {activeSession.notes}
                  </p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm flex items-center gap-2">
                  <MessageSquare className="w-4 h-4" />
                  Chat
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground text-center py-8">
                  Chat with patient during session
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm flex items-center gap-2">
                  <FileText className="w-4 h-4" />
                  Quick Actions
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <Button variant="outline" className="w-full justify-start" size="sm">
                  <FileText className="w-4 h-4 mr-2" />
                  Create Visit Note
                </Button>
                <Button variant="outline" className="w-full justify-start" size="sm">
                  <Monitor className="w-4 h-4 mr-2" />
                  Share Screen
                </Button>
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 p-6 space-y-6 overflow-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <Video className="w-6 h-6 text-primary" />
            Telehealth
          </h1>
          <p className="text-muted-foreground mt-1">
            Manage virtual visits and video consultations
          </p>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
                <Video className="w-5 h-5 text-primary" />
              </div>
              <div>
                <p className="text-2xl font-bold">{todayAppointments.length}</p>
                <p className="text-sm text-muted-foreground">Today's Sessions</p>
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
                <p className="text-2xl font-bold">{upcomingAppointments.length}</p>
                <p className="text-sm text-muted-foreground">Upcoming</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-success/10 flex items-center justify-center">
                <Phone className="w-5 h-5 text-success" />
              </div>
              <div>
                <p className="text-2xl font-bold">
                  {appointments.filter(a => a.status === 'completed').length}
                </p>
                <p className="text-sm text-muted-foreground">Completed</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Today's Sessions */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Clock className="w-5 h-5" />
            Today's Telehealth Sessions
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <TableSkeleton rows={4} />
          ) : todayAppointments.length === 0 ? (
            <p className="text-muted-foreground text-center py-8">
              No telehealth sessions scheduled for today
            </p>
          ) : (
            <ScrollArea className="h-[300px]">
              <div className="space-y-3">
                {todayAppointments.map(apt => (
                  <div 
                    key={apt.id}
                    className="flex items-center justify-between p-4 border border-border rounded-lg hover:bg-accent/50 transition-colors"
                  >
                    <div className="flex items-center gap-4">
                      <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center">
                        <User className="w-5 h-5 text-primary" />
                      </div>
                      <div>
                        <p className="font-medium">{apt.patientName}</p>
                        <p className="text-sm text-muted-foreground">
                          {format(apt.scheduledAt, 'h:mm a')} • {apt.durationMinutes} min
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant={apt.status === 'confirmed' ? 'default' : 'secondary'}>
                        {apt.status}
                      </Badge>
                      <Button onClick={() => startSession(apt)}>
                        <Video className="w-4 h-4 mr-2" />
                        Start Session
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </ScrollArea>
          )}
        </CardContent>
      </Card>

      {/* Upcoming Sessions */}
      {upcomingAppointments.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Clock className="w-5 h-5" />
              Upcoming Sessions
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ScrollArea className="h-[200px]">
              <div className="space-y-3">
                {upcomingAppointments.map(apt => (
                  <div 
                    key={apt.id}
                    className="flex items-center justify-between p-4 border border-border rounded-lg"
                  >
                    <div className="flex items-center gap-4">
                      <div className="w-10 h-10 rounded-full bg-muted flex items-center justify-center">
                        <User className="w-5 h-5 text-muted-foreground" />
                      </div>
                      <div>
                        <p className="font-medium">{apt.patientName}</p>
                        <p className="text-sm text-muted-foreground">
                          {format(apt.scheduledAt, 'MMM d, h:mm a')} • {apt.durationMinutes} min
                        </p>
                      </div>
                    </div>
                    <Badge variant="outline">{apt.status}</Badge>
                  </div>
                ))}
              </div>
            </ScrollArea>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
