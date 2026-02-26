import { useState, useCallback, useEffect } from "react";
import { useNavigate } from "react-router-dom";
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
import { PatientInsuranceView } from "@/components/medical/PatientInsuranceView";
import { PayerManagementView } from "@/components/medical/PayerManagementView";
import { FeeScheduleView } from "@/components/medical/FeeScheduleView";
import { ClaimFormView } from "@/components/medical/ClaimFormView";
import { PaymentPostingView } from "@/components/medical/PaymentPostingView";
import { EligibilityCheckView } from "@/components/medical/EligibilityCheckView";
import { EDIExportView } from "@/components/medical/EDIExportView";
import { BatchEligibilityView } from "@/components/medical/BatchEligibilityView";
import { DenialAnalyticsView } from "@/components/medical/DenialAnalyticsView";
import { PatientStatementsView } from "@/components/medical/PatientStatementsView";
import { ARAgingReportView } from "@/components/medical/ARAgingReportView";
import { ERAImportView } from "@/components/medical/ERAImportView";
import { AppointmentRemindersView } from "@/components/medical/AppointmentRemindersView";
import { RoleManagementView } from "@/components/medical/RoleManagementView";
import { PediatricGrowthChartsView } from "@/components/medical/PediatricGrowthChartsView";
import { CheckInKioskView } from "@/components/medical/CheckInKioskView";
import { ProviderProductivityView } from "@/components/medical/ProviderProductivityView";
import { InventoryManagementView } from "@/components/medical/InventoryManagementView";
import { FormBuilderView } from "@/components/medical/FormBuilderView";
import { ClinicalDecisionSupportView } from "@/components/medical/ClinicalDecisionSupportView";
import { OrderSetsView } from "@/components/medical/OrderSetsView";
import { FHIRExportView } from "@/components/medical/FHIRExportView";
import { ReferralTrackingView } from "@/components/medical/ReferralTrackingView";
import { ClaimScrubberView } from "@/components/medical/ClaimScrubberView";
import { CarePlanBuilderView } from "@/components/medical/CarePlanBuilderView";
import { MIPSDashboardView } from "@/components/medical/MIPSDashboardView";
import { IncidentReportingView } from "@/components/medical/IncidentReportingView";
import { PaymentPlanView } from "@/components/medical/PaymentPlanView";
import { RecallManagementView } from "@/components/medical/RecallManagementView";
import { AuditAnalyticsView } from "@/components/medical/AuditAnalyticsView";
import { MedicationTimelineView } from "@/components/medical/MedicationTimelineView";
import { DiseaseFlowsheetsView } from "@/components/medical/DiseaseFlowsheetsView";
import { AutoAVSView } from "@/components/medical/AutoAVSView";
import { PopulationHealthView } from "@/components/medical/PopulationHealthView";
import { DemographicsAnalyticsView } from "@/components/medical/DemographicsAnalyticsView";
import { CredentialingTrackerView } from "@/components/medical/CredentialingTrackerView";
import { MultiLocationView } from "@/components/medical/MultiLocationView";
import { BatchPrintView } from "@/components/medical/BatchPrintView";
import { HL7LabInterfaceView } from "@/components/medical/HL7LabInterfaceView";
import { CCDAImportView } from "@/components/medical/CCDAImportView";
import { useKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";
import { PatientNote, Patient, ViewType, Appointment, Task, Immunization } from "@/types/medical";
import { useAuth } from "@/hooks/useAuth";
import { useDemoMode, DEMO_USER } from "@/hooks/useDemoMode";
import { useAuditLog } from "@/hooks/useAuditLog";
import { useMedicalChat } from "@/hooks/useMedicalChat";
import { useSessionTimeout } from "@/hooks/useSessionTimeout";
import { SessionTimeoutWarning } from "@/components/medical/SessionTimeoutWarning";
import { supabase } from "@/integrations/supabase/client";
import { Loader2, AlertTriangle, LogIn } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Link } from "react-router-dom";

export default function Index() {
  const { user, loading: authLoading } = useAuth();
  const { isDemoMode, exitDemoMode, enterDemoMode } = useDemoMode();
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

  // Effective user for demo mode
  const effectiveUser = isDemoMode ? DEMO_USER : user;

  // Demo sample data
  const loadDemoData = useCallback(() => {
    const demoPatients: Patient[] = [
      {
        id: 'demo-patient-1',
        firstName: 'Emily',
        lastName: 'Johnson',
        dateOfBirth: new Date('1985-03-15'),
        gender: 'female',
        phone: '(555) 123-4567',
        email: 'emily.johnson@example.com',
        allergies: ['Penicillin', 'Peanuts'],
        medicalHistory: ['Type 2 Diabetes', 'Hypertension'],
        currentMedications: ['Metformin 500mg', 'Lisinopril 10mg'],
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: 'demo-patient-2',
        firstName: 'Michael',
        lastName: 'Chen',
        dateOfBirth: new Date('1972-08-22'),
        gender: 'male',
        phone: '(555) 234-5678',
        email: 'michael.chen@example.com',
        allergies: [],
        medicalHistory: ['Hyperlipidemia'],
        currentMedications: ['Atorvastatin 20mg'],
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: 'demo-patient-3',
        firstName: 'Sarah',
        lastName: 'Williams',
        dateOfBirth: new Date('1990-11-08'),
        gender: 'female',
        phone: '(555) 345-6789',
        email: 'sarah.williams@example.com',
        allergies: ['Sulfa drugs'],
        medicalHistory: ['Asthma', 'Seasonal allergies'],
        currentMedications: ['Albuterol inhaler PRN', 'Cetirizine 10mg'],
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ];

    const demoNotes: PatientNote[] = [
      {
        id: 'demo-note-1',
        patientId: 'demo-patient-1',
        patientName: 'Emily Johnson',
        chiefComplaint: 'Follow-up for diabetes management',
        notes: 'Patient reports good adherence to medication. Blood glucose logs show improved control.',
        diagnosis: 'Type 2 Diabetes Mellitus, controlled',
        treatmentPlan: 'Continue current regimen. Recheck HbA1c in 3 months.',
        createdAt: new Date(Date.now() - 86400000),
        updatedAt: new Date(Date.now() - 86400000),
      },
      {
        id: 'demo-note-2',
        patientId: 'demo-patient-2',
        patientName: 'Michael Chen',
        chiefComplaint: 'Annual physical examination',
        notes: 'No new complaints. Vitals within normal limits. Lipid panel improved.',
        diagnosis: 'Hyperlipidemia, improved',
        treatmentPlan: 'Continue statin therapy. Lifestyle modifications reinforced.',
        createdAt: new Date(Date.now() - 172800000),
        updatedAt: new Date(Date.now() - 172800000),
      },
    ];

    setPatients(demoPatients);
    setNotes(demoNotes);
  }, []);

  // Check if onboarding is needed
  useEffect(() => {
    if (isDemoMode) {
      loadDemoData();
      return;
    }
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
  }, [user, isDemoMode, loadDemoData]);

  useEffect(() => {
    if (isDemoMode) return; // Demo mode uses pre-loaded data
    if (user) {
      fetchNotes();
      fetchPatients();
    }
  }, [user, isDemoMode]);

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

  // Auto-enter demo mode if not authenticated
  useEffect(() => {
    if (!authLoading && !user && !isDemoMode) {
      enterDemoMode();
    }
  }, [authLoading, user, isDemoMode, enterDemoMode]);

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  // Show loader while auto-entering demo mode
  if (!user && !isDemoMode) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="flex h-screen bg-background">
      {/* Demo Mode Banner */}
      {isDemoMode && (
        <div className="fixed top-0 left-0 right-0 z-50 bg-warning/90 text-warning-foreground px-4 py-2 flex items-center justify-center gap-4 text-sm">
          <AlertTriangle className="w-4 h-4" />
          <span className="font-medium">Demo Mode — Data is not saved. Sign up to save your work!</span>
          <Button 
            size="sm" 
            variant="secondary" 
            className="h-7 text-xs"
            asChild
          >
            <Link to="/auth?mode=signup" onClick={() => exitDemoMode()}>
              <LogIn className="w-3 h-3 mr-1" />
              Sign Up
            </Link>
          </Button>
        </div>
      )}
      <GlobalSearch onNavigate={handleGlobalSearch} />
      <Sidebar
        currentView={currentView}
        onViewChange={setCurrentView}
        onNewNote={handleNewNote}
        onNewChat={handleNewChat}
      />
      <main className={`flex-1 flex flex-col overflow-hidden ${isDemoMode ? 'pt-24 md:pt-10' : 'pt-14 md:pt-0'}`}>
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
        {currentView === "payer-management" && (
          <PayerManagementView />
        )}
        {currentView === "fee-schedules" && (
          <FeeScheduleView />
        )}
        {currentView === "claims-management" && (
          <ClaimFormView patients={patients} />
        )}
        {currentView === "payment-posting" && (
          <PaymentPostingView />
        )}
        {currentView === "eligibility-check" && (
          <EligibilityCheckView patients={patients} />
        )}
        {currentView === "edi-export" && (
          <EDIExportView patients={patients} />
        )}
        {currentView === "batch-eligibility" && (
          <BatchEligibilityView />
        )}
        {currentView === "denial-analytics" && (
          <DenialAnalyticsView />
        )}
        {currentView === "patient-statements" && (
          <PatientStatementsView />
        )}
        {currentView === "ar-aging" && (
          <ARAgingReportView />
        )}
        {currentView === "era-import" && (
          <ERAImportView />
        )}
        {currentView === "appointment-reminders" && (
          <AppointmentRemindersView />
        )}
        {currentView === "role-management" && (
          <RoleManagementView />
        )}
        {currentView === "growth-charts" && (
          <PediatricGrowthChartsView />
        )}
        {currentView === "check-in-kiosk" && (
          <CheckInKioskView />
        )}
        {currentView === "provider-productivity" && (
          <ProviderProductivityView />
        )}
        {currentView === "inventory" && (
          <InventoryManagementView />
        )}
        {currentView === "form-builder" && (
          <FormBuilderView />
        )}
        {currentView === "clinical-decision-support" && (
          <ClinicalDecisionSupportView />
        )}
        {currentView === "order-sets" && (
          <OrderSetsView />
        )}
        {currentView === "fhir-export" && (
          <FHIRExportView />
        )}
        {currentView === "referral-tracking" && <ReferralTrackingView />}
        {currentView === "claim-scrubber" && <ClaimScrubberView />}
        {currentView === "care-plans" && <CarePlanBuilderView />}
        {currentView === "mips-dashboard" && <MIPSDashboardView />}
        {currentView === "incident-reports" && <IncidentReportingView />}
        {currentView === "payment-plans" && <PaymentPlanView />}
        {currentView === "recall-management" && <RecallManagementView />}
        {currentView === "audit-analytics" && <AuditAnalyticsView />}
        {currentView === "medication-timeline" && <MedicationTimelineView />}
        {currentView === "disease-flowsheets" && <DiseaseFlowsheetsView />}
        {currentView === "auto-avs" && <AutoAVSView />}
        {currentView === "population-health" && <PopulationHealthView />}
        {currentView === "demographics-analytics" && <DemographicsAnalyticsView />}
        {currentView === "credentialing" && <CredentialingTrackerView />}
        {currentView === "multi-location" && <MultiLocationView />}
        {currentView === "batch-print" && <BatchPrintView />}
        {currentView === "hl7-lab-interface" && <HL7LabInterfaceView />}
        {currentView === "ccda-import" && <CCDAImportView />}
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
