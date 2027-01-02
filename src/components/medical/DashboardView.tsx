import { WorkspaceResources } from './WorkspaceResources';
import { useEffect, useState, useCallback } from "react";
import { CallLink } from './CallLink';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { 
  Calendar, 
  FileText, 
  Users, 
  Pill, 
  Plus, 
  Clock, 
  TrendingUp,
  Activity,
  AlertCircle,
  CheckSquare,
  AlertTriangle,
  ListChecks,
  Sparkles,
  Video,
} from "lucide-react";
import { PreChartBriefDialog } from "./PreChartBriefDialog";
import { SafetyInbox } from './SafetyInbox';
import { MorningChangeList } from './MorningChangeList';
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useDemoMode, DEMO_USER } from "@/hooks/useDemoMode";
import { format } from "date-fns";
import { clinicDayRange, clinicToday, formatClinicTime, formatUiCalendarDate } from "@/lib/clinicTime";
import { isOverdueDate } from "@/lib/followUpDates";
import { ViewType, Task, Patient, Appointment } from "@/types/medical";
import { BookAppointmentDialog } from "./BookAppointmentDialog";
import { isViewEnabled } from "@/lib/viewReadiness";
import { canFinishVisit, canOfferCheckIn, canOfferCheckout, canOfferInRoom } from "@/lib/appointmentStatus";
import { canCancelVisit, canMarkNoShow } from "@/lib/scheduleDay";
import { safeCallLink, visitModality } from "@/lib/virtualVisit";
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
import { ClinicalAlertsWidget } from "./ClinicalAlertsWidget";
import { PrescriptionRenewalQueue } from "./PrescriptionRenewalQueue";
import { AbnormalLabsWidget } from "./AbnormalLabsWidget";
import { PinnedPatientsWidget } from "./PinnedPatientsWidget";
import { OnboardingChecklist } from "./OnboardingChecklist";
import { FirstVisitGuide } from "./FirstVisitGuide";
import { DueTaskReminders } from './DueTaskReminders';
import { UnsignedNotesReminder } from './UnsignedNotesReminder';
import { PreChartQueue } from './PreChartQueue';
import { TeamHandoffPanel } from './TeamHandoffPanel';
import { PracticeWorkPanel } from './PracticeWorkPanel';
import { WorkbenchConsultInbox } from './WorkbenchConsultInbox';
import {ClinicPrograms} from './ClinicPrograms';
import { ClinicCentre } from './ClinicCentre';
import { WorkloadPanel } from './WorkloadPanel';
import {ClinicOutcomesPanel} from './ClinicOutcomesPanel';
import {ClinicPilotPanel} from './ClinicPilotPanel';
import { ClinicActionInbox } from './ClinicActionInbox';
import { PracticeInvitations } from './PracticeInvitations';
import { ReviewTimeSummary } from './ReviewTimeSummary';
import { useUiLanguage, useUiTranslation } from '@/hooks/useUiTranslation';

interface DashboardViewProps {
  onNavigate: (view: ViewType) => void;
  onNewNote: () => void;
  onNewTask: () => void;
  onSelectPatient?: (patient: Patient) => void;
  /** Opens the chart an alert is about, from the patient's id alone. */
  onOpenPatient?: (patientId: string) => void;
  /** Opens a clinical note the pre-visit brief points at. */
  onOpenNote?: (noteId: string) => void;
  /**
   * Opens the scribe for a visit on today's book. The visit's type goes too, so
   * the scribe can listen to a video call from the start. False means the
   * schedule refused and the list should reload.
   */
  onStartVisit?: (appointmentId: string, patientId: string | null, appointmentType: string) => void | Promise<void | boolean>;
  /** Marks a scheduled visit as arrived. Resolves true only when the schedule accepted it. */
  onCheckIn?: (appointmentId: string, patientName: string) => Promise<boolean>;
  /** Marks a visit finished once its note is signed. Resolves true only when the schedule accepted it. */
  onFinishVisit?: (appointmentId: string, patientName: string) => Promise<boolean>;
  /** Moves a checked-in patient into a room. Resolves true only when the schedule accepted it. */
  onRoomPatient?: (appointmentId: string, patientName: string) => Promise<boolean>;
  /** Records a no-show for a booked visit whose time has passed. Resolves true only when the schedule accepted it. */
  onNoShow?: (appointmentId: string, patientName: string) => Promise<boolean>;
  /** Sends a patient who is with the clinician to checkout. Resolves true only when the schedule accepted it. */
  onCheckout?: (appointmentId: string, patientName: string) => Promise<boolean>;
  /** Cancels a visit the status rules still allow. Resolves true only when the schedule accepted it. */
  onCancel?: (appointmentId: string, patientName: string) => Promise<boolean>;
  /** Charts the booking dialog can attach a moved visit to. */
  patients?: Patient[];
}

interface DashboardStats {
  todayAppointments: number;
  totalPatients: number;
  pendingNotes: number;
  recentPrescriptions: number;
}

interface RecentActivity {
  id: string;
  type: 'appointment' | 'note' | 'prescription' | 'patient';
  /** Interface copy, a catalog source string. Set instead of `title` when the line is ours, not the record's. */
  label?: string;
  title: string;
  subtitle: string;
  timestamp: Date;
}

export function DashboardView({ onNavigate, onNewNote, onNewTask, onSelectPatient, onOpenPatient, onOpenNote, onStartVisit, onCheckIn, onFinishVisit, onRoomPatient, onNoShow, onCheckout, onCancel, patients = [] }: DashboardViewProps) {
  const ui = useUiTranslation();
  const interfaceLanguage = useUiLanguage();
  const { user } = useAuth();
  const { isDemoMode } = useDemoMode();
  const effectiveUser = isDemoMode ? DEMO_USER : user;
  const [stats, setStats] = useState<DashboardStats>({
    todayAppointments: 0,
    totalPatients: 0,
    pendingNotes: 0,
    recentPrescriptions: 0,
  });
  // Until the patient count arrives, zero is not a fact: without this, every
  // clinician's dashboard would open on the empty-practice guide for a moment,
  // and a count that failed to load would read as an empty practice.
  const [patientsCounted, setPatientsCounted] = useState(false);
  const [recentActivity, setRecentActivity] = useState<RecentActivity[]>([]);
  const [upcomingAppointments, setUpcomingAppointments] = useState<any[]>([]);
  const [todayVisits, setTodayVisits] = useState<Array<{
    id: string;
    patientId: string | null;
    patientName: string;
    scheduledAt: string;
    appointmentType: string;
    status: string;
    documentingNoteId: string | null;
    durationMinutes: number;
    callLink: string | null;
  }>>([]);
  const [visitNotes, setVisitNotes] = useState<Record<string, { signed: boolean }>>({});
  const [visitNotesError, setVisitNotesError] = useState(false);
  const [pendingTasks, setPendingTasks] = useState<Task[]>([]);
  const [checkingInId, setCheckingInId] = useState<string | null>(null);
  const [startingId, setStartingId] = useState<string | null>(null);
  const [finishingId, setFinishingId] = useState<string | null>(null);
  const [roomingId, setRoomingId] = useState<string | null>(null);
  const [recordingNoShowId, setRecordingNoShowId] = useState<string | null>(null);
  const [checkingOutId, setCheckingOutId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [noShowTarget, setNoShowTarget] = useState<{ id: string; patientName: string } | null>(null);
  const [cancelTarget, setCancelTarget] = useState<{ id: string; patientName: string } | null>(null);
  const [rescheduleVisit, setRescheduleVisit] = useState<Appointment | null>(null);
  const visitWriteId = checkingInId ?? finishingId ?? startingId ?? roomingId ?? recordingNoShowId ?? checkingOutId ?? cancellingId;
  const [briefApptId, setBriefApptId] = useState<string | null>(null);
  const [briefPatientName, setBriefPatientName] = useState<string>("");

  useEffect(() => {
    // Demo mode goes through the same fetch path; the backend shim serves
    // fixtures, so there is no separate hardcoded demo dashboard to drift.
    if (effectiveUser) {
      fetchDashboardData();
      fetchPendingTasks();
    }
  }, [effectiveUser?.id]);

  const fetchDashboardData = async () => {
    if (!effectiveUser) return;

    // The clinic's day, not the device's: a phone set to another zone counted
    // yesterday evening's or tomorrow morning's visits as today's, and the
    // schedule screen disagreed with this tile.
    const { start: dayStart, end: dayEnd } = clinicDayRange(clinicToday());

    // Fetch today's appointments. A cancelled visit is not one, here or on the
    // schedule.
    const { data: todayAppts } = await supabase
      .from('appointments')
      .select('id, patient_id, patient_name, scheduled_at, appointment_type, status, documenting_note_id, duration_minutes, call_link')
      .eq('physician_id', effectiveUser.id)
      .gte('scheduled_at', dayStart.toISOString())
      .lt('scheduled_at', dayEnd.toISOString())
      .neq('status', 'cancelled');

    // Fetch upcoming appointments (next 5), not counting cancelled ones.
    const { data: upcoming } = await supabase
      .from('appointments')
      .select('*')
      .eq('physician_id', effectiveUser.id)
      .gte('scheduled_at', new Date().toISOString())
      .neq('status', 'cancelled')
      .order('scheduled_at', { ascending: true })
      .limit(5);

    // Fetch total patients
    const { count: patientCount } = await supabase
      .from('patients')
      .select('*', { count: 'exact', head: true })
      .eq('physician_id', effectiveUser.id)
      .is('archived_at', null);

    // Fetch recent notes count (last 7 days)
    const weekAgo = new Date();
    weekAgo.setDate(weekAgo.getDate() - 7);
    const { count: notesCount } = await supabase
      .from('patient_notes')
      .select('*', { count: 'exact', head: true })
      .eq('physician_id', effectiveUser.id)
      .gte('created_at', weekAgo.toISOString());

    // Fetch recent prescriptions (last 30 days)
    const monthAgo = new Date();
    monthAgo.setDate(monthAgo.getDate() - 30);
    const { count: rxCount } = await supabase
      .from('prescriptions')
      .select('*', { count: 'exact', head: true })
      .eq('physician_id', effectiveUser.id)
      .gte('created_at', monthAgo.toISOString());

    const visits = (todayAppts ?? [])
      .filter((row) => row.patient_name && row.scheduled_at)
      .map((row) => ({
        id: row.id,
        patientId: row.patient_id ?? null,
        patientName: row.patient_name,
        scheduledAt: row.scheduled_at,
        appointmentType: row.appointment_type ?? 'follow-up',
        status: row.status ?? 'scheduled',
        documentingNoteId: typeof row.documenting_note_id === 'string' && row.documenting_note_id ? row.documenting_note_id : null,
        durationMinutes: typeof row.duration_minutes === 'number' && row.duration_minutes > 0 ? row.duration_minutes : 30,
        callLink: typeof row.call_link === 'string' && row.call_link ? row.call_link : null,
      }))
      .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
    const noteIds = [...new Set(visits.map((visit) => visit.documentingNoteId).filter((id): id is string => Boolean(id)))];
    let notes: Record<string, { signed: boolean }> = {};
    let notesFailed = false;
    if (noteIds.length > 0) {
      // Status only. The list must not receive the note, the complaint, or the plan.
      const { data: noteRows, error: noteError } = await supabase
        .from('patient_notes')
        .select('id, status, signed_at')
        .eq('physician_id', effectiveUser.id)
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
    setTodayVisits(visits);
    setVisitNotes(notesFailed ? {} : notes);
    setVisitNotesError(notesFailed);

    setStats({
      todayAppointments: todayAppts?.length || 0,
      totalPatients: patientCount || 0,
      pendingNotes: notesCount || 0,
      recentPrescriptions: rxCount || 0,
    });
    setPatientsCounted(typeof patientCount === 'number');

    setUpcomingAppointments(upcoming || []);

    // Build recent activity
    const activities: RecentActivity[] = [];
    
    const { data: recentNotes } = await supabase
      .from('patient_notes')
      .select('id, patient_name, updated_at')
      .eq('physician_id', effectiveUser.id)
      .order('updated_at', { ascending: false })
      .limit(3);

    recentNotes?.forEach(note => {
      activities.push({
        id: note.id,
        type: 'note',
        title: 'Note updated',
        label: 'Note updated',
        subtitle: note.patient_name,
        timestamp: new Date(note.updated_at),
      });
    });

    const { data: recentRx } = await supabase
      .from('prescriptions')
      .select('id, patient_name, medication_name, created_at')
      .eq('physician_id', effectiveUser.id)
      .order('created_at', { ascending: false })
      .limit(3);

    recentRx?.forEach(rx => {
      activities.push({
        id: rx.id,
        type: 'prescription',
        title: rx.medication_name,
        subtitle: rx.patient_name,
        timestamp: new Date(rx.created_at),
      });
    });

    activities.sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
    setRecentActivity(activities.slice(0, 5));
  };

  const fetchPendingTasks = async () => {
    if (!effectiveUser) return;

    const { data } = await supabase
      .from('tasks')
      .select('*')
      .eq('physician_id', effectiveUser.id)
      .in('status', ['pending', 'in-progress'])
      .order('due_date', { ascending: true, nullsFirst: false })
      .limit(5);

    if (data) {
      setPendingTasks(data.map(task => ({
        id: task.id,
        patientId: task.patient_id || undefined,
        patientName: task.patient_name || undefined,
        title: task.title,
        description: task.description || undefined,
        taskType: task.task_type as Task['taskType'],
        priority: task.priority as Task['priority'],
        status: task.status as Task['status'],
        // A `date` column kept as its calendar string: parsing it makes
        // every task due today read as overdue west of Greenwich.
        dueDate: task.due_date ? String(task.due_date).slice(0, 10) : undefined,
        completedAt: task.completed_at ? new Date(task.completed_at) : undefined,
        createdAt: new Date(task.created_at),
        updatedAt: new Date(task.updated_at),
      })));
    }
  };

  const isOverdue = (task: Task) => {
    if (!task.dueDate) return false;
    return isOverdueDate(task.dueDate);
  };

  const getPriorityColor = (priority: Task['priority']) => {
    switch (priority) {
      case 'urgent': return 'bg-destructive text-destructive-foreground';
      case 'high': return 'bg-warning text-primary-foreground';
      case 'medium': return 'bg-warning text-primary-foreground';
      case 'low': return 'bg-muted text-muted-foreground';
    }
  };

  // Each tile and action declares the view it leads to, so the same rule the
  // sidebar applies can be applied here: do not offer a route the build will
  // refuse. Without this the landing screen is mostly dead ends — a clinician
  // clicks "Today's Appointments" and lands on "not part of the pilot", which
  // is a worse first impression than the tile not being there.
  const statCards = [
    {
      title: "Today's Appointments",
      view: 'daily-schedule' as ViewType,
      value: stats.todayAppointments,
      icon: Calendar,
      color: "text-primary",
      bgColor: "bg-primary/10",
      onClick: () => onNavigate('daily-schedule'),
    },
    {
      title: "Total Patients",
      view: 'patients' as ViewType,
      value: stats.totalPatients,
      icon: Users,
      color: "text-info",
      bgColor: "bg-info/10",
      onClick: () => onNavigate('patients'),
    },
    {
      title: "Notes This Week",
      view: 'notes' as ViewType,
      value: stats.pendingNotes,
      icon: FileText,
      color: "text-warning",
      bgColor: "bg-warning/10",
      onClick: () => onNavigate('notes'),
    },
    {
      title: "Prescriptions (30d)",
      view: 'prescriptions' as ViewType,
      value: stats.recentPrescriptions,
      icon: Pill,
      color: "text-info",
      bgColor: "bg-info/10",
      onClick: () => onNavigate('prescriptions'),
    },
  ].filter((card) => isViewEnabled(card.view));

  const quickActions = [
    // The handlers navigate rather than open a dialog, so each names its
    // destination: New Appointment opens the daily schedule (the form is
    // still unreviewed), handleNewNote to note-detail, handleNewTask to
    // task-form (Index.tsx).
    { label: "New Appointment", view: 'daily-schedule' as ViewType, icon: Calendar, onClick: () => onNavigate('daily-schedule') },
    { label: "New Note", view: 'note-detail' as ViewType, icon: FileText, onClick: onNewNote },
    { label: "New Task", view: 'task-form' as ViewType, icon: CheckSquare, onClick: onNewTask },
    { label: "End of Day", view: 'day-closeout' as ViewType, icon: ListChecks, onClick: () => onNavigate('day-closeout') },
    { label: "AI Assistant", view: 'chat' as ViewType, icon: Activity, onClick: () => onNavigate('chat') },
  ].filter((action) => isViewEnabled(action.view));

  const getActivityIcon = (type: string) => {
    switch (type) {
      case 'appointment': return Calendar;
      case 'note': return FileText;
      case 'prescription': return Pill;
      case 'patient': return Users;
      default: return Activity;
    }
  };

  return (
    <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-semibold text-foreground">{ui("Dashboard")}</h1>
        <p className="text-muted-foreground">{ui("Welcome back, Dr. {name}", { name: effectiveUser?.user_metadata?.full_name || effectiveUser?.email?.split('@')[0] || "" })}</p>
      </div>

      {!isDemoMode && isViewEnabled('research') && <WorkspaceResources openResearch={() => onNavigate('research')} openSettings={() => onNavigate('settings')}/>}

      {/* Onboarding checklist (first-run) */}
      {!isDemoMode && user?.id && <SafetyInbox key={'safety-'+user.id} onOpenPatient={onOpenPatient}/>}
      {!isDemoMode && user?.id && <MorningChangeList key={user.id} onOpenPatient={onOpenPatient}/>}
      {!isDemoMode && user?.id && <ClinicCentre key={'reviews-'+user.id} onOpenPatient={onOpenPatient} onResearch={isViewEnabled('research')?()=>onNavigate('research'):undefined}/>}
      {!isDemoMode && user?.id && <WorkloadPanel key={'workload-' + user.id} />}
      {!isDemoMode && user?.id && <ClinicOutcomesPanel key={'outcomes-'+user.id} onNavigate={onNavigate} />}
      {!isDemoMode && <TeamHandoffPanel />}
      {!isDemoMode && <PracticeWorkPanel />}
      {!isDemoMode && <WorkbenchConsultInbox />}
      {!isDemoMode && user?.id && <ClinicPrograms key={'protocols-'+user.id} onOpenPatient={onOpenPatient}/>}
      {!isDemoMode && <ClinicPilotPanel />}
      {!isDemoMode && <ClinicActionInbox onOpenPatient={onOpenPatient} />}
      {!isDemoMode && <PracticeInvitations />}
      <OnboardingChecklist />
      {!isDemoMode && patientsCounted && stats.totalPatients === 0 && (
        <FirstVisitGuide onAddPatient={() => onNavigate('patients')} onOpenSchedule={() => onNavigate('daily-schedule')} />
      )}
      {!isDemoMode && onOpenNote && <UnsignedNotesReminder onOpenNote={onOpenNote} />}
      {!isDemoMode && onOpenNote && <DueTaskReminders onOpenNote={onOpenNote} />}
      {!isDemoMode && onOpenNote && <PreChartQueue onOpenNote={onOpenNote} />}

      {isViewEnabled('daily-schedule') && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <CardTitle as="h2" className="text-lg">{ui("Today's visits")}</CardTitle>
            <Button variant="ghost" size="sm" onClick={() => onNavigate('daily-schedule')}>
              {ui("Open schedule")}
            </Button>
          </CardHeader>
          <CardContent>
            {todayVisits.length === 0 ? (
              <div className="text-center py-6 text-muted-foreground">
                <Calendar className="w-8 h-8 mx-auto mb-2 opacity-50" />
                <p className="text-sm">{ui("Nothing booked today")}</p>
              </div>
            ) : (
              <>
                {visitNotesError && (
                  <p role="alert" className="mb-3 text-sm text-destructive">
                    {ui("Notes for today's visits could not be checked. Do not treat that as none.")}
                  </p>
                )}
                <ul className="space-y-2" aria-label={ui("Today's visits")}>
                  {todayVisits.map((visit) => {
                    const canStart = visit.status !== 'completed' && visit.status !== 'no-show' && visit.status !== 'cancelled';
                    const canCheckIn = Boolean(onCheckIn) && canOfferCheckIn(visit.status);
                    const finished = visit.status === 'completed' || visit.status === 'checkout';
                    const note = visit.documentingNoteId ? visitNotes[visit.documentingNoteId] : undefined;
                    const canFinish = Boolean(onFinishVisit) && canFinishVisit(visit.status) && !visitNotesError && Boolean(note?.signed);
                    const canRoom = Boolean(onRoomPatient) && canOfferInRoom(visit.status);
                    const canCheckout = Boolean(onCheckout) && canOfferCheckout(visit.status);
                    const canCancel = Boolean(onCancel) && canCancelVisit(visit.status);
                    const canReschedule = visit.status === 'scheduled' || visit.status === 'confirmed';
                    const modality = visitModality(visit.appointmentType);
                    const joinLink = canStart && modality === 'video' ? safeCallLink(visit.callLink) : null;
                    const canNoShow = Boolean(onNoShow) && canMarkNoShow(
                      { status: visit.status, scheduledAt: new Date(visit.scheduledAt) },
                      new Date(),
                    );
                    const arrival = visit.status === 'checked-in'
                      ? ui('Checked In')
                      : visit.status === 'in-room'
                        ? ui('In Room')
                        : visit.status === 'with-provider'
                          ? ui('With Provider')
                          : visit.status === 'checkout'
                            ? ui('Checkout')
                            : visit.status === 'completed'
                              ? ui('Completed')
                              : visit.status === 'no-show'
                                ? ui('No Show')
                                : null;
                    return (
                      <li key={visit.id} className="flex flex-wrap items-center gap-3 rounded-lg bg-muted/50 p-3">
                        <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                          <Clock className="w-5 h-5 text-primary" />
                        </div>
                        <div className="min-w-0 flex-1 basis-48">
                          <p className="truncate font-medium text-foreground">{visit.patientName}</p>
                          <p className="text-sm text-muted-foreground">
                            {formatClinicTime(new Date(visit.scheduledAt), 'h:mm a')}
                            {modality ? ` · ${modality === 'video' ? ui('Video visit') : ui('Phone visit')}` : ''}
                            {arrival ? ` · ${arrival}` : ''}
                          </p>
                          {!visitNotesError && note && !note.signed && (
                            <p className="text-sm text-muted-foreground">{ui('Note still needs signing')}</p>
                          )}
                          {!visitNotesError && visit.documentingNoteId && !note && (
                            <p className="text-sm text-muted-foreground">{ui('The note for this visit could not be checked.')}</p>
                          )}
                          {!visit.documentingNoteId && finished && (
                            <p className="text-sm text-muted-foreground">{ui('No note saved for this visit')}</p>
                          )}
                        </div>
                        {canReschedule && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="shrink-0 min-h-11"
                            disabled={visitWriteId !== null}
                            onClick={() => {
                              const when = new Date(visit.scheduledAt);
                              setRescheduleVisit({
                                id: visit.id,
                                patientId: visit.patientId ?? undefined,
                                patientName: visit.patientName,
                                appointmentType: (visit.appointmentType || 'follow-up') as Appointment['appointmentType'],
                                scheduledAt: when,
                                durationMinutes: visit.durationMinutes,
                                status: visit.status as Appointment['status'],
                                documentingNoteId: visit.documentingNoteId ?? undefined,
                                callLink: visit.callLink ?? undefined,
                                createdAt: when,
                                updatedAt: when,
                              });
                            }}
                          >
                            {ui("Reschedule")}
                          </Button>
                        )}
                        {canCheckIn && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="shrink-0 min-h-11"
                            disabled={visitWriteId !== null}
                            aria-busy={checkingInId === visit.id}
                            onClick={() => {
                              if (!onCheckIn || visitWriteId) return;
                              const appointmentId = visit.id;
                              const patientName = visit.patientName;
                              setCheckingInId(appointmentId);
                              void (async () => {
                                try {
                                  const ok = await onCheckIn(appointmentId, patientName);
                                  if (ok) {
                                    setTodayVisits((current) => current.map((row) => (
                                      row.id === appointmentId ? { ...row, status: 'checked-in' } : row
                                    )));
                                  } else {
                                    await fetchDashboardData();
                                  }
                                } catch {
                                  try {
                                    await fetchDashboardData();
                                  } catch {
                                    // The list stays as it was loaded. The button is usable again.
                                  }
                                } finally {
                                  setCheckingInId(null);
                                }
                              })();
                            }}
                          >
                            {ui("Check In")}
                          </Button>
                        )}
                        {canNoShow && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="shrink-0 min-h-11"
                            disabled={visitWriteId !== null}
                            onClick={() => {
                              if (!onNoShow || visitWriteId) return;
                              setNoShowTarget({ id: visit.id, patientName: visit.patientName });
                            }}
                          >
                            {ui("No Show")}
                          </Button>
                        )}
                        {canRoom && onRoomPatient && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="shrink-0 min-h-11"
                            disabled={visitWriteId !== null}
                            aria-busy={roomingId === visit.id}
                            onClick={() => {
                              if (!onRoomPatient || visitWriteId) return;
                              const appointmentId = visit.id;
                              const patientName = visit.patientName;
                              setRoomingId(appointmentId);
                              void (async () => {
                                try {
                                  const ok = await onRoomPatient(appointmentId, patientName);
                                  if (ok) {
                                    setTodayVisits((current) => current.map((row) => (
                                      row.id === appointmentId ? { ...row, status: 'in-room' } : row
                                    )));
                                  } else {
                                    await fetchDashboardData();
                                  }
                                } catch {
                                  try {
                                    await fetchDashboardData();
                                  } catch {
                                    // The list stays as it was loaded. The button is usable again.
                                  }
                                } finally {
                                  setRoomingId(null);
                                }
                              })();
                            }}
                          >
                            {ui("In Room")}
                          </Button>
                        )}
                        {visit.patientId && onOpenPatient && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="shrink-0 min-h-11"
                            onClick={() => onOpenPatient(visit.patientId!)}
                          >
                            {ui('Open the chart')}
                          </Button>
                        )}
                        {joinLink && (
                          <Button asChild variant="outline" size="sm" className="shrink-0 min-h-11">
                            <CallLink href={joinLink} aria-label={ui('Join call with {name}', { name: visit.patientName })}>
                              <Video className="w-4 h-4 mr-1" aria-hidden="true" />{ui('Join call')}
                            </CallLink>
                          </Button>
                        )}
                        {canStart && onStartVisit && (
                          <Button
                            type="button"
                            variant="medical"
                            size="sm"
                            className="shrink-0 min-h-11"
                            disabled={visitWriteId !== null}
                            aria-busy={startingId === visit.id}
                            onClick={() => {
                              if (!onStartVisit || visitWriteId) return;
                              const appointmentId = visit.id;
                              const patientId = visit.patientId;
                              setStartingId(appointmentId);
                              void (async () => {
                                try {
                                  const opened = await onStartVisit(appointmentId, patientId, visit.appointmentType);
                                  if (opened === false) await fetchDashboardData();
                                } catch {
                                  try {
                                    await fetchDashboardData();
                                  } catch {
                                    // The list stays as it was loaded. The button is usable again.
                                  }
                                } finally {
                                  setStartingId(null);
                                }
                              })();
                            }}
                          >
                            {ui("Start visit")}
                          </Button>
                        )}
                        {canCheckout && onCheckout && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="shrink-0 min-h-11"
                            disabled={visitWriteId !== null}
                            aria-busy={checkingOutId === visit.id}
                            onClick={() => {
                              if (!onCheckout || visitWriteId) return;
                              const appointmentId = visit.id;
                              const patientName = visit.patientName;
                              setCheckingOutId(appointmentId);
                              void (async () => {
                                try {
                                  const ok = await onCheckout(appointmentId, patientName);
                                  if (ok) {
                                    setTodayVisits((current) => current.map((row) => (
                                      row.id === appointmentId ? { ...row, status: 'checkout' } : row
                                    )));
                                  } else {
                                    await fetchDashboardData();
                                  }
                                } catch {
                                  try {
                                    await fetchDashboardData();
                                  } catch {
                                    // The list stays as it was loaded. The button is usable again.
                                  }
                                } finally {
                                  setCheckingOutId(null);
                                }
                              })();
                            }}
                          >
                            {ui("Checkout")}
                          </Button>
                        )}
                        {!visitNotesError && note && onOpenNote && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="shrink-0 min-h-11"
                            onClick={() => onOpenNote(visit.documentingNoteId!)}
                          >
                            {ui('Open the note')}
                          </Button>
                        )}
                        {canFinish && (
                          <Button
                            type="button"
                            variant="medical"
                            size="sm"
                            className="shrink-0 min-h-11"
                            disabled={visitWriteId !== null}
                            aria-busy={finishingId === visit.id}
                            onClick={() => {
                              if (!onFinishVisit || visitWriteId) return;
                              const appointmentId = visit.id;
                              const patientName = visit.patientName;
                              setFinishingId(appointmentId);
                              void (async () => {
                                try {
                                  const ok = await onFinishVisit(appointmentId, patientName);
                                  if (ok) {
                                    setTodayVisits((current) => current.map((row) => (
                                      row.id === appointmentId ? { ...row, status: 'completed' } : row
                                    )));
                                  } else {
                                    await fetchDashboardData();
                                  }
                                } catch {
                                  try {
                                    await fetchDashboardData();
                                  } catch {
                                    // The list stays as it was loaded. The button is usable again.
                                  }
                                } finally {
                                  setFinishingId(null);
                                }
                              })();
                            }}
                          >
                            {ui('Finish visit')}
                          </Button>
                        )}
                        {canCancel && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="shrink-0 min-h-11"
                            disabled={visitWriteId !== null}
                            onClick={() => {
                              if (!onCancel || visitWriteId) return;
                              setCancelTarget({ id: visit.id, patientName: visit.patientName });
                            }}
                          >
                            {ui("Cancel Appointment")}
                          </Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </CardContent>
        </Card>
      )}

      {/* Clinical Alerts Widget. Spread so the row handler is passed only when
          the caller can open a chart by id. */}
      <ClinicalAlertsWidget compact {...(onOpenPatient ? { onSelectPatient: onOpenPatient } : {})} />

      {/* Stats Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {statCards.map((stat) => (
          <Card 
            key={stat.title} 
            className="cursor-pointer hover:shadow-md transition-shadow"
            onClick={stat.onClick}
          >
            <CardContent className="p-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">{ui(stat.title)}</p>
                  <p className="text-3xl font-bold text-foreground mt-1">{stat.value}</p>
                </div>
                <div className={`w-12 h-12 rounded-xl ${stat.bgColor} flex items-center justify-center`}>
                  <stat.icon className={`w-6 h-6 ${stat.color}`} />
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Measured review time, not time saved; nothing until a note is signed.
          The demo has no real measurements to show. */}
      {!isDemoMode && <ReviewTimeSummary />}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Quick Actions */}
        <Card>
          <CardHeader>
            <CardTitle as="h2" className="text-lg">{ui("Quick Actions")}</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {quickActions.map((action) => (
              <Button
                key={action.label}
                variant="outline"
                className="justify-start min-w-0 min-h-11"
                onClick={action.onClick}
              >
                <action.icon className="w-4 h-4 mr-2 shrink-0" />
                <span className="truncate">{ui(action.label)}</span>
              </Button>
            ))}
          </CardContent>

        </Card>

        {/* Pending Tasks. Hidden entirely when the tasks view is gated: a
            preview of a screen the build will not open is a list whose rows
            all dead-end. */}
        {isViewEnabled('tasks') && <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle as="h2" className="text-lg flex items-center gap-2">
              <CheckSquare className="w-5 h-5" />
              {ui("Tasks")}
            </CardTitle>
            <Button variant="ghost" size="sm" onClick={() => onNavigate('tasks')}>
              {ui("View all")}
            </Button>
          </CardHeader>
          <CardContent>
            {pendingTasks.length === 0 ? (
              <div className="text-center py-6 text-muted-foreground">
                <CheckSquare className="w-8 h-8 mx-auto mb-2 opacity-50" />
                <p className="text-sm">{ui("No pending tasks")}</p>
                <Button variant="link" size="sm" onClick={onNewTask}>
                  {ui("Create a task")}
                </Button>
              </div>
            ) : (
              <div className="space-y-2">
                {pendingTasks.map((task) => (
                  <div 
                    key={task.id} 
                    className={`flex items-center gap-3 p-3 rounded-lg cursor-pointer transition-colors ${
                      isOverdue(task) ? 'bg-destructive/10 border border-destructive/20' : 'bg-muted/50 hover:bg-muted'
                    }`}
                    onClick={() => onNavigate('tasks')}
                  >
                    <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                      isOverdue(task) ? 'bg-destructive/20' : 'bg-primary/10'
                    }`}>
                      {isOverdue(task) ? (
                        <AlertTriangle className="w-4 h-4 text-destructive" />
                      ) : (
                        <CheckSquare className="w-4 h-4 text-primary" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-foreground truncate">{task.title}</p>
                      <div className="flex items-center gap-2">
                        {task.patientName && (
                          <span className="text-xs text-muted-foreground truncate">{task.patientName}</span>
                        )}
                        {task.dueDate && (
                          <span className={`text-xs ${isOverdue(task) ? 'text-destructive font-medium' : 'text-muted-foreground'}`}>
                            {isOverdue(task)
                              ? ui('Overdue: {date}', { date: formatUiCalendarDate(task.dueDate, interfaceLanguage) })
                              : formatUiCalendarDate(task.dueDate, interfaceLanguage)}
                          </span>
                        )}
                      </div>
                    </div>
                    <Badge className={`text-xs ${getPriorityColor(task.priority)}`}>
                      {task.priority}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Pinned Patients Widget */}
        <PinnedPatientsWidget onNavigate={onNavigate} onSelectPatient={onSelectPatient} />

        {/* Abnormal Labs Widget */}
        <AbnormalLabsWidget onNavigate={onNavigate} />
      </div>

      {/* Prescription Renewal Queue */}
      <PrescriptionRenewalQueue onNavigate={onNavigate} />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Upcoming Appointments. Same reasoning as the task list above. */}
        {isViewEnabled('daily-schedule') && <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle as="h2" className="text-lg">{ui("Upcoming Appointments")}</CardTitle>
            <Button variant="ghost" size="sm" onClick={() => onNavigate('daily-schedule')}>
              {ui("View all")}
            </Button>
          </CardHeader>
          <CardContent>
            {upcomingAppointments.length === 0 ? (
              <div className="text-center py-6 text-muted-foreground">
                <Calendar className="w-8 h-8 mx-auto mb-2 opacity-50" />
                <p className="text-sm">{ui("No upcoming appointments")}</p>
                <Button variant="link" size="sm" onClick={() => onNavigate('daily-schedule')}>
                  {ui("Schedule one now")}
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                {upcomingAppointments.map((appt) => (
                  <div key={appt.id} className="flex items-center gap-3 p-3 rounded-lg bg-muted/50">
                    <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
                      <Clock className="w-5 h-5 text-primary" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-medium text-foreground truncate">{appt.patient_name}</p>
                      <p className="text-sm text-muted-foreground">
                        {formatClinicTime(new Date(appt.scheduled_at), 'MMM d, h:mm a')}
                      </p>
                    </div>
                    {appt.patient_id && onOpenPatient && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="shrink-0 min-h-11"
                        onClick={() => onOpenPatient(appt.patient_id)}
                      >
                        {ui('Open the chart')}
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-8 px-2 text-primary hover:text-primary"
                      onClick={(e) => {
                        e.stopPropagation();
                        setBriefApptId(appt.id);
                        setBriefPatientName(appt.patient_name);
                      }}
                    >
                      <Sparkles className="w-4 h-4 mr-1" />
                      {ui("Brief")}
                    </Button>
                    <span className="text-xs px-2 py-1 rounded-full bg-accent text-accent-foreground capitalize">
                      {appt.appointment_type.replace('-', ' ')}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>}

        {briefApptId && (
          <PreChartBriefDialog
            open={!!briefApptId}
            onOpenChange={(o) => !o && setBriefApptId(null)}
            appointmentId={briefApptId}
            patientName={briefPatientName}
            onOpenNote={onOpenNote}
          />
        )}

        {/* Recent Activity */}
        <Card>
          <CardHeader>
            <CardTitle as="h2" className="text-lg">{ui("Recent Activity")}</CardTitle>
          </CardHeader>
          <CardContent>
            {recentActivity.length === 0 ? (
              <div className="text-center py-6 text-muted-foreground">
                <Activity className="w-8 h-8 mx-auto mb-2 opacity-50" />
                <p className="text-sm">{ui("No recent activity")}</p>
              </div>
            ) : (
              <div className="space-y-3">
                {recentActivity.map((activity) => {
                  const Icon = getActivityIcon(activity.type);
                  return (
                    <div key={activity.id} className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-lg bg-muted flex items-center justify-center">
                        <Icon className="w-4 h-4 text-muted-foreground" />
                      </div>
                      <div className="flex-1 min-w-0">
                        {/* A label is interface and is translated; a title is the record
                            — a medication, a task — and is printed as stored. */}
                        <p className="text-sm font-medium text-foreground truncate">{activity.label ? ui(activity.label) : activity.title}</p>
                        <p className="text-xs text-muted-foreground">{activity.subtitle}</p>
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {format(activity.timestamp, 'MMM d')}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <BookAppointmentDialog
        open={rescheduleVisit !== null}
        onOpenChange={(next) => { if (!next) setRescheduleVisit(null); }}
        patients={patients}
        selectedDate={rescheduleVisit ? new Date(`${formatClinicTime(rescheduleVisit.scheduledAt, 'yyyy-MM-dd')}T12:00:00`) : clinicToday()}
        appointment={rescheduleVisit}
        onBooked={() => { void fetchDashboardData(); }}
      />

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
            <AlertDialogAction onClick={() => {
              if (!onNoShow || !noShowTarget || visitWriteId) return;
              const { id, patientName } = noShowTarget;
              setNoShowTarget(null);
              setRecordingNoShowId(id);
              void (async () => {
                try {
                  const ok = await onNoShow(id, patientName);
                  if (ok) {
                    setTodayVisits((current) => current.map((row) => (
                      row.id === id ? { ...row, status: 'no-show' } : row
                    )));
                  } else {
                    await fetchDashboardData();
                  }
                } catch {
                  try {
                    await fetchDashboardData();
                  } catch {
                    // The list stays as it was loaded. The button is usable again.
                  }
                } finally {
                  setRecordingNoShowId(null);
                }
              })();
            }}>
              {ui("Record no-show")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={cancelTarget !== null} onOpenChange={(next) => { if (!next) setCancelTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{ui("Cancel this appointment?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {ui('The appointment for {name} will be marked cancelled and removed from the schedule.', { name: cancelTarget?.patientName ?? '' })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{ui("Keep appointment")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => {
              if (!onCancel || !cancelTarget || visitWriteId) return;
              const { id, patientName } = cancelTarget;
              setCancelTarget(null);
              setCancellingId(id);
              void (async () => {
                try {
                  const ok = await onCancel(id, patientName);
                  if (ok) {
                    setTodayVisits((current) => current.filter((row) => row.id !== id));
                    setUpcomingAppointments((current) => current.filter((row) => row.id !== id));
                    setStats((current) => ({
                      ...current,
                      todayAppointments: Math.max(0, current.todayAppointments - 1),
                    }));
                  } else {
                    await fetchDashboardData();
                  }
                } catch {
                  try {
                    await fetchDashboardData();
                  } catch {
                    // The list stays as it was loaded. The button is usable again.
                  }
                } finally {
                  setCancellingId(null);
                }
              })();
            }}>
              {ui("Yes, cancel appointment")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
