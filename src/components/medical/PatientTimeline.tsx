import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { 
  Calendar, 
  FileText, 
  Pill, 
  FlaskConical, 
  Activity,
  Clock,
  FolderOpen,
  Syringe
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { format } from "date-fns";
import { cn } from "@/lib/utils";

interface TimelineEvent {
  id: string;
  type: 'appointment' | 'note' | 'prescription' | 'lab' | 'document' | 'immunization';
  title: string;
  subtitle: string;
  date: Date;
  status?: string;
  isAbnormal?: boolean;
}

interface PatientTimelineProps {
  patientId: string;
  patientName: string;
}

export function PatientTimeline({ patientId, patientName }: PatientTimelineProps) {
  const { user } = useAuth();
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (user && patientId) {
      fetchTimelineEvents();
    }
  }, [user, patientId]);

  const fetchTimelineEvents = async () => {
    if (!user) return;
    setLoading(true);

    const allEvents: TimelineEvent[] = [];

    // Fetch appointments
    const { data: appointments } = await supabase
      .from('appointments')
      .select('*')
      .eq('physician_id', user.id)
      .eq('patient_id', patientId)
      .order('scheduled_at', { ascending: false });

    appointments?.forEach(appt => {
      allEvents.push({
        id: appt.id,
        type: 'appointment',
        title: `${appt.appointment_type.replace('-', ' ')} appointment`,
        subtitle: appt.notes || `${appt.duration_minutes} min`,
        date: new Date(appt.scheduled_at),
        status: appt.status,
      });
    });

    // Fetch notes
    const { data: notes } = await supabase
      .from('patient_notes')
      .select('*')
      .eq('physician_id', user.id)
      .eq('patient_id', patientId)
      .order('created_at', { ascending: false });

    notes?.forEach(note => {
      allEvents.push({
        id: note.id,
        type: 'note',
        title: note.chief_complaint || 'Clinical Note',
        subtitle: note.diagnosis || 'No diagnosis recorded',
        date: new Date(note.created_at),
      });
    });

    // Fetch prescriptions
    const { data: prescriptions } = await supabase
      .from('prescriptions')
      .select('*')
      .eq('physician_id', user.id)
      .eq('patient_id', patientId)
      .order('created_at', { ascending: false });

    prescriptions?.forEach(rx => {
      allEvents.push({
        id: rx.id,
        type: 'prescription',
        title: rx.medication_name,
        subtitle: `${rx.dosage} - ${rx.frequency}`,
        date: new Date(rx.created_at),
      });
    });

    // Fetch lab results
    const { data: labs } = await supabase
      .from('lab_results')
      .select('*')
      .eq('physician_id', user.id)
      .eq('patient_id', patientId)
      .order('test_date', { ascending: false });

    labs?.forEach(lab => {
      allEvents.push({
        id: lab.id,
        type: 'lab',
        title: lab.test_name,
        subtitle: `${lab.value} ${lab.unit || ''}`,
        date: new Date(lab.test_date),
        isAbnormal: lab.is_abnormal,
      });
    });

    // Fetch documents
    const { data: documents } = await supabase
      .from('patient_documents')
      .select('*')
      .eq('physician_id', user.id)
      .eq('patient_id', patientId)
      .order('uploaded_at', { ascending: false });

    documents?.forEach(doc => {
      allEvents.push({
        id: doc.id,
        type: 'document',
        title: doc.file_name,
        subtitle: doc.category ? doc.category.replace('-', ' ') : 'Document',
        date: new Date(doc.uploaded_at),
      });
    });

    // Fetch immunizations
    const { data: immunizations } = await supabase
      .from('immunizations')
      .select('*')
      .eq('physician_id', user.id)
      .eq('patient_id', patientId)
      .order('administered_date', { ascending: false });

    immunizations?.forEach(imm => {
      allEvents.push({
        id: imm.id,
        type: 'immunization',
        title: imm.vaccine_name,
        subtitle: `Dose ${imm.dose_number || 1}`,
        date: new Date(imm.administered_date),
      });
    });

    // Sort by date
    allEvents.sort((a, b) => b.date.getTime() - a.date.getTime());
    setEvents(allEvents);
    setLoading(false);
  };

  const getEventIcon = (type: TimelineEvent['type']) => {
    switch (type) {
      case 'appointment': return Calendar;
      case 'note': return FileText;
      case 'prescription': return Pill;
      case 'lab': return FlaskConical;
      case 'document': return FolderOpen;
      case 'immunization': return Syringe;
      default: return Activity;
    }
  };

  const getEventColor = (event: TimelineEvent) => {
    if (event.isAbnormal) return 'bg-red-100 text-red-600 dark:bg-red-900/30';
    switch (event.type) {
      case 'appointment': return 'bg-blue-100 text-blue-600 dark:bg-blue-900/30';
      case 'note': return 'bg-amber-100 text-amber-600 dark:bg-amber-900/30';
      case 'prescription': return 'bg-purple-100 text-purple-600 dark:bg-purple-900/30';
      case 'lab': return 'bg-green-100 text-green-600 dark:bg-green-900/30';
      case 'document': return 'bg-pink-100 text-pink-600 dark:bg-pink-900/30';
      case 'immunization': return 'bg-teal-100 text-teal-600 dark:bg-teal-900/30';
      default: return 'bg-muted text-muted-foreground';
    }
  };

  const getStatusBadge = (status?: string) => {
    if (!status) return null;
    const variants: Record<string, string> = {
      scheduled: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30',
      confirmed: 'bg-green-100 text-green-700 dark:bg-green-900/30',
      completed: 'bg-muted text-muted-foreground',
      cancelled: 'bg-red-100 text-red-700 dark:bg-red-900/30',
      'no-show': 'bg-amber-100 text-amber-700 dark:bg-amber-900/30',
    };
    return (
      <span className={cn("text-xs px-2 py-0.5 rounded-full", variants[status] || variants.scheduled)}>
        {status.replace('-', ' ')}
      </span>
    );
  };

  if (loading) {
    return (
      <Card>
        <CardContent className="p-6">
          <div className="flex items-center justify-center py-8">
            <div className="animate-pulse text-muted-foreground">Loading timeline...</div>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Clock className="w-5 h-5" />
          Patient Timeline
        </CardTitle>
      </CardHeader>
      <CardContent>
        {events.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground">
            <Activity className="w-12 h-12 mx-auto mb-3 opacity-50" />
            <p>No timeline events for this patient</p>
          </div>
        ) : (
          <div className="relative">
            {/* Timeline line */}
            <div className="absolute left-5 top-0 bottom-0 w-px bg-border" />

            <div className="space-y-4">
              {events.map((event, index) => {
                const Icon = getEventIcon(event.type);
                return (
                  <div key={event.id} className="relative flex gap-4 pl-2">
                    {/* Icon */}
                    <div className={cn(
                      "relative z-10 w-8 h-8 rounded-full flex items-center justify-center",
                      getEventColor(event)
                    )}>
                      <Icon className="w-4 h-4" />
                    </div>

                    {/* Content */}
                    <div className="flex-1 min-w-0 pb-4">
                      <div className="flex items-center gap-2 mb-1">
                        <p className="font-medium text-foreground">{event.title}</p>
                        {event.status && getStatusBadge(event.status)}
                        {event.isAbnormal && (
                          <Badge variant="destructive" className="text-xs">Abnormal</Badge>
                        )}
                      </div>
                      <p className="text-sm text-muted-foreground">{event.subtitle}</p>
                      <p className="text-xs text-muted-foreground mt-1">
                        {format(event.date, 'MMM d, yyyy')}
                        {event.type === 'appointment' && ` at ${format(event.date, 'h:mm a')}`}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
