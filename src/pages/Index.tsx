import { useState, useCallback, useEffect, useRef, lazy, Suspense } from "react";
import { useGuardedState } from '@/hooks/useGuardedState';
import { openNoteSelection } from '@/lib/openNote';
import {OpenChartNoteContext} from '@/lib/openChartNoteContext';
import { viewTitle } from '@/lib/viewTitle';
import {ReviewQueueStart} from '@/components/medical/NoteReviewQueue';
import {nextReviewNote} from '@/lib/noteReviewQueue';
import { Helmet } from "react-helmet-async";
import { Link, Navigate, useLocation } from "react-router-dom";
import { PatientNote, Patient, ViewType, Appointment, Task, Immunization, Vitals } from "@/types/medical";
import { noteFromRow, type PatientNoteRow } from "@/lib/noteRow";
import { fetchPatients as fetchActivePatients, patientFromRow, type PatientRowShape, type PatientsClient } from '@/lib/patientRows';
import { useUiTranslation } from "@/hooks/useUiTranslation";
import { PermissionsRefreshBanner } from "@/components/medical/PermissionsRefreshBanner";
import { StartedNoteNotice } from "@/components/medical/StartedNoteNotice";
import { isViewEnabled } from "@/lib/viewReadiness";
import { hasViewPermission, useRoleAccess } from "@/hooks/useRoleAccess";
import { ViewNotPermitted } from "@/components/medical/ViewNotPermitted";
import { PermissionsUnavailable } from "@/components/medical/PermissionsUnavailable";
import { ViewNotInPilot } from "@/components/medical/ViewNotInPilot";
import { toDbStatus } from "@/lib/noteStatus";
import { ageInYears } from "@/lib/appointmentStatus";
import { advanceAppointment, supabaseAppointmentStatusClient, writesToReach } from "@/lib/advanceAppointment";
import { clinicDayRange, clinicToday } from "@/lib/clinicTime";
import { visitToDocument } from "@/lib/documentVisit";
import { classifyScheduleRefusal, scheduleRefusalMessage } from "@/lib/scheduleDay";
import { DEFAULT_FINISH_DAY_FILTERS, type FinishDayFilters } from "@/lib/finishDay";
import { setLetterHandoff } from "@/lib/letterHandoff";
import { unsavedWork } from "@/lib/unsavedWork";
import { usePracticeJurisdiction } from "@/hooks/usePracticeJurisdiction";
import { viewAvailable } from "@/lib/jurisdiction";
import { useAuth } from "@/hooks/useAuth";
import { useDemoMode, DEMO_USER } from "@/hooks/useDemoMode";
import { useAuditLog } from "@/hooks/useAuditLog";
import { useMedicalChat } from "@/hooks/useMedicalChat";
import { useSessionTimeout } from "@/hooks/useSessionTimeout";
import { useSecurityPreferences } from "@/hooks/useSecurityPreferences";
import { useKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Loader2, AlertTriangle, LogIn, Globe } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DemoBanner } from "@/components/DemoBanner";
import { PlanAccessNotices } from "@/components/medical/PlanAccessNotices";
import { announcePlanRefused, newVisitRefusal } from "@/lib/planAccess";
import { planStatusStore } from "@/lib/planStatusStore";

// Lazy-load layout components to break circular dependency chains
const Sidebar = lazy(() => import("@/components/medical/Sidebar").then(m => ({ default: m.Sidebar })));
const MobileClinicNav = lazy(() => import("@/components/medical/MobileClinicNav").then(m => ({ default: m.MobileClinicNav })));
const GlobalSearch = lazy(() => import("@/components/medical/GlobalSearch").then(m => ({ default: m.GlobalSearch })));
const ResearchHubView = lazy(() => import("@/components/medical/ResearchHubView").then(m => ({ default: m.ResearchHubView })));
const KeyboardShortcutsDialog = lazy(() => import("@/components/medical/KeyboardShortcutsDialog").then(m => ({ default: m.KeyboardShortcutsDialog })));
const SessionTimeoutWarning = lazy(() => import("@/components/medical/SessionTimeoutWarning").then(m => ({ default: m.SessionTimeoutWarning })));
const TwoFactorNudge = lazy(() => import("@/components/auth/TwoFactorNudge").then(m => ({ default: m.TwoFactorNudge })));

// Lazy-load all view components to avoid circular dependency issues
const DashboardView = lazy(() => import("@/components/medical/DashboardView").then(m => ({ default: m.DashboardView })));
const ChatView = lazy(() => import("@/components/medical/ChatView").then(m => ({ default: m.ChatView })));
const NotesListView = lazy(() => import("@/components/medical/NotesListView").then(m => ({ default: m.NotesListView })));
const DayCloseoutView = lazy(() => import("@/components/medical/DayCloseoutView").then(m => ({ default: m.DayCloseoutView })));
const NoteDetailView = lazy(() => import("@/components/medical/NoteDetailView").then(m => ({ default: m.NoteDetailView })));
const PatientsListView = lazy(() => import("@/components/medical/PatientsListView").then(m => ({ default: m.PatientsListView })));
const PatientDetailView = lazy(() => import("@/components/medical/PatientDetailView").then(m => ({ default: m.PatientDetailView })));
const PrescriptionsListView = lazy(() => import("@/components/medical/PrescriptionsListView").then(m => ({ default: m.PrescriptionsListView })));
const PrescriptionFormView = lazy(() => import("@/components/medical/PrescriptionFormView").then(m => ({ default: m.PrescriptionFormView })));
const AppointmentsListView = lazy(() => import("@/components/medical/AppointmentsListView").then(m => ({ default: m.AppointmentsListView })));
const AppointmentFormView = lazy(() => import("@/components/medical/AppointmentFormView").then(m => ({ default: m.AppointmentFormView })));
const LabResultsView = lazy(() => import("@/components/medical/LabResultsView").then(m => ({ default: m.LabResultsView })));
const LabFormView = lazy(() => import("@/components/medical/LabFormView").then(m => ({ default: m.LabFormView })));
const CalculatorsView = lazy(() => import("@/components/medical/CalculatorsView").then(m => ({ default: m.CalculatorsView })));
const VitalsView = lazy(() => import("@/components/medical/VitalsView").then(m => ({ default: m.VitalsView })));
const VitalsFormView = lazy(() => import("@/components/medical/VitalsFormView").then(m => ({ default: m.VitalsFormView })));
const CodeLookupView = lazy(() => import("@/components/medical/CodeLookupView").then(m => ({ default: m.CodeLookupView })));
const DrugInteractionView = lazy(() => import("@/components/medical/DrugInteractionView").then(m => ({ default: m.DrugInteractionView })));
const ReferralLetterView = lazy(() => import("@/components/medical/ReferralLetterView").then(m => ({ default: m.ReferralLetterView })));
const WorkNoteView = lazy(() => import("@/components/medical/WorkNoteView").then(m => ({ default: m.WorkNoteView })));
const ProfileSettingsView = lazy(() => import("@/components/medical/ProfileSettingsView").then(m => ({ default: m.ProfileSettingsView })));
const SubscriptionView = lazy(() => import("@/components/medical/SubscriptionView").then(m => ({ default: m.SubscriptionView })));
const TasksView = lazy(() => import("@/components/medical/TasksView").then(m => ({ default: m.TasksView })));
const TaskFormView = lazy(() => import("@/components/medical/TaskFormView").then(m => ({ default: m.TaskFormView })));
const DocumentsView = lazy(() => import("@/components/medical/DocumentsView").then(m => ({ default: m.DocumentsView })));
const ImmunizationsView = lazy(() => import("@/components/medical/ImmunizationsView").then(m => ({ default: m.ImmunizationsView })));
const ImmunizationFormView = lazy(() => import("@/components/medical/ImmunizationFormView").then(m => ({ default: m.ImmunizationFormView })));
const AnalyticsView = lazy(() => import("@/components/medical/AnalyticsView").then(m => ({ default: m.AnalyticsView })));
const AuditLogView = lazy(() => import("@/components/medical/AuditLogView").then(m => ({ default: m.AuditLogView })));
const BreakGlassAccessView = lazy(() => import("@/components/medical/BreakGlassAccessView").then(m => ({ default: m.BreakGlassAccessView })));
const DenialWorkqueueView = lazy(() => import("@/components/medical/DenialWorkqueueView").then(m => ({ default: m.DenialWorkqueueView })));
const TemplateManagementView = lazy(() => import("@/components/medical/TemplateManagementView").then(m => ({ default: m.TemplateManagementView })));
const WaitlistView = lazy(() => import("@/components/medical/WaitlistView").then(m => ({ default: m.WaitlistView })));
const PortalMessagesView = lazy(() => import("@/components/medical/PortalMessagesView"));
const PracticeManagementView = lazy(() => import("@/components/medical/PracticeManagementView"));
const AppointmentCalendarView = lazy(() => import("@/components/medical/AppointmentCalendarView").then(m => ({ default: m.AppointmentCalendarView })));
const MedicationFavoritesView = lazy(() => import("@/components/medical/MedicationFavoritesView").then(m => ({ default: m.MedicationFavoritesView })));
const WorklistView = lazy(() => import("@/components/medical/WorklistView").then(m => ({ default: m.WorklistView })));
const CareGapsWidget = lazy(() => import("@/components/medical/CareGapsWidget").then(m => ({ default: m.CareGapsWidget })));
const DailyScheduleView = lazy(() => import("@/components/medical/DailyScheduleView").then(m => ({ default: m.DailyScheduleView })));
const MessageTemplatesView = lazy(() => import("@/components/medical/MessageTemplatesView").then(m => ({ default: m.MessageTemplatesView })));
const SuperbillView = lazy(() => import("@/components/medical/SuperbillView").then(m => ({ default: m.SuperbillView })));
const RiskStratificationView = lazy(() => import("@/components/medical/RiskStratificationView").then(m => ({ default: m.RiskStratificationView })));
const VoiceNotesView = lazy(() => import("@/components/medical/VoiceNotesView").then(m => ({ default: m.VoiceNotesView })));
const QualityMeasuresView = lazy(() => import("@/components/medical/QualityMeasuresView").then(m => ({ default: m.QualityMeasuresView })));
const PatientEducationView = lazy(() => import("@/components/medical/PatientEducationView").then(m => ({ default: m.PatientEducationView })));
const PriorAuthView = lazy(() => import("@/components/medical/PriorAuthView").then(m => ({ default: m.PriorAuthView })));
const MedicationReconciliationView = lazy(() => import("@/components/medical/MedicationReconciliationView").then(m => ({ default: m.MedicationReconciliationView })));
const ChronicDiseaseRegistryView = lazy(() => import("@/components/medical/ChronicDiseaseRegistryView").then(m => ({ default: m.ChronicDiseaseRegistryView })));
const TelehealthView = lazy(() => import("@/components/medical/TelehealthView").then(m => ({ default: m.TelehealthView })));
const NotificationCenter = lazy(() => import("@/components/medical/NotificationCenter").then(m => ({ default: m.NotificationCenter })));
const LabOrdersView = lazy(() => import("@/components/medical/LabOrdersView").then(m => ({ default: m.LabOrdersView })));
const ReportsView = lazy(() => import("@/components/medical/ReportsView").then(m => ({ default: m.ReportsView })));
const ClaimsTrackingView = lazy(() => import("@/components/medical/ClaimsTrackingView").then(m => ({ default: m.ClaimsTrackingView })));
const SecuritySettingsView = lazy(() => import("@/components/medical/SecuritySettingsView").then(m => ({ default: m.SecuritySettingsView })));
const DataExportView = lazy(() => import("@/components/medical/DataExportView").then(m => ({ default: m.DataExportView })));
const ProviderMessaging = lazy(() => import("@/components/medical/ProviderMessaging").then(m => ({ default: m.ProviderMessaging })));
const PatientFeedbackView = lazy(() => import("@/components/medical/PatientFeedbackView").then(m => ({ default: m.PatientFeedbackView })));
const ConsentFormView = lazy(() => import("@/components/medical/ConsentFormView").then(m => ({ default: m.ConsentFormView })));
const BillingDashboardView = lazy(() => import("@/components/medical/BillingDashboardView").then(m => ({ default: m.BillingDashboardView })));
const StaffScheduleView = lazy(() => import("@/components/medical/StaffScheduleView").then(m => ({ default: m.StaffScheduleView })));
const ComplianceTrackerView = lazy(() => import("@/components/medical/ComplianceTrackerView").then(m => ({ default: m.ComplianceTrackerView })));
const ReminderSettingsView = lazy(() => import("@/components/medical/ReminderSettingsView").then(m => ({ default: m.ReminderSettingsView })));
const PatientInsuranceView = lazy(() => import("@/components/medical/PatientInsuranceView").then(m => ({ default: m.PatientInsuranceView })));
const PayerManagementView = lazy(() => import("@/components/medical/PayerManagementView").then(m => ({ default: m.PayerManagementView })));
const FeeScheduleView = lazy(() => import("@/components/medical/FeeScheduleView").then(m => ({ default: m.FeeScheduleView })));
const OhipClaimsView = lazy(() => import("@/components/medical/OhipClaimsView").then(m => ({ default: m.OhipClaimsView })));
const ClaimFormView = lazy(() => import("@/components/medical/ClaimFormView").then(m => ({ default: m.ClaimFormView })));
const PaymentPostingView = lazy(() => import("@/components/medical/PaymentPostingView").then(m => ({ default: m.PaymentPostingView })));
const EligibilityCheckView = lazy(() => import("@/components/medical/EligibilityCheckView").then(m => ({ default: m.EligibilityCheckView })));
const DenialAnalyticsView = lazy(() => import("@/components/medical/DenialAnalyticsView").then(m => ({ default: m.DenialAnalyticsView })));
const PatientStatementsView = lazy(() => import("@/components/medical/PatientStatementsView").then(m => ({ default: m.PatientStatementsView })));
const AppointmentRemindersView = lazy(() => import("@/components/medical/AppointmentRemindersView").then(m => ({ default: m.AppointmentRemindersView })));
const RoleManagementView = lazy(() => import("@/components/medical/RoleManagementView").then(m => ({ default: m.RoleManagementView })));
const PediatricGrowthChartsView = lazy(() => import("@/components/medical/PediatricGrowthChartsView").then(m => ({ default: m.PediatricGrowthChartsView })));
const CheckInKioskView = lazy(() => import("@/components/medical/CheckInKioskView").then(m => ({ default: m.CheckInKioskView })));
const ProviderProductivityView = lazy(() => import("@/components/medical/ProviderProductivityView").then(m => ({ default: m.ProviderProductivityView })));
const InventoryManagementView = lazy(() => import("@/components/medical/InventoryManagementView").then(m => ({ default: m.InventoryManagementView })));
const FormBuilderView = lazy(() => import("@/components/medical/FormBuilderView").then(m => ({ default: m.FormBuilderView })));
const FormDraftingView = lazy(() => import("@/components/medical/FormDraftingView").then(m => ({ default: m.FormDraftingView })));
const ClinicalDecisionSupportView = lazy(() => import("@/components/medical/ClinicalDecisionSupportView").then(m => ({ default: m.ClinicalDecisionSupportView })));
const OrderSetsView = lazy(() => import("@/components/medical/OrderSetsView").then(m => ({ default: m.OrderSetsView })));
const FHIRExportView = lazy(() => import("@/components/medical/FHIRExportView").then(m => ({ default: m.FHIRExportView })));
const ReferralTrackingView = lazy(() => import("@/components/medical/ReferralTrackingView").then(m => ({ default: m.ReferralTrackingView })));
const ClaimScrubberView = lazy(() => import("@/components/medical/ClaimScrubberView").then(m => ({ default: m.ClaimScrubberView })));
const CarePlanBuilderView = lazy(() => import("@/components/medical/CarePlanBuilderView").then(m => ({ default: m.CarePlanBuilderView })));
const PrivacyRecordsView = lazy(() => import("@/components/medical/PrivacyRecordsView").then(m => ({ default: m.PrivacyRecordsView })));
const IncidentReportingView = lazy(() => import("@/components/medical/IncidentReportingView").then(m => ({ default: m.IncidentReportingView })));
const PaymentPlanView = lazy(() => import("@/components/medical/PaymentPlanView").then(m => ({ default: m.PaymentPlanView })));
const RecallManagementView = lazy(() => import("@/components/medical/RecallManagementView").then(m => ({ default: m.RecallManagementView })));
const AuditAnalyticsView = lazy(() => import("@/components/medical/AuditAnalyticsView").then(m => ({ default: m.AuditAnalyticsView })));
const ComplianceReviewQueueView = lazy(() => import("@/components/medical/ComplianceReviewQueueView").then(m => ({ default: m.ComplianceReviewQueueView })));
const MedicationTimelineView = lazy(() => import("@/components/medical/MedicationTimelineView").then(m => ({ default: m.MedicationTimelineView })));
const DiseaseFlowsheetsView = lazy(() => import("@/components/medical/DiseaseFlowsheetsView").then(m => ({ default: m.DiseaseFlowsheetsView })));
const AutoAVSView = lazy(() => import("@/components/medical/AutoAVSView").then(m => ({ default: m.AutoAVSView })));
const PdfTemplateLibraryView = lazy(() => import("@/components/medical/PdfTemplateLibraryView").then(m => ({ default: m.PdfTemplateLibraryView })));
const PopulationHealthView = lazy(() => import("@/components/medical/PopulationHealthView").then(m => ({ default: m.PopulationHealthView })));
const DemographicsAnalyticsView = lazy(() => import("@/components/medical/DemographicsAnalyticsView").then(m => ({ default: m.DemographicsAnalyticsView })));
const CredentialingTrackerView = lazy(() => import("@/components/medical/CredentialingTrackerView").then(m => ({ default: m.CredentialingTrackerView })));
const MultiLocationView = lazy(() => import("@/components/medical/MultiLocationView").then(m => ({ default: m.MultiLocationView })));
const BatchPrintView = lazy(() => import("@/components/medical/BatchPrintView").then(m => ({ default: m.BatchPrintView })));
const HL7LabInterfaceView = lazy(() => import("@/components/medical/HL7LabInterfaceView").then(m => ({ default: m.HL7LabInterfaceView })));
const FHIRSubscriptionsView = lazy(() => import("@/components/medical/FHIRSubscriptionsView").then(m => ({ default: m.FHIRSubscriptionsView })));
const AIObservabilityView = lazy(() => import("@/components/medical/AIObservabilityView").then(m => ({ default: m.AIObservabilityView })));
const ClientObservabilityView = lazy(() => import("@/components/medical/ClientObservabilityView").then(m => ({ default: m.ClientObservabilityView })));
const LetterTemplatesView = lazy(() => import("@/components/medical/LetterTemplatesView").then(m => ({ default: m.LetterTemplatesView })));
const OCRChartImportView = lazy(() => import("@/components/medical/OCRChartImportView").then(m => ({ default: m.OCRChartImportView })));
const VideoVisitRoomView = lazy(() => import("@/components/medical/VideoVisitRoomView").then(m => ({ default: m.VideoVisitRoomView })));
const PROMsView = lazy(() => import("@/components/medical/PROMsView").then(m => ({ default: m.PROMsView })));
const NoShowRiskView = lazy(() => import("@/components/medical/NoShowRiskView").then(m => ({ default: m.NoShowRiskView })));
const ClinicalTrialMatchView = lazy(() => import("@/components/medical/ClinicalTrialMatchView").then(m => ({ default: m.ClinicalTrialMatchView })));
const CareGapOutreachView = lazy(() => import("@/components/medical/CareGapOutreachView").then(m => ({ default: m.CareGapOutreachView })));
const EducationAssignmentsView = lazy(() => import("@/components/medical/EducationAssignmentsView").then(m => ({ default: m.EducationAssignmentsView })));
const VaccineLotTrackerView = lazy(() => import("@/components/medical/VaccineLotTrackerView").then(m => ({ default: m.VaccineLotTrackerView })));
const DirectMessagingInboxView = lazy(() => import("@/components/medical/DirectMessagingInboxView").then(m => ({ default: m.DirectMessagingInboxView })));
const DeviceIntegrationsView = lazy(() => import("@/components/medical/DeviceIntegrationsView").then(m => ({ default: m.DeviceIntegrationsView })));
const PharmacogenomicsView = lazy(() => import("@/components/medical/PharmacogenomicsView").then(m => ({ default: m.PharmacogenomicsView })));
const RevenueDashboardView = lazy(() => import("@/components/medical/RevenueDashboardView").then(m => ({ default: m.RevenueDashboardView })));
const SdohScreeningView = lazy(() => import("@/components/medical/SdohScreeningView").then(m => ({ default: m.SdohScreeningView })));
const CommunityResourcesView = lazy(() => import("@/components/medical/CommunityResourcesView").then(m => ({ default: m.CommunityResourcesView })));
const BehavioralHealthView = lazy(() => import("@/components/medical/BehavioralHealthView").then(m => ({ default: m.BehavioralHealthView })));
const RpmDashboardView = lazy(() => import("@/components/medical/RpmDashboardView").then(m => ({ default: m.RpmDashboardView })));
const BhmCaseloadView = lazy(() => import("@/components/medical/BhmCaseloadView").then(m => ({ default: m.BhmCaseloadView })));
const PsychConsultsView = lazy(() => import("@/components/medical/PsychConsultsView").then(m => ({ default: m.PsychConsultsView })));
const EvidenceView = lazy(() => import("@/components/medical/EvidenceView").then(m => ({ default: m.EvidenceView })));
const AnnualExamView = lazy(() => import("@/components/medical/AnnualExamView").then(m => ({ default: m.AnnualExamView })));
const EconsultsView = lazy(() => import("@/components/medical/EconsultsView").then(m => ({ default: m.EconsultsView })));
const GroupVisitsView = lazy(() => import("@/components/medical/GroupVisitsView").then(m => ({ default: m.GroupVisitsView })));

function ViewLoader() {
  const ui = useUiTranslation();
  return (
    <div role="status" className="flex-1 flex items-center justify-center gap-2 p-8">
      <Loader2 className="w-6 h-6 animate-spin text-primary" />
      {ui("Loading view…")}
    </div>
  );
}

export default function Index() {
  const { user, loading: authLoading } = useAuth();
  const { isDemoMode, exitDemoMode } = useDemoMode();
  const ui = useUiTranslation();
  const { permissions, loading: rolesLoading, error: rolesError, revalidationError: rolesRevalidationError, retry: retryRoles } = useRoleAccess();
  const { logAction } = useAuditLog();
  const { toast } = useToast();
  const { messages, isLoading, error, sendMessage, clearMessages } = useMedicalChat();
  // Read from the clinician's profile rather than fixed at 30. The control in
  // Security Settings previously wrote nowhere and this value ignored it, so a
  // shortened timeout on a shared workstation never took effect.
  const { sessionTimeoutMinutes } = useSecurityPreferences();
  const { showWarning, remainingSeconds, extendSession, logout } = useSessionTimeout({
    timeoutMinutes: sessionTimeoutMinutes,
    warningMinutes: 2,
  });
  // Stripe sends the clinician back to /app?billing=…, and the step after
  // setup sends them to /app?billing=plans: both are for the Subscription
  // screen, which reads the outcome and clears the address itself.
  const openedWith = useLocation().search;
  const [currentView, setCurrentView, commitCurrentView] = useGuardedState<ViewType>(
    () => {
      const params = new URLSearchParams(openedWith);
      if (params.has("billing")) return "subscription";
      return params.get("view") === "settings" ? "settings" : "dashboard";
    },
  );
  // Which country the practice bills in, read once here so a deep link or a
  // legacy-views flag cannot render a US billing screen for a Canadian
  // practice. Refs #10. The sidebar already filters its links with the same
  // helper; this is the dispatch-side refusal.
  const { code: jurisdictionCode } = usePracticeJurisdiction();
  const [reviewQueue,setReviewQueue]=useState(false);
  useEffect(()=>setReviewQueue(false),[user?.id]);
  const [workbenchSeed,setWorkbenchSeed,commitWorkbenchSeed]=useGuardedState<import('@/lib/clinicalWorkbench').WorkbenchEditorSeed|null>(null);
  useEffect(()=>{if(currentView!=='note-detail'&&currentView!=='referral-letter')setWorkbenchSeed(null);},[currentView,setWorkbenchSeed]);
  const [showShortcutsDialog, setShowShortcutsDialog] = useState(false);
  const [notes, setNotes] = useState<PatientNote[]>([]);
  const [notesLoading, setNotesLoading] = useState(true);
  const [notesError, setNotesError] = useState(false);
  const noteLoadSequence = useRef(0);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [selectedNote, setSelectedNote, acknowledgeSavedNote] = useGuardedState<PatientNote | null>(null);
  const [selectedPatient, setSelectedPatient] = useGuardedState<Patient | null>(null);
  const [selectedAppointment, setSelectedAppointment] = useState<Appointment | null>(null);
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);
  const [selectedImmunization, setSelectedImmunization] = useState<Immunization | null>(null);
  const [isNewNote, setIsNewNote, acknowledgeCreatedNote] = useGuardedState(false);
  useEffect(()=>{if(isNewNote||!['notes','note-detail'].includes(currentView))setReviewQueue(false);},[isNewNote,currentView]);
  const [isNewPatient, setIsNewPatient] = useGuardedState(false);
  const [isNewAppointment, setIsNewAppointment] = useState(false);
  const [isNewTask, setIsNewTask] = useState(false);
  const [isNewImmunization, setIsNewImmunization] = useState(false);
  const [evidenceContext, setEvidenceContext] = useState<{
    patientId: string | null;
    patientLabel: string | null;
    question: string | null;
  } | null>(null);
  const [activeEncounter, setActiveEncounter] = useState<{
    appointmentId: string;
    patient: Patient;
    /** The visit's type, when the screen that started it knew it. */
    appointmentType: string | null;
  } | null>(null);
  const [correctingVital, setCorrectingVital] = useState<Vitals | null>(null);
  /**
   * Held here rather than in the screen, so opening a note from a filtered
   * list and coming back does not silently reset the filter and hide the row
   * that was just worked on.
   */
  const [finishDayFilters, setFinishDayFilters] = useState<FinishDayFilters>(
    DEFAULT_FINISH_DAY_FILTERS,
  );

  // Effective user for demo mode
  const effectiveUser = isDemoMode ? DEMO_USER : user;

  useEffect(() => {
    // In demo mode the backend shim serves fixtures for these same queries,
    // so the normal fetch path populates the tour with sample data.
    if (effectiveUser) {
      fetchNotes();
      fetchPatients();
    }
  }, [effectiveUser?.id]);

  const fetchNotes = async (): Promise<PatientNote[]> => {
    if (!effectiveUser) return [];
    const sequence = ++noteLoadSequence.current;
    setNotesLoading(true); setNotesError(false);
    const { data, error: notesLoadError } = await supabase
      .from('patient_notes')
      .select('*')
      .eq('physician_id', effectiveUser.id)
      .order('updated_at', { ascending: false });

    if (sequence !== noteLoadSequence.current) return [];
    setNotesLoading(false);
    if (notesLoadError || !data) { setNotesError(true); return []; }
    const mapped = data.map(noteFromRow);
    setNotes(mapped);
    return mapped;
  };

  const fetchPatients = async () => {
    if (!effectiveUser) return;
    // All pages (the server caps one read at 1,000 rows), with dates of birth
    // read as calendar days and the photo carried, so opening a chart from
    // anywhere gives the form the whole chart.
    const { data, error } = await fetchActivePatients(supabase as unknown as PatientsClient, effectiveUser.id);
    if (error || !data) {
      console.error('Error fetching patients:', error);
      return;
    }
    setPatients(data);
  };

  // The patient list is shared by the vitals form, the scribe and the schedule,
  // and it was read at sign-in and on coming back from a chart only — so a
  // patient imported, merged or archived from the list was still offered (or
  // missing) until a reload. Read again on entering each screen that picks one.
  const fetchPatientsRef = useRef(fetchPatients);
  fetchPatientsRef.current = fetchPatients;
  const effectiveUserId = effectiveUser?.id;
  useEffect(() => {
    if (!effectiveUserId) return;
    if (currentView === "vitals-form" || currentView === "voice-notes" || currentView === "daily-schedule") {
      void fetchPatientsRef.current();
    }
  }, [currentView, effectiveUserId]);

  /**
   * The most prominent button in the shell. Chat is not part of the pilot, so
   * where it is not enabled a new consultation is the one the pilot ships: the
   * scribe, with nobody bound to it yet.
   */
  const handleNewChat = useCallback(() => {
    if (!isViewEnabled("chat")) {
      setActiveEncounter(null);
      setCurrentView("voice-notes");
      return;
    }
    clearMessages();
    setCurrentView("chat");
  }, [clearMessages, setCurrentView]);

  /**
   * True, with the reason on screen, when the plan would refuse a new note.
   *
   * Asked before the visit is written up, as the recorder asks before it
   * records. The server refused the note at Save, once it was all typed.
   */
  const newNoteRefused = useCallback((): boolean => {
    const refusal = newVisitRefusal(planStatusStore.get().status);
    if (!refusal) return false;
    announcePlanRefused({ code: refusal, acted: true, asked: true });
    return true;
  }, []);

  const handleNewNote = useCallback(() => {
    if (newNoteRefused()) return;
    setWorkbenchSeed(null);
    setSelectedNote(null);
    setIsNewNote(true);
    setCurrentView("note-detail");
  }, [newNoteRefused, setSelectedNote, setIsNewNote, setCurrentView,setWorkbenchSeed]);

  const handleSelectNote = useCallback((note: PatientNote) => {
    void openNoteSelection(() => {
      commitWorkbenchSeed(null);
      acknowledgeSavedNote(note);
      acknowledgeCreatedNote(false);
      commitCurrentView("note-detail");
    });
  }, [acknowledgeSavedNote, acknowledgeCreatedNote, commitCurrentView, commitWorkbenchSeed]);

  const handleSaveNote = useCallback(async (note: PatientNote, options?: { stay: boolean }): Promise<boolean> => {
    if (!user) return false;
    const noteData: any = {
      physician_id: user.id,
      patient_id: note.patientId || null,
      appointment_id: note.appointmentId || null,
      patient_name: note.patientName,
      chief_complaint: note.chiefComplaint,
      notes: note.notes,
      diagnosis: note.diagnosis || null,
      treatment_plan: note.treatmentPlan || null,
      status: toDbStatus(note.status),
      transcript: note.transcript || null,
      transcript_turns: note.transcriptTurns?.length ? note.transcriptTurns : null,
      audio_path: note.audioPath || null,
      audio_duration_seconds: note.audioDurationSeconds ?? null,
      rejection_reason: note.rejectionReason || null,
      regenerated_at: note.regeneratedAt ? note.regeneratedAt.toISOString() : null,
    };

    let persistedId = isNewNote ? '' : note.id;
    if (isNewNote) {
      const { data, error } = await supabase.from('patient_notes').insert(noteData).select('id').single();
      if (error) {
        toast({ title: ui('Could not save note'), description: error.message, variant: 'destructive' });
        return false;
      }
      persistedId = data.id;
      await logAction({
        action: 'create',
        tableName: 'patient_notes',
        recordId: data.id,
        patientId: note.patientId,
        patientName: note.patientName,
        newValues: noteData,
      });
    } else {
      let q = supabase.from('patient_notes').update(noteData).eq('id', note.id);
      if (note.version != null) q = q.eq('version', note.version);
      const { data, error } = await q.select('id').maybeSingle();
      if (error) {
        toast({ title: ui('Could not save note'), description: error.message, variant: 'destructive' });
        return false;
      }
      if (!data) {
        toast({
          title: ui('This note was changed by someone else'),
          description: ui('Reload the note and try again.'),
          variant: 'destructive',
        });
        return false;
      }
      persistedId = data.id;
      await logAction({
        action: 'update',
        tableName: 'patient_notes',
        recordId: note.id,
        patientId: note.patientId,
        patientName: note.patientName,
        newValues: noteData,
      });
    }
    if (note.appointmentId && toDbStatus(note.status) === 'approved') {
      // A booked visit cannot jump to completed. Walk the steps the schedule accepts.
      const finished = await advanceAppointment(
        supabaseAppointmentStatusClient(),
        note.appointmentId,
        'completed',
        'Note approved',
      );
      if (finished.ok === false) {
        toast({
          title: ui('Note saved, but the visit could not be marked complete'),
          description: finished.error?.message
            || (finished.reason === 'unread'
              ? ui('The visit status could not be read.')
              : ui('That change is not allowed for a visit in this status.')),
          variant: 'destructive',
        });
      } else {
        setActiveEncounter(null);
      }
    }
    const latest = await fetchNotes();
    // Stay on the signed note so the EMR handoff ledger is the next step.
    // Approval completed the visit; it did not file the document in the EMR.
    // Re-select the persisted row so `signedAt` / `contentHash` lock the
    // editor and the ledger can query by the real note id.
    if (toDbStatus(note.status) === 'approved' || options?.stay) {
      const persisted = latest.find((row) => row.id === persistedId);
      if (persisted) {
        acknowledgeSavedNote(persisted);
        acknowledgeCreatedNote(false);
      }
    } else {
      setCurrentView("notes");
    }
    return true;
  }, [user, isNewNote, logAction, toast, ui, acknowledgeSavedNote, acknowledgeCreatedNote, setCurrentView]);

  const handleDeleteNote = useCallback(async (noteId: string): Promise<boolean> => {
    const note = notes.find(n => n.id === noteId);
    if (note?.signedAt || note?.status === 'approved') {
      toast({
        title: ui('Signed notes cannot be deleted'),
        description: ui('Add an addendum if the record needs a correction.'),
        variant: 'destructive',
      });
      return false;
    }
    const { error } = await supabase.from('patient_notes').delete().eq('id', noteId);
    if (error) {
      // A foreign-key refusal is reported by the API as "references a record
      // that does not exist", which describes the opposite of what happened:
      // something still points at this note.
      const stillLinked = /references a record/i.test(error.message);
      toast({
        title: ui('Could not delete note'),
        description: stillLinked ? ui('This note is still linked to other records, so it cannot be deleted right now.') : error.message,
        variant: 'destructive',
      });
      return false;
    }

    // The recording has no row of its own, so deleting the note is the only
    // thing that can clean it up. A failure here is logged rather than
    // surfaced: the clinical record is already gone and there is nothing the
    // clinician can do about an orphaned object.
    if (note?.audioPath) {
      const { error: audioError } = await supabase.storage.from('patient-documents').remove([note.audioPath]);
      if (audioError) console.error('could not delete encounter audio', audioError);
    }

    if (note) {
      await logAction({
        action: 'delete',
        tableName: 'patient_notes',
        recordId: noteId,
        patientId: note.patientId,
        patientName: note.patientName,
      });
    }
    await fetchNotes();
    return true;
  }, [notes, logAction, toast, ui]);

  const handleBackFromNote = useCallback(() => {
    setSelectedNote(null);
    setIsNewNote(false);
    setCurrentView("notes");
  }, [setSelectedNote, setIsNewNote, setCurrentView]);

  const handleNewPatient = useCallback(() => {
    setSelectedPatient(null);
    setIsNewPatient(true);
    setCurrentView("patient-detail");
  }, [setSelectedPatient, setIsNewPatient, setCurrentView]);

  const handleSelectPatient = useCallback((patient: Patient) => {
    setSelectedPatient(patient);
    setIsNewPatient(false);
    setCurrentView("patient-detail");
  }, [setSelectedPatient, setIsNewPatient, setCurrentView]);

  /**
   * Opening a chart by id, for a row that knows the patient but has no note or
   * appointment to open — a recording that was never linked to either.
   *
   * A patient not in the loaded list has been archived since. The chart is not
   * opened on a guess; the clinician is left where they were.
   */
  const handleOpenPatientById = useCallback((patientId: string) => {
    const patient = patients.find((p) => p.id === patientId);
    if (!patient) return;
    handleSelectPatient(patient);
  }, [handleSelectPatient, patients]);

  const handleBackFromPatient = useCallback(() => {
    setSelectedPatient(null);
    setIsNewPatient(false);
    setCurrentView("patients");
    fetchPatients();
  }, [setSelectedPatient, setIsNewPatient, setCurrentView]);

  const handleNewPrescription = useCallback(() => {
    setCurrentView("prescription-form");
  }, [setCurrentView]);

  const handleBackFromPrescription = useCallback(() => {
    setCurrentView("prescriptions");
  }, [setCurrentView]);

  // The form is opened from the calendar, the appointments list or the waitlist;
  // it returns to whichever opened it. It used to return to the appointments
  // list unconditionally, which the shipped build does not enable, so saving
  // from the calendar landed on "Not part of the pilot".
  const appointmentReturnView = useRef<ViewType>("appointment-calendar");
  const rememberAppointmentReturn = useCallback(() => {
    if (currentView !== "appointment-form") appointmentReturnView.current = currentView;
  }, [currentView]);

  const handleNewAppointment = useCallback(() => {
    rememberAppointmentReturn();
    setSelectedAppointment(null);
    setIsNewAppointment(true);
    setCurrentView("appointment-form");
  }, [setCurrentView, rememberAppointmentReturn]);

  const handleSelectAppointment = useCallback((appointment: Appointment) => {
    rememberAppointmentReturn();
    setSelectedAppointment(appointment);
    setIsNewAppointment(false);
    setCurrentView("appointment-form");
  }, [setCurrentView, rememberAppointmentReturn]);

  const handleBackFromAppointment = useCallback(() => {
    setSelectedAppointment(null);
    setIsNewAppointment(false);
    const back = appointmentReturnView.current;
    setCurrentView(isViewEnabled(back) ? back : "appointment-calendar");
  }, [setCurrentView]);

  const handleNewLab = useCallback(() => {
    setCurrentView("lab-form");
  }, [setCurrentView]);

  const handleBackFromLab = useCallback(() => {
    setCurrentView("labs");
  }, [setCurrentView]);

  const handleNewVitals = useCallback(() => {
    setCorrectingVital(null);
    setCurrentView("vitals-form");
  }, [setCurrentView]);

  const handleCorrectVitals = useCallback((vital: Vitals) => {
    setCorrectingVital(vital);
    setCurrentView("vitals-form");
  }, [setCurrentView]);

  const handleBackFromVitals = useCallback(() => {
    setCorrectingVital(null);
    setCurrentView("vitals");
  }, [setCurrentView]);

  const handleDocumentVisit = useCallback((patient: Patient) => {
    if (!user) return;
    void (async () => {
      const { start, end } = clinicDayRange(clinicToday());
      const { data, error } = await supabase
        .from('appointments')
        .select('id, status, scheduled_at, appointment_type')
        .eq('physician_id', user.id)
        .eq('patient_id', patient.id)
        .gte('scheduled_at', start.toISOString())
        .lt('scheduled_at', end.toISOString());
      if (error) {
        toast({
          title: ui('Could not open the visit'),
          description: error.message,
          variant: 'destructive',
        });
        return;
      }
      const choice = visitToDocument((data ?? []).map((row) => ({
        id: row.id,
        status: row.status ?? 'scheduled',
        scheduledAt: row.scheduled_at,
      })));
      if (choice) {
        const writes = writesToReach(choice.status, 'with-provider', 'Encounter started');
        if (writes) {
          for (const values of writes) {
            const { error: updateError } = await supabase
              .from('appointments')
              .update(values)
              .eq('id', choice.appointmentId);
            if (updateError) {
              toast({
                title: ui('Could not open the visit'),
                description: ui('The schedule could not be updated, so the visit was not opened.'),
                variant: 'destructive',
              });
              return;
            }
          }
        }
      }
      setPatients((current) => (current.some((item) => item.id === patient.id) ? current : [...current, patient]));
      const chosen = choice ? (data ?? []).find((row) => row.id === choice.appointmentId) : undefined;
      setActiveEncounter({ appointmentId: choice?.appointmentId, patient, appointmentType: chosen?.appointment_type ?? null });
      setCurrentView('voice-notes');
    })();
  }, [user, toast, ui, setCurrentView]);

  const handleCheckInVisit = useCallback(async (appointmentId: string, patientName: string): Promise<boolean> => {
    const { error } = await supabase
      .from('appointments')
      .update({
        check_in_status: 'checked-in',
        status: 'checked-in',
        last_event_reason: 'Checked in',
      })
      .eq('id', appointmentId);
    if (error) {
      toast({
        title: ui('Error'),
        description: scheduleRefusalMessage(classifyScheduleRefusal(error), 'check-in', ui),
        variant: 'destructive',
      });
      return false;
    }
    toast({
      title: ui('Patient Checked In'),
      description: ui('{name} has been checked in.', { name: patientName }),
    });
    return true;
  }, [toast, ui]);

  const handleRoomPatient = useCallback(async (appointmentId: string, patientName: string): Promise<boolean> => {
    const { error } = await supabase
      .from('appointments')
      .update({
        status: 'in-room',
        check_in_status: 'in-room',
        last_event_reason: 'Status changed to in-room',
      })
      .eq('id', appointmentId);
    if (error) {
      toast({
        title: ui('Error'),
        description: scheduleRefusalMessage(classifyScheduleRefusal(error), 'status', ui),
        variant: 'destructive',
      });
      return false;
    }
    toast({
      title: ui('In Room'),
      description: ui('{name} is in the room.', { name: patientName }),
    });
    return true;
  }, [toast, ui]);

  const handleNoShowVisit = useCallback(async (appointmentId: string, patientName: string): Promise<boolean> => {
    const { error } = await supabase
      .from('appointments')
      .update({
        status: 'no-show',
        check_in_status: 'no-show',
        last_event_reason: 'No show',
      })
      .eq('id', appointmentId);
    if (error) {
      toast({
        title: ui('Error'),
        description: scheduleRefusalMessage(classifyScheduleRefusal(error), 'no-show', ui),
        variant: 'destructive',
      });
      return false;
    }
    toast({
      title: ui('Status Updated'),
      description: ui('Recorded a no-show for {name}', { name: patientName }),
    });
    return true;
  }, [toast, ui]);

  const handleCancelVisit = useCallback(async (appointmentId: string, patientName: string): Promise<boolean> => {
    const { error } = await supabase
      .from('appointments')
      .update({
        status: 'cancelled',
        check_in_status: 'cancelled',
        last_event_reason: 'Cancelled',
      })
      .eq('id', appointmentId);
    if (error) {
      toast({
        title: ui('Error'),
        description: scheduleRefusalMessage(classifyScheduleRefusal(error), 'cancel', ui),
        variant: 'destructive',
      });
      return false;
    }
    toast({
      title: ui('Cancel Appointment'),
      description: ui('Cancelled appointment for {name}', { name: patientName }),
    });
    return true;
  }, [toast, ui]);

  const handleCheckoutVisit = useCallback(async (appointmentId: string, patientName: string): Promise<boolean> => {
    const { error } = await supabase
      .from('appointments')
      .update({
        status: 'checkout',
        check_in_status: 'checkout',
        last_event_reason: 'Status changed to checkout',
      })
      .eq('id', appointmentId);
    if (error) {
      toast({
        title: ui('Error'),
        description: scheduleRefusalMessage(classifyScheduleRefusal(error), 'status', ui),
        variant: 'destructive',
      });
      return false;
    }
    toast({
      title: ui('Checkout'),
      description: ui('{name} is at checkout.', { name: patientName }),
    });
    return true;
  }, [toast, ui]);

  const handleFinishVisit = useCallback(async (appointmentId: string, patientName: string): Promise<boolean> => {
    // A checked-in visit moves to completed in one step. A booked visit is
    // checked in first, so the finish never skips the arrival the database requires.
    const finished = await advanceAppointment(
      supabaseAppointmentStatusClient(),
      appointmentId,
      'completed',
      'Visit finished',
    );
    if (finished.ok === false) {
      toast({
        title: ui('Error'),
        description: finished.reason === 'unread'
          ? ui('Visit status unavailable. Nothing is marked complete; retry the status check.')
          : scheduleRefusalMessage(
            finished.error ? classifyScheduleRefusal(finished.error) : 'invalid-transition',
            'status',
            ui,
          ),
        variant: 'destructive',
      });
      return false;
    }
    toast({
      title: ui('Visit finished'),
      description: ui('{name}\u2019s visit is finished. The note was not changed.', { name: patientName }),
    });
    return true;
  }, [toast, ui]);

  const handleStartEncounter = useCallback((appointment: Appointment) => {
    const patient = patients.find((p) => p.id === appointment.patientId);
    if (!patient) return;
    setActiveEncounter({ appointmentId: appointment.id, patient, appointmentType: appointment.appointmentType });
    setCurrentView("voice-notes");
  }, [patients, setCurrentView]);

  /**
   * Starting an encounter from today's book or the end-of-day queue.
   * Both know the appointment and patient by id. A chart already in memory
   * is used immediately; otherwise it is read so the scribe is bound to the
   * real chart. With no chart, the schedule is where the visit can be fixed.
   */
  const handleStartEncounterById = useCallback(async (appointmentId: string, patientId: string | null, appointmentType?: string): Promise<boolean> => {
    const open = async (patient: Patient): Promise<boolean> => {
      // Bring a booked visit in, then mark it with the clinician, before the
      // scribe opens. A refused write leaves the visit as it is and stays here.
      const started = await advanceAppointment(
        supabaseAppointmentStatusClient(),
        appointmentId,
        'with-provider',
        'Encounter started',
      );
      if (started.ok === false) {
        toast({
          title: ui('Could not open the visit'),
          description: ui('The schedule could not be updated, so the visit was not opened.'),
          variant: 'destructive',
        });
        return false;
      }
      setActiveEncounter({ appointmentId, patient, appointmentType: appointmentType ?? null });
      setCurrentView("voice-notes");
      return true;
    };
    if (!patientId) {
      setCurrentView("daily-schedule");
      return true;
    }
    const known = patients.find((p) => p.id === patientId);
    if (known) return open(known);
    const { data, error } = await supabase
      .from('patients')
      .select('*')
      .eq('id', patientId)
      .is('archived_at', null)
      .maybeSingle();
    if (error || !data) {
      setCurrentView("daily-schedule");
      return true;
    }
    const patient = patientFromRow(data as PatientRowShape);
    setPatients((current) => (current.some((item) => item.id === patient.id) ? current : [...current, patient]));
    return open(patient);
  }, [patients, setCurrentView, toast, ui]);

  /**
   * Opening a note by id — from Finish my day, a chart's note links, a task's
   * source note, or a visit the scribe has just attached.
   *
   * The list is read at sign-in and after saves, so a note written since is not
   * in it. Returning quietly then left the clinician on the same screen with
   * nothing said; the row is read directly instead, and a note that genuinely
   * cannot be opened says so.
   */
  const handleOpenNoteById = useCallback(async (noteId: string, forceFresh=false) => {
    const known = notes.find((n) => n.id === noteId);
    if (known&&!forceFresh) {
      handleSelectNote(known);
      return;
    }
    const { data, error: readError } = effectiveUserId
      ? await supabase.from('patient_notes').select('*').eq('id', noteId).eq('physician_id', effectiveUserId).maybeSingle()
      : { data: null, error: null };
    if (readError || !data) {
      toast({
        title: ui('That note could not be opened'),
        description: readError
          ? ui('It could not be loaded. Check your connection and try again.')
          : ui('It may have been deleted. Check the notes list.'),
        variant: 'destructive',
      });
      return;
    }
    const opened = noteFromRow(data as PatientNoteRow);
    setNotes((current) => (current.some((n) => n.id === opened.id) ? current : [opened, ...current]));
    handleSelectNote(opened);
  }, [notes, handleSelectNote, effectiveUserId, toast, ui]);

  const handleNewTask = useCallback(() => {
    setSelectedTask(null);
    setIsNewTask(true);
    setCurrentView("task-form");
  }, [setCurrentView]);

  const handleSelectTask = useCallback((task: Task) => {
    setSelectedTask(task);
    setIsNewTask(false);
    setCurrentView("task-form");
  }, [setCurrentView]);

  const handleBackFromTask = useCallback(() => {
    setSelectedTask(null);
    setIsNewTask(false);
    setCurrentView("tasks");
  }, [setCurrentView]);

  const handleNewImmunization = useCallback(() => {
    setSelectedImmunization(null);
    setIsNewImmunization(true);
    setCurrentView("immunization-form");
  }, [setCurrentView]);

  const handleSelectImmunization = useCallback((immunization: Immunization) => {
    setSelectedImmunization(immunization);
    setIsNewImmunization(false);
    setCurrentView("immunization-form");
  }, [setCurrentView]);

  const handleBackFromImmunization = useCallback(() => {
    setSelectedImmunization(null);
    setIsNewImmunization(false);
    setCurrentView("immunizations");
  }, [setCurrentView]);

  const handleScheduleFromWaitlist = useCallback((entry: any) => {
    rememberAppointmentReturn();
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
  }, [setCurrentView, rememberAppointmentReturn]);

  const handleGlobalSearch = useCallback((view: ViewType, id?: string) => {
    if (id && view === 'patient-detail') {
      const known = patients.find((p) => p.id === id);
      if (known) {
        handleSelectPatient(known);
        return;
      }
      void (async () => {
        const { data, error } = await supabase
          .from('patients')
          .select('*')
          .eq('id', id)
          .is('archived_at', null)
          .maybeSingle();
        if (error || !data) {
          toast({
            title: ui('Chart not opened'),
            description: error?.message ?? ui('That chart is not available.'),
            variant: 'destructive',
          });
          return;
        }
        const patient = patientFromRow(data as PatientRowShape);
        setPatients((current) => (current.some((item) => item.id === patient.id) ? current : [...current, patient]));
        handleSelectPatient(patient);
      })();
      return;
    }
    if (id && view === 'note-detail') {
      const note = notes.find(n => n.id === id);
      if (note) handleSelectNote(note);
      return;
    }
    setCurrentView(view);
  }, [patients, notes, handleSelectPatient, handleSelectNote, setCurrentView, toast, ui]);

  // Require a Lovable Cloud session at the root route. Demo mode is opt-in only.
  if (authLoading) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-background">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!user && !isDemoMode) {
    return <Navigate to="/auth" replace />;
  }

  return (
    <>
      <Helmet>
        <title>{viewTitle(currentView, isNewNote)}</title>
        <meta name="description" content="Your GPTDoc dashboard: patients, notes, appointments, tasks, and clinical tools." />
        <meta name="robots" content="noindex, nofollow" />
      </Helmet>
      <div className="clinic-shell flex flex-col bg-background">
      <DemoBanner />
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      <Suspense fallback={null}>
        <GlobalSearch onNavigate={handleGlobalSearch} />
      </Suspense>
      <Suspense fallback={<div className="hidden md:block w-64 bg-card border-r border-border" />}>
        <Sidebar
          currentView={currentView}
          onViewChange={setCurrentView}
          onNewNote={handleNewNote}
          onNewChat={handleNewChat}
        />
      </Suspense>
      <OpenChartNoteContext.Provider value={handleOpenNoteById}><main className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* Not a page of its own: a refresh that failed after roles had loaded
            keeps the last good permissions, so nothing on screen — least of all
            a recording — is replaced because of it. */}
        {rolesRevalidationError && <PermissionsRefreshBanner error={rolesRevalidationError} onRetry={retryRoles} />}
        <Suspense fallback={null}>
          <TwoFactorNudge currentView={currentView} onNavigate={setCurrentView} />
        </Suspense>
        <PlanAccessNotices view={currentView} onSeePlans={() => setCurrentView("subscription")} />
        {/* The room the notices above leave. Screens that ask for the full
            height were given all of it, notices or not, and the end of the
            note, the patient list or the chart was pushed off the bottom. */}
        <div className="flex min-h-0 flex-1 flex-col">
        <Suspense fallback={<ViewLoader />}>
          {/* Gated where views are dispatched, not only where they are listed.
              The sidebar filters its own links, which hides a route without
              refusing it — a dashboard widget, the global search or any in-app
              button sets currentView directly. */}
          {!isViewEnabled(currentView) && <ViewNotInPilot viewKey={currentView} />}
          {isViewEnabled(currentView) && !viewAvailable(jurisdictionCode, currentView) && (
            <div className="flex-1 overflow-auto p-6">
              <Card className="max-w-2xl">
                <CardHeader>
                  <CardTitle className="text-base flex items-center gap-2">
                    <Globe className="w-4 h-4 text-muted-foreground" />
                    Not available in this practice's jurisdiction
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-sm text-muted-foreground">
                  <p>
                    This screen applies billing rules that don't exist where this practice bills,
                    so it isn't shown here. Nothing has gone wrong.
                  </p>
                  <Button variant="outline" onClick={() => setCurrentView("dashboard")}>Back to dashboard</Button>
                </CardContent>
              </Card>
            </div>
          )}
          {isViewEnabled(currentView) && viewAvailable(jurisdictionCode, currentView) && rolesLoading && <ViewLoader />}
          {/* Permissions are decided here as well as in the sidebar, because
              only this refuses to render. Held until the role has loaded:
              permissions start empty, so deciding early would flash "not
              permitted" at everyone on every boot. */}
          {/* A failed load is not a refusal, and must not be reported as one:
              the permission set is empty in both cases, so only rolesError
              separates them. */}
          {isViewEnabled(currentView) && viewAvailable(jurisdictionCode, currentView) && !rolesLoading && rolesError && (
            <PermissionsUnavailable error={rolesError} onRetry={retryRoles} />
          )}
          {isViewEnabled(currentView) && viewAvailable(jurisdictionCode, currentView) && !rolesLoading && !rolesError && !hasViewPermission(currentView, permissions) && (
            <ViewNotPermitted />
          )}
          {isViewEnabled(currentView) && viewAvailable(jurisdictionCode, currentView) && !rolesLoading && !rolesError && hasViewPermission(currentView, permissions) && (<>
          {currentView === "dashboard" && (
            <DashboardView 
              onNavigate={setCurrentView} 
              onNewNote={handleNewNote} 
              onNewTask={handleNewTask}
              onSelectPatient={handleSelectPatient}
              onOpenPatient={handleOpenPatientById}
              onOpenNote={handleOpenNoteById}
              onStartVisit={handleStartEncounterById}
              onCheckIn={handleCheckInVisit}
              onFinishVisit={handleFinishVisit}
              onRoomPatient={handleRoomPatient}
              onNoShow={handleNoShowVisit}
              onCheckout={handleCheckoutVisit}
              onCancel={handleCancelVisit}
              patients={patients}
            />
          )}
          {currentView === "chat" && (
            <ChatView messages={messages} onSendMessage={sendMessage} isLoading={isLoading} error={error} patients={patients} />
          )}
          {currentView === "research" && <ResearchHubView />}
          {currentView === "appointments" && (
            <AppointmentsListView onNewAppointment={handleNewAppointment} onSelectAppointment={handleSelectAppointment} onOpenNote={handleOpenNoteById} />
          )}
          {currentView === "appointment-form" && (
            <AppointmentFormView appointment={selectedAppointment} patients={patients} onBack={handleBackFromAppointment} isNew={isNewAppointment} />
          )}
          {currentView === "notes" && (
            <div className="flex h-full flex-col">
              <StartedNoteNotice patients={patients} onOpen={handleNewNote} />
              <ReviewQueueStart onOpen={async id=>{setReviewQueue(true);await handleOpenNoteById(id,true);}}/>
              <div className="flex min-h-0 flex-1 flex-col">
              {notesLoading ? <ViewLoader /> : notesError ? <div role="alert" className="p-6">{ui("Notes could not be loaded.")} <button className="underline" onClick={() => void fetchNotes()}>{ui("Retry notes")}</button></div>
                : <NotesListView notes={notes} onSelectNote={note=>{setReviewQueue(false);handleSelectNote(note);}}/>}
              </div>
            </div>
          )}
          {currentView === "day-closeout" && (
            <DayCloseoutView
              onOpenNote={handleOpenNoteById}
              onStartEncounter={handleStartEncounterById}
              onOpenPatient={handleOpenPatientById}
              onOpenLetter={(kind, patientId, draftId) => {
                setLetterHandoff({ patientId, kind, draftId });
                setCurrentView(kind === 'referral_letter' ? 'referral-letter' : 'work-note');
              }}
              filters={finishDayFilters}
              onFiltersChange={setFinishDayFilters}
            />
          )}
          {currentView === "note-detail" && (
              <NoteDetailView key={selectedNote?.id ?? workbenchSeed?.documentId ?? 'new-note'} workbenchSeed={workbenchSeed?.kind==='note'?workbenchSeed:undefined} note={selectedNote} onBack={handleBackFromNote} onSave={handleSaveNote} onDelete={handleDeleteNote} isNew={isNewNote} onNavigate={setCurrentView} patients={patients}
              onExitReview={reviewQueue?()=>setReviewQueue(false):undefined}
              onNextReview={reviewQueue?async()=>{try{const next=await nextReviewNote(selectedNote?.id);if(next)await handleOpenNoteById(next,true);else{setReviewQueue(false);toast({title:ui('End of this review pass'),description:ui('Earlier or skipped notes may still need review. Restart the queue to check.')});}}catch(error){toast({title:ui('Review queue unavailable'),description:(error as Error).message,variant:'destructive'});}}:undefined}/>
          )}
          {currentView === "patients" && (
            <PatientsListView onSelectPatient={handleSelectPatient} onNewPatient={handleNewPatient} />
          )}
          {currentView === "patient-detail" && (
            <PatientDetailView
              patient={selectedPatient}
              onBack={handleBackFromPatient}
              isNew={isNewPatient}
              onOpenEvidence={(pid, plabel, q) => {
                setEvidenceContext({ patientId: pid, patientLabel: plabel, question: q });
                setCurrentView("evidence");
              }}
              onOpenNote={handleOpenNoteById}
              onOpenLetter={(kind) => setCurrentView(kind === 'referral_letter' ? 'referral-letter' : 'work-note')}
              onDocumentVisit={selectedPatient ? () => handleDocumentVisit(selectedPatient) : undefined}
              onOpenWorkbenchDraft={seed=>{if(seed.kind==='note'&&newNoteRefused())return;setWorkbenchSeed(seed);if(seed.kind==='note'){setSelectedNote(null);setIsNewNote(true);setCurrentView('note-detail');}else if(seed.kind==='referral')setCurrentView('referral-letter');}}
            />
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
          {currentView === "calculators" && <CalculatorsView />}
          {currentView === "vitals" && (
            <VitalsView onNewVitals={handleNewVitals} onCorrectVitals={handleCorrectVitals} />
          )}
          {currentView === "vitals-form" && (
            <VitalsFormView
              patients={patients}
              onBack={handleBackFromVitals}
              correcting={correctingVital}
            />
          )}
          {currentView === "code-lookup" && <CodeLookupView />}
          {currentView === "drug-interactions" && <DrugInteractionView />}
          {currentView === "referral-letter" && <ReferralLetterView workbenchSeed={workbenchSeed?.kind==='referral'?workbenchSeed:undefined} onOpenNote={handleOpenNoteById} />}
          {currentView === "work-note" && <WorkNoteView onOpenNote={handleOpenNoteById} />}
          {currentView === "settings" && <ProfileSettingsView />}
          {currentView === "subscription" && <SubscriptionView />}
          {currentView === "tasks" && <TasksView onNewTask={handleNewTask} onSelectTask={handleSelectTask} />}
          {currentView === "task-form" && <TaskFormView task={selectedTask} patients={patients} onBack={handleBackFromTask} isNew={isNewTask} />}
          {currentView === "documents" && <DocumentsView patients={patients} />}
          {currentView === "immunizations" && <ImmunizationsView onNewImmunization={handleNewImmunization} onSelectImmunization={handleSelectImmunization} />}
          {currentView === "immunization-form" && <ImmunizationFormView immunization={selectedImmunization} patients={patients} onBack={handleBackFromImmunization} isNew={isNewImmunization} />}
          {currentView === "analytics" && <AnalyticsView />}
          {currentView === "audit-log" && <AuditLogView />}
          {currentView === "break-glass" && <BreakGlassAccessView />}
          {currentView === "templates" && <TemplateManagementView />}
          {currentView === "waitlist" && <WaitlistView patients={patients} onScheduleFromWaitlist={handleScheduleFromWaitlist} />}
          {currentView === "portal-messages" && <PortalMessagesView />}
          {currentView === "practice" && <PracticeManagementView />}
          {currentView === "appointment-calendar" && <AppointmentCalendarView onNewAppointment={handleNewAppointment} onSelectAppointment={handleSelectAppointment} onOpenPatient={handleOpenPatientById} onStartConsultation={appointment => handleStartEncounterById(appointment.id, appointment.patientId ?? null, appointment.appointmentType)} />}
          {currentView === "medication-favorites" && <MedicationFavoritesView />}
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
            <DailyScheduleView patients={patients} onStartEncounter={handleStartEncounter} onOpenNote={handleOpenNoteById} onOpenPatient={handleOpenPatientById} onStartLetter={(kind, patientId, sourceNoteId) => {
              void unsavedWork.request(() => {
                setLetterHandoff({ patientId, kind, sourceNoteId });
                setCurrentView(kind === 'work_note' ? 'work-note' : 'referral-letter');
              });
            }} />
          )}
          {currentView === "message-templates" && <MessageTemplatesView />}
          {currentView === "superbills" && <SuperbillView patients={patients} />}
          {currentView === "risk-stratification" && <RiskStratificationView />}
          {currentView === "voice-notes" && (
            <VoiceNotesView
              patients={patients}
              appointmentId={activeEncounter?.appointmentId}
              appointmentPatient={activeEncounter?.patient.id ?? null}
              appointmentType={activeEncounter?.appointmentType ?? null}
              onReleaseEncounter={() => setActiveEncounter(null)}
              // Refreshed here as well as on back-from-chart: a visit that was
              // attached is not in the list until it is read again, and one
              // opened by id reads its own row if it has to.
              onAttached={() => { void fetchNotes(); }}
              onOpenNote={handleOpenNoteById}
              patientContext={activeEncounter ? {
                id: activeEncounter.patient.id,
                name: `${activeEncounter.patient.firstName} ${activeEncounter.patient.lastName}`,
                age: ageInYears(activeEncounter.patient.dateOfBirth),
                allergies: activeEncounter.patient.allergies,
                medications: activeEncounter.patient.currentMedications,
                problems: activeEncounter.patient.medicalHistory,
              } : undefined}
            />
          )}
          {currentView === "quality-measures" && <QualityMeasuresView />}
          {currentView === "patient-education" && <PatientEducationView />}
          {currentView === "prior-auth" && <PriorAuthView />}
          {currentView === "med-reconciliation" && <MedicationReconciliationView />}
          {currentView === "disease-registry" && <ChronicDiseaseRegistryView />}
          {currentView === "telehealth" && <TelehealthView />}
          {currentView === "notifications" && <NotificationCenter />}
          {currentView === "lab-orders" && <LabOrdersView />}
          {currentView === "reports" && <ReportsView />}
          {currentView === "claims" && <ClaimsTrackingView />}
          {currentView === "security-settings" && <SecuritySettingsView />}
          {currentView === "data-export" && <DataExportView />}
          {currentView === "provider-messages" && <ProviderMessaging />}
          {currentView === "patient-feedback" && <PatientFeedbackView />}
          {currentView === "consent-forms" && <ConsentFormView />}
          {currentView === "billing-dashboard" && <BillingDashboardView />}
          {currentView === "staff-schedule" && <StaffScheduleView />}
          {currentView === "compliance-tracker" && <ComplianceTrackerView />}
          {currentView === "reminder-settings" && <ReminderSettingsView />}
          {currentView === "payer-management" && <PayerManagementView />}
          {currentView === "fee-schedules" && <FeeScheduleView />}
          {currentView === "ohip-claims" && <OhipClaimsView />}
          {currentView === "claims-management" && <ClaimFormView patients={patients} />}
          {currentView === "payment-posting" && <PaymentPostingView />}
          {currentView === "eligibility-check" && <EligibilityCheckView patients={patients} />}
          {currentView === "denial-analytics" && <DenialAnalyticsView />}
          {currentView === "patient-statements" && <PatientStatementsView />}
          {currentView === "appointment-reminders" && <AppointmentRemindersView />}
          {currentView === "role-management" && <RoleManagementView />}
          {currentView === "growth-charts" && <PediatricGrowthChartsView />}
          {currentView === "check-in-kiosk" && <CheckInKioskView />}
          {currentView === "provider-productivity" && <ProviderProductivityView />}
          {currentView === "inventory" && <InventoryManagementView />}
          {currentView === "form-builder" && <FormBuilderView />}
          {currentView === "form-drafting" && <FormDraftingView />}
          {currentView === "clinical-decision-support" && <ClinicalDecisionSupportView />}
          {currentView === "order-sets" && <OrderSetsView />}
          {currentView === "fhir-export" && <FHIRExportView />}
          {currentView === "referral-tracking" && <ReferralTrackingView />}
          {currentView === "claim-scrubber" && <ClaimScrubberView />}
          {currentView === "denial-workqueue" && <DenialWorkqueueView />}
          {currentView === "care-plans" && <CarePlanBuilderView />}
          {currentView === "incident-reports" && <IncidentReportingView />}
          {currentView === "privacy-records" && <PrivacyRecordsView />}
          {currentView === "payment-plans" && <PaymentPlanView />}
          {currentView === "recall-management" && <RecallManagementView />}
          {currentView === "audit-analytics" && <AuditAnalyticsView />}
          {currentView === "compliance-review" && <ComplianceReviewQueueView />}
          {currentView === "medication-timeline" && <MedicationTimelineView />}
          {currentView === "disease-flowsheets" && <DiseaseFlowsheetsView />}
          {currentView === "auto-avs" && <AutoAVSView />}
          {currentView === "pdf-templates" && <PdfTemplateLibraryView />}
          {currentView === "population-health" && <PopulationHealthView />}
          {currentView === "demographics-analytics" && <DemographicsAnalyticsView />}
          {currentView === "credentialing" && <CredentialingTrackerView />}
          {currentView === "multi-location" && <MultiLocationView />}
          {currentView === "batch-print" && <BatchPrintView />}
          {currentView === "hl7-lab-interface" && <HL7LabInterfaceView />}
          {currentView === "fhir-subscriptions" && <FHIRSubscriptionsView />}
          {currentView === "ai-observability" && <AIObservabilityView />}
          {currentView === "client-observability" && <ClientObservabilityView />}
          {currentView === "letter-templates" && <LetterTemplatesView />}
          {currentView === "ocr-chart-import" && <OCRChartImportView />}
          {currentView === "video-visit-room" && <VideoVisitRoomView />}
          {currentView === "proms" && <PROMsView />}
          {currentView === "no-show-risk" && <NoShowRiskView />}
          {currentView === "clinical-trials" && <ClinicalTrialMatchView />}
          {currentView === "care-gap-outreach" && <CareGapOutreachView />}
          {currentView === "education-assignments" && <EducationAssignmentsView />}
          {currentView === "vaccine-lots" && <VaccineLotTrackerView />}
          {currentView === "direct-messaging" && <DirectMessagingInboxView onNavigate={setCurrentView} />}
          {currentView === "device-integrations" && <DeviceIntegrationsView />}
          {currentView === "pharmacogenomics" && <PharmacogenomicsView />}
          {currentView === "revenue-dashboard" && <RevenueDashboardView />}
          {currentView === "sdoh-screenings" && <SdohScreeningView />}
          {currentView === "sdoh-resources" && <CommunityResourcesView />}
          {currentView === "behavioral-health" && <BehavioralHealthView />}
          {currentView === "rpm-dashboard" && <RpmDashboardView />}
          {currentView === "bhm-caseload" && <BhmCaseloadView />}
          {currentView === "psych-consults" && <PsychConsultsView />}
          {currentView === "annual-exam" && <AnnualExamView />}
          {currentView === "econsults" && <EconsultsView />}
          {currentView === "group-visits" && <GroupVisitsView />}
          {currentView === "evidence" && (
            <EvidenceView
              initialPatientId={evidenceContext?.patientId ?? null}
              initialPatientLabel={evidenceContext?.patientLabel ?? null}
              initialQuestion={evidenceContext?.question ?? null}
              onClearInitial={() => setEvidenceContext(null)}
              onNavigate={(view) => setCurrentView(view)}
            />
          )}
          </>)}
        </Suspense>
        </div>
      </main></OpenChartNoteContext.Provider>
      <Suspense fallback={null}>
        <MobileClinicNav currentView={currentView} onViewChange={setCurrentView} />
      </Suspense>
      </div>
      <Suspense fallback={null}>
        <KeyboardShortcutsDialog open={showShortcutsDialog} onOpenChange={setShowShortcutsDialog} />
      </Suspense>
      <Suspense fallback={null}>
        <SessionTimeoutWarning
          open={showWarning}
          remainingSeconds={remainingSeconds}
          unsaved={showWarning && unsavedWork.wouldBeLost()}
          onExtend={extendSession}
          onLogout={logout}
        />
      </Suspense>
    </div>
    </>
  );
}
