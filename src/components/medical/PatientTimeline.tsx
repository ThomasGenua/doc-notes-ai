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
import { useUiTranslation } from "@/hooks/useUiTranslation";
import { format } from "date-fns";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { parseCalendarDate } from "@/lib/calendarDate";
import { noteExcerpt, noteKind, type NoteKind } from "@/lib/timelineNotes";
import { DocumentTextReviewDialog } from './DocumentTextReviewDialog';

interface TimelineEvent {
  id: string;
  type: 'appointment' | 'note' | 'prescription' | 'lab' | 'document' | 'immunization';
  /**
   * Stored text shown as written (chief complaint, medication, test, file or
   * vaccine name), or null when the record has none and a label is shown instead.
   */
  title: string | null;
  subtitle: string | null;
  /** Stored values the interface labels at render, in the current language. */
  appointmentType?: string;
  durationMinutes?: number;
  documentCategory?: string | null;
  documentPath?: string;
  doseNumber?: number;
  date: Date;
  status?: string;
  /** For a note: signed, rejected or an unsigned draft. */
  noteKind?: NoteKind;
  isAbnormal?: boolean;
}

interface PatientTimelineProps {
  patientId: string;
  patientName: string;
}

export function PatientTimeline({ patientId, patientName }: PatientTimelineProps) {
  const { user } = useAuth();
  const ui = useUiTranslation();
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [reviewDocument, setReviewDocument] = useState<TimelineEvent | null>(null);
  useEffect(() => setReviewDocument(null), [patientId]);
  // Kinds of record that could not be read. An empty timeline that is really a
  // failed read must not look like a patient with no history.
  const [failedSources, setFailedSources] = useState<string[]>([]);

  useEffect(() => {
    if (user && patientId) {
      fetchTimelineEvents();
    }
  }, [user, patientId]);

  const fetchTimelineEvents = async () => {
    if (!user) return;
    setLoading(true);

    const allEvents: TimelineEvent[] = [];
    const failed: string[] = [];

    // Fetch appointments
    const { data: appointments, error: appointmentsError } = await supabase
      .from('appointments')
      .select('*')
      .eq('physician_id', user.id)
      .eq('patient_id', patientId)
      .order('scheduled_at', { ascending: false });

    if (appointmentsError) failed.push('appointments');
    appointments?.forEach(appt => {
      allEvents.push({
        id: appt.id,
        type: 'appointment',
        title: null,
        subtitle: appt.notes || null,
        appointmentType: appt.appointment_type,
        durationMinutes: appt.duration_minutes,
        date: new Date(appt.scheduled_at),
        status: appt.status,
      });
    });

    // Fetch notes
    const { data: notes, error: notesError } = await supabase
      .from('patient_notes')
      .select('*')
      .eq('physician_id', user.id)
      .eq('patient_id', patientId)
      .order('created_at', { ascending: false });

    if (notesError) failed.push('notes');
    notes?.forEach(note => {
      allEvents.push({
        id: note.id,
        type: 'note',
        title: note.chief_complaint || null,
        // The note's own text. `diagnosis` is the AI draft's, and stays frozen
        // there until someone has reviewed it.
        subtitle: noteExcerpt(note.notes),
        noteKind: noteKind(note),
        date: new Date(note.created_at),
      });
    });

    // Fetch prescriptions
    const { data: prescriptions, error: prescriptionsError } = await supabase
      .from('prescriptions')
      .select('*')
      .eq('physician_id', user.id)
      .eq('patient_id', patientId)
      .order('created_at', { ascending: false });

    if (prescriptionsError) failed.push('prescriptions');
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
    const { data: labs, error: labsError } = await supabase
      .from('lab_results')
      .select('*')
      .eq('physician_id', user.id)
      .eq('patient_id', patientId)
      .order('test_date', { ascending: false });

    if (labsError) failed.push('labs');
    labs?.forEach(lab => {
      allEvents.push({
        id: lab.id,
        type: 'lab',
        title: lab.test_name,
        subtitle: `${lab.value} ${lab.unit || ''}`,
        // A calendar day, read as one.
        date: parseCalendarDate(lab.test_date) ?? new Date(lab.created_at),
        isAbnormal: lab.is_abnormal,
      });
    });

    // Fetch documents
    const { data: documents, error: documentsError } = await supabase
      .from('patient_documents')
      .select('*')
      .eq('physician_id', user.id)
      .eq('patient_id', patientId)
      .order('uploaded_at', { ascending: false });

    if (documentsError) failed.push('documents');
    documents?.forEach(doc => {
      allEvents.push({
        id: doc.id,
        type: 'document',
        title: doc.file_name,
        subtitle: null,
        documentCategory: doc.category,
        documentPath: doc.file_path,
        date: new Date(doc.uploaded_at),
      });
    });

    // Fetch immunizations
    const { data: immunizations, error: immunizationsError } = await supabase
      .from('immunizations')
      .select('*')
      .eq('physician_id', user.id)
      .eq('patient_id', patientId)
      .order('administered_date', { ascending: false });

    if (immunizationsError) failed.push('immunizations');
    immunizations?.forEach(imm => {
      allEvents.push({
        id: imm.id,
        type: 'immunization',
        title: imm.vaccine_name,
        subtitle: null,
        doseNumber: imm.dose_number || 1,
        date: parseCalendarDate(imm.administered_date) ?? new Date(imm.created_at),
      });
    });

    // Sort by date
    allEvents.sort((a, b) => b.date.getTime() - a.date.getTime());
    setEvents(allEvents);
    setFailedSources(failed);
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
    if (event.isAbnormal) return 'bg-destructive text-destructive dark:bg-destructive/10';
    switch (event.type) {
      case 'appointment': return 'bg-info text-info dark:bg-info/10';
      case 'note': return 'bg-warning text-warning dark:bg-warning/10';
      case 'prescription': return 'bg-info text-info dark:bg-info/20';
      case 'lab': return 'bg-success text-success dark:bg-success/10';
      case 'document': return 'bg-info text-info dark:bg-info/10';
      case 'immunization': return 'bg-info text-info dark:bg-info/10';
      default: return 'bg-muted text-muted-foreground';
    }
  };

  // Stored values are matched against the vocabulary the app writes; anything
  // else is shown as itself rather than looked up.
  const appointmentTitle = (type: string) => {
    switch (type) {
      case 'new-patient': return ui('New patient appointment');
      case 'follow-up': return ui('Follow-up appointment');
      case 'urgent': return ui('Urgent appointment');
      case 'telehealth': return ui('Video appointment');
      case 'phone': return ui('Phone appointment');
      case 'annual-physical': return ui('Annual physical appointment');
      default: return ui('{type} appointment', { type: type.replace(/-/g, ' ') });
    }
  };

  const documentCategoryLabel = (category: string) => {
    switch (category) {
      case 'lab-report': return ui('Lab Report');
      case 'imaging': return ui('Imaging');
      case 'referral': return ui('Referral');
      case 'consent': return ui('Consent Form');
      case 'insurance': return ui('Insurance');
      case 'general': return ui('General');
      default: return category.replace('-', ' ');
    }
  };

  const appointmentStatusLabel = (status: string) => {
    switch (status) {
      case 'scheduled': return ui('Scheduled');
      case 'confirmed': return ui('Confirmed');
      case 'checked-in': return ui('Checked In');
      case 'in-room': return ui('In Room');
      case 'with-provider': return ui('With Provider');
      case 'checkout': return ui('Checkout');
      case 'completed': return ui('Completed');
      case 'cancelled': return ui('Cancelled');
      case 'no-show': return ui('No Show');
      default: return status.replace('-', ' ');
    }
  };

  const getEventTitle = (event: TimelineEvent) => {
    switch (event.type) {
      case 'appointment': return appointmentTitle(event.appointmentType ?? '');
      case 'note': return event.title ?? ui('Clinical Note');
      default: return event.title ?? '';
    }
  };

  const getEventSubtitle = (event: TimelineEvent) => {
    switch (event.type) {
      case 'appointment': return event.subtitle ?? ui('{count} min', { count: event.durationMinutes ?? 0 });
      case 'note': return event.subtitle ?? ui('No note text recorded');
      case 'document': return event.documentCategory ? documentCategoryLabel(event.documentCategory) : ui('Document');
      case 'immunization': return ui('Dose {number}', { number: event.doseNumber ?? 1 });
      default: return event.subtitle ?? '';
    }
  };

  const noteKindBadge = (kind?: NoteKind) => {
    switch (kind) {
      case 'signed':
        return <Badge variant="outline" className="text-xs">{ui('Signed')}</Badge>;
      case 'rejected':
        return <Badge variant="destructive" className="text-xs">{ui('Rejected')}</Badge>;
      case 'draft':
        return <Badge variant="secondary" className="text-xs">{ui('Unsigned draft')}</Badge>;
      default:
        return null;
    }
  };

  const getStatusBadge = (status?: string) => {
    if (!status) return null;
    const variants: Record<string, string> = {
      scheduled: 'bg-info text-info dark:bg-info/10',
      confirmed: 'bg-success text-success dark:bg-success/10',
      completed: 'bg-muted text-muted-foreground',
      cancelled: 'bg-destructive text-destructive dark:bg-destructive/10',
      'no-show': 'bg-warning text-warning dark:bg-warning/10',
    };
    return (
      <span className={cn("text-xs px-2 py-0.5 rounded-full", variants[status] || variants.scheduled)}>
        {appointmentStatusLabel(status)}
      </span>
    );
  };

  if (loading) {
    return (
      <Card>
        <CardContent className="p-6">
          <div className="flex items-center justify-center py-8">
            <div className="animate-pulse text-muted-foreground">{ui('Loading timeline...')}</div>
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
          {ui('Patient Timeline')}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {reviewDocument?.documentPath && <DocumentTextReviewDialog key={`${patientId}:${reviewDocument.id}`} patientId={patientId}
          documentId={reviewDocument.id} fileName={reviewDocument.title ?? ''} filePath={reviewDocument.documentPath} onClose={() => setReviewDocument(null)} />}
        {failedSources.length > 0 && (
          <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-md border border-warning bg-warning/10 p-3 text-sm">
            <span>{ui('Some of this history could not be loaded, so the timeline may be incomplete.')}</span>
            <Button size="sm" variant="outline" onClick={() => void fetchTimelineEvents()}>{ui('Try again')}</Button>
          </div>
        )}
        {events.length === 0 && failedSources.length > 0 ? null : events.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground">
            <Activity className="w-12 h-12 mx-auto mb-3 opacity-50" />
            <p>{ui('No timeline events for this patient')}</p>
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
                        <p className="font-medium text-foreground">{getEventTitle(event)}</p>
                        {event.status && getStatusBadge(event.status)}
                        {event.type === 'note' && noteKindBadge(event.noteKind)}
                        {event.isAbnormal && (
                          <Badge variant="destructive" className="text-xs">{ui('Abnormal')}</Badge>
                        )}
                      </div>
                      <p className="text-sm text-muted-foreground">{getEventSubtitle(event)}</p>
                      {event.type === 'document' && event.documentPath && <Button size="sm" variant="outline" onClick={() => setReviewDocument(event)}>{ui('Review document text')}</Button>}
                      <p className="text-xs text-muted-foreground mt-1">
                        {event.type === 'appointment'
                          ? ui('{date} at {time}', { date: format(event.date, 'MMM d, yyyy'), time: format(event.date, 'h:mm a') })
                          : format(event.date, 'MMM d, yyyy')}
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
