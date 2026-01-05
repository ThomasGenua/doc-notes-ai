import { useState, useCallback, useEffect } from "react";
import { Navigate } from "react-router-dom";
import { Sidebar } from "@/components/medical/Sidebar";
import { DashboardView } from "@/components/medical/DashboardView";
import { ChatView } from "@/components/medical/ChatView";
import { NotesListView } from "@/components/medical/NotesListView";
import { NoteDetailView } from "@/components/medical/NoteDetailView";
import { PatientsListView } from "@/components/medical/PatientsListView";
import { PatientDetailView } from "@/components/medical/PatientDetailView";
import { PrescriptionsListView } from "@/components/medical/PrescriptionsListView";
import { PrescriptionFormView } from "@/components/medical/PrescriptionFormView";
import { AppointmentsListView } from "@/components/medical/AppointmentsListView";
import { AppointmentFormView } from "@/components/medical/AppointmentFormView";
import { LabResultsView } from "@/components/medical/LabResultsView";
import { LabFormView } from "@/components/medical/LabFormView";
import { CalculatorsView } from "@/components/medical/CalculatorsView";
import { VitalsView } from "@/components/medical/VitalsView";
import { VitalsFormView } from "@/components/medical/VitalsFormView";
import { CodeLookupView } from "@/components/medical/CodeLookupView";
import { DrugInteractionView } from "@/components/medical/DrugInteractionView";
import { ReferralLetterView } from "@/components/medical/ReferralLetterView";
import { ProfileSettingsView } from "@/components/medical/ProfileSettingsView";
import { TasksView } from "@/components/medical/TasksView";
import { TaskFormView } from "@/components/medical/TaskFormView";
import { DocumentsView } from "@/components/medical/DocumentsView";
import { ImmunizationsView } from "@/components/medical/ImmunizationsView";
import { ImmunizationFormView } from "@/components/medical/ImmunizationFormView";
import { AnalyticsView } from "@/components/medical/AnalyticsView";
import { AuditLogView } from "@/components/medical/AuditLogView";
import { TemplateManagementView } from "@/components/medical/TemplateManagementView";
import { WaitlistView } from "@/components/medical/WaitlistView";
import PortalMessagesView from "@/components/medical/PortalMessagesView";
import PracticeManagementView from "@/components/medical/PracticeManagementView";
import { GlobalSearch } from "@/components/medical/GlobalSearch";
import { AppointmentCalendarView } from "@/components/medical/AppointmentCalendarView";
import { MedicationFavoritesView } from "@/components/medical/MedicationFavoritesView";
import { KeyboardShortcutsDialog } from "@/components/medical/KeyboardShortcutsDialog";
import { WorklistView } from "@/components/medical/WorklistView";
import { CareGapsWidget } from "@/components/medical/CareGapsWidget";
import { DailyScheduleView } from "@/components/medical/DailyScheduleView";
import { MessageTemplatesView } from "@/components/medical/MessageTemplatesView";
import { SuperbillView } from "@/components/medical/SuperbillView";
import { RiskStratificationView } from "@/components/medical/RiskStratificationView";
import { VoiceNotesView } from "@/components/medical/VoiceNotesView";
import { QualityMeasuresView } from "@/components/medical/QualityMeasuresView";
import { PatientEducationView } from "@/components/medical/PatientEducationView";
import { PriorAuthView } from "@/components/medical/PriorAuthView";
import { MedicationReconciliationView } from "@/components/medical/MedicationReconciliationView";
import { ChronicDiseaseRegistryView } from "@/components/medical/ChronicDiseaseRegistryView";
import { TelehealthView } from "@/components/medical/TelehealthView";
import { NotificationCenter } from "@/components/medical/NotificationCenter";
import { LabOrdersView } from "@/components/medical/LabOrdersView";
import { ReportsView } from "@/components/medical/ReportsView";
import { ClaimsTrackingView } from "@/components/medical/ClaimsTrackingView";
import { SecuritySettingsView } from "@/components/medical/SecuritySettingsView";
import { DataExportView } from "@/components/medical/DataExportView";
import { OnboardingWizard } from "@/components/medical/OnboardingWizard";
import { ProviderMessaging } from "@/components/medical/ProviderMessaging";
import { PatientFeedbackView } from "@/components/medical/PatientFeedbackView";
import { ConsentFormView } from "@/components/medical/ConsentFormView";
import { BillingDashboardView } from "@/components/medical/BillingDashboardView";
import { StaffScheduleView } from "@/components/medical/StaffScheduleView";
import { ComplianceTrackerView } from "@/components/medical/ComplianceTrackerView";
import { ReminderSettingsView } from "@/components/medical/ReminderSettingsView";
import { useKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";
import { PatientNote, Patient, ViewType, Appointment, Task, Immunization } from "@/types/medical";
import { useAuth } from "@/hooks/useAuth";
import { useAuditLog } from "@/hooks/useAuditLog";
import { useMedicalChat } from "@/hooks/useMedicalChat";
import { useSessionTimeout } from "@/hooks/useSessionTimeout";
import { SessionTimeoutWarning } from "@/components/medical/SessionTimeoutWarning";
import { supabase } from "@/integrations/supabase/client";
import { Loader2 } from "lucide-react";

export default function Index() {
  const { user, loading: authLoading } = useAuth();
  const { logAction } = useAuditLog();
  const { messages, isLoading, error, sendMessage, clearMessages } = useMedicalChat();
  const { showWarning, remainingSeconds, extendSession, logout } = useSessionTimeout({
    timeoutMinutes: 30,
    warningMinutes: 2,
  });
  const [currentView, setCurrentView] = useState<ViewType>("dashboard");
  const [showShortcutsDialog, setShowShortcutsDialog] = useState(false);
  const [notes, setNotes] = useState<PatientNote[]>([]);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [selectedNote, setSelectedNote] = useState<PatientNote | null>(null);
  const [selectedPatient, setSelectedPatient] = useState<Patient | null>(null);
  const [selectedAppointment, setSelectedAppointment] = useState<Appointment | null>(null);
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);
  const [selectedImmunization, setSelectedImmunization] = useState<Immunization | null>(null);
  const [isNewNote, setIsNewNote] = useState(false);
  const [isNewPatient, setIsNewPatient] = useState(false);
  const [isNewAppointment, setIsNewAppointment] = useState(false);
  const [isNewTask, setIsNewTask] = useState(false);
  const [isNewImmunization, setIsNewImmunization] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);

  // Check if onboarding is needed
  useEffect(() => {
    if (user) {
      const onboardingComplete = localStorage.getItem(`onboarding_complete_${user.id}`);
      if (!onboardingComplete) {
        // Check if user has any patients (existing user vs new user)
        supabase.from('patients').select('id').eq('physician_id', user.id).limit(1)
          .then(({ data }) => {
            if (!data || data.length === 0) {
              setShowOnboarding(true);
            } else {
              // Existing user with patients, mark onboarding complete
              localStorage.setItem(`onboarding_complete_${user.id}`, 'true');
            }
          });
      }
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      fetchNotes();
      fetchPatients();
    }
  }, [user]);

  const fetchNotes = async () => {
    if (!user) return;
    const { data } = await supabase
      .from('patient_notes')
      .select('*')
      .eq('physician_id', user.id)
      .order('updated_at', { ascending: false });
    
    if (data) {
      setNotes(data.map(n => ({
        id: n.id,
        patientId: n.patient_id || undefined,
        patientName: n.patient_name,
        chiefComplaint: n.chief_complaint || '',
        notes: n.notes || '',
        diagnosis: n.diagnosis || undefined,
        treatmentPlan: n.treatment_plan || undefined,
        followUpDate: n.follow_up_date ? new Date(n.follow_up_date) : undefined,
        createdAt: new Date(n.created_at),
        updatedAt: new Date(n.updated_at),
      })));
    }
  };

  const fetchPatients = async () => {
    if (!user) return;
    const { data } = await supabase
      .from('patients')
      .select('*')
      .eq('physician_id', user.id)
      .order('last_name');
    
    if (data) {
      setPatients(data.map(p => ({
        id: p.id,
        firstName: p.first_name,
        lastName: p.last_name,
        dateOfBirth: p.date_of_birth ? new Date(p.date_of_birth) : undefined,
        gender: p.gender || undefined,
        phone: p.phone || undefined,
        email: p.email || undefined,
        address: p.address || undefined,
        allergies: p.allergies || [],
        medicalHistory: p.medical_history || [],
        currentMedications: p.current_medications || [],
        emergencyContactName: p.emergency_contact_name || undefined,
        emergencyContactPhone: p.emergency_contact_phone || undefined,
        createdAt: new Date(p.created_at),
        updatedAt: new Date(p.updated_at),
      })));
    }
  };

  const handleNewChat = useCallback(() => {
    clearMessages();
    setCurrentView("chat");
  }, [clearMessages]);

  const handleNewNote = useCallback(() => {
    setSelectedNote(null);
    setIsNewNote(true);
    setCurrentView("note-detail");
  }, []);

  const handleSelectNote = useCallback((note: PatientNote) => {
    setSelectedNote(note);
    setIsNewNote(false);
    setCurrentView("note-detail");
  }, []);

  const handleSaveNote = useCallback(async (note: PatientNote) => {
    if (!user) return;
    const noteData = {
      physician_id: user.id,
      patient_name: note.patientName,
      chief_complaint: note.chiefComplaint,
      notes: note.notes,
      diagnosis: note.diagnosis || null,
      treatment_plan: note.treatmentPlan || null,
    };

    if (isNewNote) {
      const { data } = await supabase.from('patient_notes').insert(noteData).select().single();
      await logAction({
        action: 'create',
        tableName: 'patient_notes',
        recordId: data?.id,
        patientId: note.patientId,
        patientName: note.patientName,
        newValues: noteData,
      });
    } else {
      await supabase.from('patient_notes').update(noteData).eq('id', note.id);
      await logAction({
        action: 'update',
        tableName: 'patient_notes',
        recordId: note.id,
        patientId: note.patientId,
        patientName: note.patientName,
        newValues: noteData,
      });
    }
    fetchNotes();
    setCurrentView("notes");
  }, [user, isNewNote, logAction]);

  const handleDeleteNote = useCallback(async (noteId: string) => {
    const note = notes.find(n => n.id === noteId);
    await supabase.from('patient_notes').delete().eq('id', noteId);
    if (note) {
      await logAction({
        action: 'delete',
        tableName: 'patient_notes',
        recordId: noteId,
        patientId: note.patientId,
        patientName: note.patientName,
      });
    }
    fetchNotes();
  }, [notes, logAction]);

  const handleBackFromNote = useCallback(() => {
    setSelectedNote(null);
    setIsNewNote(false);
    setCurrentView("notes");
  }, []);

  const handleNewPatient = useCallback(() => {
    setSelectedPatient(null);
    setIsNewPatient(true);
    setCurrentView("patient-detail");
  }, []);

  const handleSelectPatient = useCallback((patient: Patient) => {
    setSelectedPatient(patient);
    setIsNewPatient(false);
    setCurrentView("patient-detail");
  }, []);

  const handleBackFromPatient = useCallback(() => {
    setSelectedPatient(null);
    setIsNewPatient(false);
    setCurrentView("patients");
    fetchPatients();
  }, []);

  const handleNewPrescription = useCallback(() => {
    setCurrentView("prescription-form");
  }, []);

  const handleBackFromPrescription = useCallback(() => {
    setCurrentView("prescriptions");
  }, []);

  const handleNewAppointment = useCallback(() => {
    setSelectedAppointment(null);
    setIsNewAppointment(true);
    setCurrentView("appointment-form");
  }, []);

  const handleSelectAppointment = useCallback((appointment: Appointment) => {
    setSelectedAppointment(appointment);
    setIsNewAppointment(false);
    setCurrentView("appointment-form");
  }, []);

  const handleBackFromAppointment = useCallback(() => {
    setSelectedAppointment(null);
    setIsNewAppointment(false);
    setCurrentView("appointments");
  }, []);

  const handleNewLab = useCallback(() => {
    setCurrentView("lab-form");
  }, []);

  const handleBackFromLab = useCallback(() => {
    setCurrentView("labs");
  }, []);

  const handleNewVitals = useCallback(() => {
    setCurrentView("vitals-form");
  }, []);

  const handleBackFromVitals = useCallback(() => {
    setCurrentView("vitals");
  }, []);

  // Task handlers
  const handleNewTask = useCallback(() => {
    setSelectedTask(null);
    setIsNewTask(true);
    setCurrentView("task-form");
  }, []);

  const handleSelectTask = useCallback((task: Task) => {
    setSelectedTask(task);
    setIsNewTask(false);
    setCurrentView("task-form");
  }, []);

  const handleBackFromTask = useCallback(() => {
    setSelectedTask(null);
    setIsNewTask(false);
    setCurrentView("tasks");
  }, []);

  // Immunization handlers
  const handleNewImmunization = useCallback(() => {
    setSelectedImmunization(null);
    setIsNewImmunization(true);
    setCurrentView("immunization-form");
  }, []);

  const handleSelectImmunization = useCallback((immunization: Immunization) => {
    setSelectedImmunization(immunization);
    setIsNewImmunization(false);
    setCurrentView("immunization-form");
  }, []);

  const handleBackFromImmunization = useCallback(() => {
    setSelectedImmunization(null);
    setIsNewImmunization(false);
    setCurrentView("immunizations");
  }, []);

  const handleScheduleFromWaitlist = useCallback((entry: any) => {
    // Pre-fill appointment form with waitlist data
    setIsNewAppointment(true);
    setSelectedAppointment({
      id: '',
      patientId: entry.patientId,
      patientName: entry.patientName,
      appointmentType: entry.appointmentType,
      scheduledAt: entry.preferredDateStart || new Date(),
      durationMinutes: 30,
      status: 'scheduled',
      notes: entry.notes,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    setCurrentView("appointment-form");
  }, []);

  const handleGlobalSearch = useCallback((view: ViewType, id?: string) => {
    if (id) {
      if (view === 'patient-detail') {
        const patient = patients.find(p => p.id === id);
        if (patient) handleSelectPatient(patient);
      } else if (view === 'note-detail') {
        const note = notes.find(n => n.id === id);
        if (note) handleSelectNote(note);
      } else {
        setCurrentView(view);
      }
    } else {
      setCurrentView(view);
    }
  }, [patients, notes, handleSelectPatient, handleSelectNote]);

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/auth" replace />;
  }

  return (
    <div className="flex h-screen bg-background">
      <GlobalSearch onNavigate={handleGlobalSearch} />
      <Sidebar
        currentView={currentView}
        onViewChange={setCurrentView}
        onNewNote={handleNewNote}
        onNewChat={handleNewChat}
      />
      <main className="flex-1 flex flex-col overflow-hidden pt-14 md:pt-0">
        {currentView === "dashboard" && (
          <DashboardView 
            onNavigate={setCurrentView} 
            onNewNote={handleNewNote} 
            onNewAppointment={handleNewAppointment} 
            onNewTask={handleNewTask}
            onSelectPatient={handleSelectPatient}
          />
        )}
        {currentView === "chat" && (
          <ChatView messages={messages} onSendMessage={sendMessage} isLoading={isLoading} error={error} />
        )}
        {currentView === "appointments" && (
          <AppointmentsListView onNewAppointment={handleNewAppointment} onSelectAppointment={handleSelectAppointment} />
        )}
        {currentView === "appointment-form" && (
          <AppointmentFormView appointment={selectedAppointment} patients={patients} onBack={handleBackFromAppointment} isNew={isNewAppointment} />
        )}
        {currentView === "notes" && (
          <NotesListView notes={notes} onSelectNote={handleSelectNote} />
        )}
        {currentView === "note-detail" && (
          <NoteDetailView note={selectedNote} onBack={handleBackFromNote} onSave={handleSaveNote} onDelete={handleDeleteNote} isNew={isNewNote} />
        )}
        {currentView === "patients" && (
          <PatientsListView onSelectPatient={handleSelectPatient} onNewPatient={handleNewPatient} />
        )}
        {currentView === "patient-detail" && (
          <PatientDetailView patient={selectedPatient} onBack={handleBackFromPatient} isNew={isNewPatient} />
        )}
        {currentView === "prescriptions" && (
          <PrescriptionsListView onNewPrescription={handleNewPrescription} />
        )}
        {currentView === "prescription-form" && (
          <PrescriptionFormView onBack={handleBackFromPrescription} patients={patients} />
        )}
        {currentView === "labs" && (
          <LabResultsView onNewLab={handleNewLab} />
        )}
        {currentView === "lab-form" && (
          <LabFormView patients={patients} onBack={handleBackFromLab} />
        )}
        {currentView === "calculators" && (
          <CalculatorsView />
        )}
        {currentView === "vitals" && (
          <VitalsView onNewVitals={handleNewVitals} />
        )}
        {currentView === "vitals-form" && (
          <VitalsFormView patients={patients} onBack={handleBackFromVitals} />
        )}
        {currentView === "code-lookup" && (
          <CodeLookupView />
        )}
        {currentView === "drug-interactions" && (
          <DrugInteractionView />
        )}
        {currentView === "referral-letter" && (
          <ReferralLetterView />
        )}
        {currentView === "settings" && (
          <ProfileSettingsView />
        )}
        {currentView === "tasks" && (
          <TasksView onNewTask={handleNewTask} onSelectTask={handleSelectTask} />
        )}
        {currentView === "task-form" && (
          <TaskFormView task={selectedTask} patients={patients} onBack={handleBackFromTask} isNew={isNewTask} />
        )}
        {currentView === "documents" && (
          <DocumentsView patients={patients} />
        )}
        {currentView === "immunizations" && (
          <ImmunizationsView onNewImmunization={handleNewImmunization} onSelectImmunization={handleSelectImmunization} />
        )}
        {currentView === "immunization-form" && (
          <ImmunizationFormView immunization={selectedImmunization} patients={patients} onBack={handleBackFromImmunization} isNew={isNewImmunization} />
        )}
        {currentView === "analytics" && (
          <AnalyticsView />
        )}
        {currentView === "audit-log" && (
          <AuditLogView />
        )}
        {currentView === "templates" && (
          <TemplateManagementView />
        )}
        {currentView === "waitlist" && (
          <WaitlistView patients={patients} onScheduleFromWaitlist={handleScheduleFromWaitlist} />
        )}
        {currentView === "portal-messages" && (
          <PortalMessagesView />
        )}
        {currentView === "practice" && (
          <PracticeManagementView />
        )}
        {currentView === "appointment-calendar" && (
          <AppointmentCalendarView onNewAppointment={handleNewAppointment} onSelectAppointment={handleSelectAppointment} />
        )}
        {currentView === "medication-favorites" && (
          <MedicationFavoritesView />
        )}
        {currentView === "worklist" && (
          <WorklistView onNavigate={(view, id) => {
            if (id && view === 'patient-detail') {
              const patient = patients.find(p => p.id === id);
              if (patient) handleSelectPatient(patient);
            } else if (id && view === 'note-detail') {
              const note = notes.find(n => n.id === id);
              if (note) handleSelectNote(note);
            } else if (id && view === 'task-form') {
              setCurrentView('task-form');
            } else {
              setCurrentView(view as ViewType);
            }
          }} />
        )}
        {currentView === "care-gaps" && (
          <CareGapsWidget onNavigate={(view, patientId) => {
            if (patientId && view === 'patient-detail') {
              const patient = patients.find(p => p.id === patientId);
              if (patient) handleSelectPatient(patient);
            } else {
              setCurrentView(view as ViewType);
            }
          }} />
        )}
        {currentView === "daily-schedule" && (
          <DailyScheduleView onSelectAppointment={handleSelectAppointment} onNewAppointment={handleNewAppointment} />
        )}
        {currentView === "message-templates" && (
          <MessageTemplatesView />
        )}
        {currentView === "superbills" && (
          <SuperbillView patients={patients} />
        )}
        {currentView === "risk-stratification" && (
          <RiskStratificationView />
        )}
        {currentView === "voice-notes" && (
          <VoiceNotesView />
        )}
        {currentView === "quality-measures" && (
          <QualityMeasuresView />
        )}
        {currentView === "patient-education" && (
          <PatientEducationView />
        )}
        {currentView === "prior-auth" && (
          <PriorAuthView />
        )}
        {currentView === "med-reconciliation" && (
          <MedicationReconciliationView />
        )}
        {currentView === "disease-registry" && (
          <ChronicDiseaseRegistryView />
        )}
        {currentView === "telehealth" && (
          <TelehealthView />
        )}
        {currentView === "notifications" && (
          <NotificationCenter />
        )}
        {currentView === "lab-orders" && (
          <LabOrdersView />
        )}
        {currentView === "reports" && (
          <ReportsView />
        )}
        {currentView === "claims" && (
          <ClaimsTrackingView />
        )}
        {currentView === "security-settings" && (
          <SecuritySettingsView />
        )}
        {currentView === "data-export" && (
          <DataExportView />
        )}
        {currentView === "provider-messages" && (
          <ProviderMessaging />
        )}
        {currentView === "patient-feedback" && (
          <PatientFeedbackView />
        )}
        {currentView === "consent-forms" && (
          <ConsentFormView />
        )}
        {currentView === "billing-dashboard" && (
          <BillingDashboardView />
        )}
        {currentView === "staff-schedule" && (
          <StaffScheduleView />
        )}
        {currentView === "compliance-tracker" && (
          <ComplianceTrackerView />
        )}
        {currentView === "reminder-settings" && (
          <ReminderSettingsView />
        )}
      </main>
      <KeyboardShortcutsDialog open={showShortcutsDialog} onOpenChange={setShowShortcutsDialog} />
      <SessionTimeoutWarning
        open={showWarning}
        remainingSeconds={remainingSeconds}
        onExtend={extendSession}
        onLogout={logout}
      />
      {showOnboarding && (
        <OnboardingWizard onComplete={() => setShowOnboarding(false)} />
      )}
    </div>
  );
}
