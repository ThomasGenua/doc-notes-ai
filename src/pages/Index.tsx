import { viewAvailable } from "@/lib/jurisdiction";
import { useState, useCallback, useEffect, lazy, Suspense } from "react";
import { Helmet } from "react-helmet-async";
import { Link, Navigate } from "react-router-dom";
import type { Tables } from "@/lib/api/database.types";
import type { NewConsultationPatient } from "@/components/medical/NewConsultationDialog";
import { PatientNote, Patient, ViewType, Appointment, Task, Immunization, TranscriptTurn, Vitals } from "@/types/medical";
import { normalizeTurns } from "@/lib/scribe";
import { accountCapabilities, AccountRoleContext } from '@/lib/accountCapabilities';
import { isViewEnabled } from "@/lib/viewReadiness";
import { hasViewPermission, useRoleAccess } from "@/hooks/useRoleAccess";
import { ViewNotPermitted } from "@/components/medical/ViewNotPermitted";
import { PermissionsUnavailable } from "@/components/medical/PermissionsUnavailable";
import { ViewUnavailable } from "@/components/medical/ViewUnavailable";
import { toDbStatus, fromDbStatus } from "@/lib/noteStatus";
import { ageInYears } from "@/lib/appointmentStatus";
import { useAuth } from "@/hooks/useAuth";
import { useAuditLog } from "@/hooks/useAuditLog";
import { useMedicalChat } from "@/hooks/useMedicalChat";
import { useSessionTimeout } from "@/hooks/useSessionTimeout";
import { useSecurityPreferences } from "@/hooks/useSecurityPreferences";
import { useKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";
import { api, type OscarAppointmentSummary, type OscarPatientSummary } from "@/lib/api/client";
import { useToast } from "@/hooks/use-toast";
import { Loader2, AlertTriangle, LogIn } from "lucide-react";
import { Button } from "@/components/ui/button";
import { desktopSidebarWidth, readSidebarCollapsed } from "@/components/medical/sidebarLayout";

// Lazy-load layout components to break circular dependency chains
const Sidebar = lazy(() => import("@/components/medical/V1Sidebar").then(m => ({ default: m.V1Sidebar })));
const AppHeader = lazy(() => import("@/components/medical/AppHeader").then(m => ({ default: m.AppHeader })));
const MobileClinicNav = lazy(() => import("@/components/medical/MobileClinicNav").then(m => ({ default: m.MobileClinicNav })));
const GlobalSearch = lazy(() => import("@/components/medical/GlobalSearch").then(m => ({ default: m.GlobalSearch })));
const KeyboardShortcutsDialog = lazy(() => import("@/components/medical/KeyboardShortcutsDialog").then(m => ({ default: m.KeyboardShortcutsDialog })));
const SessionTimeoutWarning = lazy(() => import("@/components/medical/SessionTimeoutWarning").then(m => ({ default: m.SessionTimeoutWarning })));
const TwoFactorNudge = lazy(() => import("@/components/auth/TwoFactorNudge").then(m => ({ default: m.TwoFactorNudge })));

// Lazy-load all view components to avoid circular dependency issues
const DashboardView = lazy(() => import("@/components/medical/V1TodayView").then(m => ({ default: m.V1TodayView })));
const ChatView = lazy(() => import("@/components/medical/ChatView").then(m => ({ default: m.ChatView })));
const NotesListView = lazy(() => import("@/components/medical/NotesListView").then(m => ({ default: m.NotesListView })));
const DayCloseoutView = lazy(() => import("@/components/medical/DayCloseoutView").then(m => ({ default: m.DayCloseoutView })));
const NoteDetailView = lazy(() => import("@/components/medical/NoteDetailView").then(m => ({ default: m.NoteDetailView })));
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
const ProfileSettingsView = lazy(() => import("@/components/medical/ProfileSettingsView").then(m => ({ default: m.ProfileSettingsView })));
const TasksView = lazy(() => import("@/components/medical/TasksView").then(m => ({ default: m.TasksView })));
const TaskFormView = lazy(() => import("@/components/medical/TaskFormView").then(m => ({ default: m.TaskFormView })));
const DocumentsView = lazy(() => import("@/components/medical/DocumentsView").then(m => ({ default: m.DocumentsView })));
const ImmunizationsView = lazy(() => import("@/components/medical/ImmunizationsView").then(m => ({ default: m.ImmunizationsView })));
const ImmunizationFormView = lazy(() => import("@/components/medical/ImmunizationFormView").then(m => ({ default: m.ImmunizationFormView })));
const AnalyticsView = lazy(() => import("@/components/medical/AnalyticsView").then(m => ({ default: m.AnalyticsView })));
const AuditLogView = lazy(() => import("@/components/medical/AuditLogView").then(m => ({ default: m.AuditLogView })));
const BreakGlassAccessView = lazy(() => import("@/components/medical/BreakGlassAccessView").then(m => ({ default: m.BreakGlassAccessView })));
const DenialWorkqueueView = lazy(() => import("@/components/medical/DenialWorkqueueView").then(m => ({ default: m.DenialWorkqueueView })));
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
const VoiceNotesView = lazy(() => import("@/components/medical/V1ConsultationsView").then(m => ({ default: m.V1ConsultationsView })));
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
const SubscriptionView = lazy(() => import("@/components/medical/SubscriptionView").then(m => ({ default: m.SubscriptionView })));
const DataExportView = lazy(() => import("@/components/medical/DataExportView").then(m => ({ default: m.DataExportView })));
const WorkflowOnboarding = lazy(() => import("@/components/medical/WorkflowOnboarding").then(m => ({ default: m.WorkflowOnboarding })));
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
const ClaimFormView = lazy(() => import("@/components/medical/ClaimFormView").then(m => ({ default: m.ClaimFormView })));
const PaymentPostingView = lazy(() => import("@/components/medical/PaymentPostingView").then(m => ({ default: m.PaymentPostingView })));
const EligibilityCheckView = lazy(() => import("@/components/medical/EligibilityCheckView").then(m => ({ default: m.EligibilityCheckView })));
const EDIExportView = lazy(() => import("@/components/medical/EDIExportView").then(m => ({ default: m.EDIExportView })));
const BatchEligibilityView = lazy(() => import("@/components/medical/BatchEligibilityView").then(m => ({ default: m.BatchEligibilityView })));
const DenialAnalyticsView = lazy(() => import("@/components/medical/DenialAnalyticsView").then(m => ({ default: m.DenialAnalyticsView })));
const PatientStatementsView = lazy(() => import("@/components/medical/PatientStatementsView").then(m => ({ default: m.PatientStatementsView })));
const ARAgingReportView = lazy(() => import("@/components/medical/ARAgingReportView").then(m => ({ default: m.ARAgingReportView })));
const ERAImportView = lazy(() => import("@/components/medical/ERAImportView").then(m => ({ default: m.ERAImportView })));
const AppointmentRemindersView = lazy(() => import("@/components/medical/AppointmentRemindersView").then(m => ({ default: m.AppointmentRemindersView })));
const RoleManagementView = lazy(() => import("@/components/medical/RoleManagementView").then(m => ({ default: m.RoleManagementView })));
const PediatricGrowthChartsView = lazy(() => import("@/components/medical/PediatricGrowthChartsView").then(m => ({ default: m.PediatricGrowthChartsView })));
const CheckInKioskView = lazy(() => import("@/components/medical/CheckInKioskView").then(m => ({ default: m.CheckInKioskView })));
const ProviderProductivityView = lazy(() => import("@/components/medical/ProviderProductivityView").then(m => ({ default: m.ProviderProductivityView })));
const InventoryManagementView = lazy(() => import("@/components/medical/InventoryManagementView").then(m => ({ default: m.InventoryManagementView })));
const FormBuilderView = lazy(() => import("@/components/medical/FormBuilderView").then(m => ({ default: m.FormBuilderView })));
const ClinicalDecisionSupportView = lazy(() => import("@/components/medical/ClinicalDecisionSupportView").then(m => ({ default: m.ClinicalDecisionSupportView })));
const OrderSetsView = lazy(() => import("@/components/medical/OrderSetsView").then(m => ({ default: m.OrderSetsView })));
const FHIRExportView = lazy(() => import("@/components/medical/FHIRExportView").then(m => ({ default: m.FHIRExportView })));
const ReferralTrackingView = lazy(() => import("@/components/medical/ReferralTrackingView").then(m => ({ default: m.ReferralTrackingView })));
const ClaimScrubberView = lazy(() => import("@/components/medical/ClaimScrubberView").then(m => ({ default: m.ClaimScrubberView })));
const CarePlanBuilderView = lazy(() => import("@/components/medical/CarePlanBuilderView").then(m => ({ default: m.CarePlanBuilderView })));
const MIPSDashboardView = lazy(() => import("@/components/medical/MIPSDashboardView").then(m => ({ default: m.MIPSDashboardView })));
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
const CCDAImportView = lazy(() => import("@/components/medical/CCDAImportView").then(m => ({ default: m.CCDAImportView })));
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
const PatientKioskView = lazy(() => import("@/components/medical/PatientKioskView").then(m => ({ default: m.PatientKioskView })));
const SdohScreeningView = lazy(() => import("@/components/medical/SdohScreeningView").then(m => ({ default: m.SdohScreeningView })));
const CommunityResourcesView = lazy(() => import("@/components/medical/CommunityResourcesView").then(m => ({ default: m.CommunityResourcesView })));
const BehavioralHealthView = lazy(() => import("@/components/medical/BehavioralHealthView").then(m => ({ default: m.BehavioralHealthView })));
const RpmDashboardView = lazy(() => import("@/components/medical/RpmDashboardView").then(m => ({ default: m.RpmDashboardView })));
const BhmCaseloadView = lazy(() => import("@/components/medical/BhmCaseloadView").then(m => ({ default: m.BhmCaseloadView })));
const PsychConsultsView = lazy(() => import("@/components/medical/PsychConsultsView").then(m => ({ default: m.PsychConsultsView })));
const EvidenceView = lazy(() => import("@/components/medical/EvidenceView").then(m => ({ default: m.EvidenceView })));

function SidebarPlaceholder() {
  return <div aria-hidden="true" className={`hidden shrink-0 border-r border-sidebar-border bg-sidebar md:block ${desktopSidebarWidth(readSidebarCollapsed())}`} />;
}

function ViewLoader() {
  return (
    <div className="flex-1 flex items-center justify-center">
      <span className="icon-chip tone-mint" role="status" aria-label="Loading"><Loader2 className="size-6 animate-spin" aria-hidden="true" /></span>
    </div>
  );
}

function turnsOrUndefined(raw: unknown): TranscriptTurn[] | undefined {
  const parsed = normalizeTurns(raw);
  return parsed.length ? parsed : undefined;
}

function mapPatientNote(n: Tables<"patient_notes">): PatientNote {
  return {
    id: n.id,
    patientId: n.patient_id || undefined,
    appointmentId: n.appointment_id || undefined,
    patientName: n.patient_name,
    chiefComplaint: n.chief_complaint || '',
    notes: n.notes || '',
    diagnosis: n.diagnosis || undefined,
    treatmentPlan: n.treatment_plan || undefined,
    followUpDate: n.follow_up_date ? new Date(n.follow_up_date) : undefined,
    createdAt: new Date(n.created_at),
    updatedAt: new Date(n.updated_at),
    // These were read through `as any` because the generated types
    // predated the transcript/approval migration. They are declared now,
    // so the casts are gone and a column rename would fail the build
    // instead of silently reading undefined.
    status: fromDbStatus(n.status),
    transcript: n.transcript || undefined,
    transcriptTurns: turnsOrUndefined(n.transcript_turns),
    audioPath: n.audio_path || undefined,
    audioDurationSeconds: n.audio_duration_seconds ?? undefined,
    rejectionReason: n.rejection_reason || undefined,
    regeneratedAt: n.regenerated_at ? new Date(n.regenerated_at) : undefined,
    noteSource: n.note_source === 'image/upload' ? n.note_source : undefined,
    aiConsent: n.ai_consent_confirmed_at && n.ai_consent_notice_version
      ? { confirmedAt: n.ai_consent_confirmed_at, noticeVersion: n.ai_consent_notice_version } : undefined,
    aiDraft: n.ai_draft || undefined,
    signedAt: n.signed_at ? new Date(n.signed_at) : undefined,
    signedBy: n.signed_by || undefined,
    contentHash: n.content_hash || undefined,
    version: n.version ?? undefined,
  };
}

export default function Index() {
  const { user, loading: authLoading } = useAuth();
  const {
    permissions,
    jurisdictionCode,
    platformRole,
    verificationStatus,
    verificationDeadline,
    hasActiveSubscription,
    loading: rolesLoading,
    error: rolesError,
    retry: retryRoles,
  } = useRoleAccess();
  const resolvedRole = rolesLoading || rolesError ? null : platformRole;
  const capabilities = accountCapabilities(resolvedRole);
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
  const [currentView, setCurrentViewState] = useState<ViewType>(() => {
    const requested = new URLSearchParams(window.location.search).get("view");
    return requested ? requested as ViewType : "dashboard";
  });

  const [notesPatientId, setNotesPatientId] = useState<string | null>(null);
  const setCurrentView = useCallback((view: ViewType) => {
    setNotesPatientId(null);
    setCurrentViewState((current) => {
      if (current === view) return current;
      const url = new URL(window.location.href);
      url.searchParams.set("view", view);
      window.history.pushState({ ...window.history.state, gptdocView: view }, "", url);
      return view;
    });
  }, []);

  useEffect(() => {
    const syncViewFromHistory = () => {
      const requested = new URLSearchParams(window.location.search).get("view");
      setCurrentViewState(requested ? requested as ViewType : "dashboard");
    };
    window.addEventListener("popstate", syncViewFromHistory);
    return () => window.removeEventListener("popstate", syncViewFromHistory);
  }, []);
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileNavigationOpen, setMobileNavigationOpen] = useState(false);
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
  const [evidenceContext, setEvidenceContext] = useState<{
    patientId: string | null;
    patientLabel: string | null;
    question: string | null;
  } | null>(null);
  const [activeEncounter, setActiveEncounter] = useState<{
    encounterId: string;
    appointmentId?: string;
    oscarConsultationId?: string;
    patient: Patient;
  } | null>(null);
  const [consultationWorkspace, setConsultationWorkspace] = useState<{
    transcript: string;
    clinicalNote: string;
    patientId: string | null;
    patientName: string | null;
  } | null>(null);
  const [correctingVital, setCorrectingVital] = useState<Vitals | null>(null);

  // Superadmins use /admin only � never the doctor onboarding/registration flow.
  useEffect(() => {
    if (!rolesLoading && platformRole === 'superadmin') {
      window.location.replace('/admin');
    }
  }, [rolesLoading, platformRole]);

  // First-login GPTDoc workflow tour (once per doctor account).
  useEffect(() => {
    if (!user || !capabilities.scribe || platformRole === 'superadmin') return;
    const tourKey = `gptdoc_workflow_tour_v1_${user.id}`;
    if (!localStorage.getItem(tourKey)) {
      setShowOnboarding(true);
    }
  }, [user, platformRole, capabilities.scribe]);

  // Active and trialing accounts can open their workspace. Other accounts can manage billing and settings.
  // Server APIs independently enforce the same rule (subscription_required).
  useEffect(() => {
    if (!resolvedRole || resolvedRole === 'superadmin') return;
    if (hasActiveSubscription) return;
    const allowed = new Set(['subscription', 'settings', 'security-settings']);
    if (!allowed.has(currentView)) {
      setCurrentView('subscription');
    }
  }, [resolvedRole, hasActiveSubscription, currentView, setCurrentView]);

  useEffect(() => {
    // A reload of an editor URL without a selected note returns to the saved list.
    if (currentView === 'note-detail' && !isNewNote && !selectedNote) setCurrentView('notes');
  }, [currentView, isNewNote, selectedNote, setCurrentView]);

  useEffect(() => {
    // patients / patient-detail removed from V1 product surface
    if (currentView === 'patients' || currentView === 'patient-detail') {
      setCurrentView('dashboard');
    }
  }, [currentView]);

  useEffect(() => {
    if (user && hasActiveSubscription) {
      fetchNotes();
      fetchPatients();
    }
  }, [user?.id, hasActiveSubscription]);

  const fetchNotes = async (): Promise<PatientNote[]> => {
    if (!user) return [];
    const { data, error } = await api
      .from('patient_notes')
      .select('*')
      .eq('physician_id', user.id)
      .order('updated_at', { ascending: false });

    if (error || !data) {
      toast({ title: 'Could not load notes', description: 'Reload to try again.', variant: 'destructive' });
      return [];
    }
    const mapped = data.map(mapPatientNote);
    setNotes(mapped);
    return mapped;
  };

  const fetchPatients = async () => {
    if (!user) return;
    const { data, error } = await api
      .from('patients')
      .select('*')
      .eq('physician_id', user.id)
      .is('archived_at', null)
      .order('last_name');
    
    if (error) {
      toast({ title: 'Could not load patient references', description: 'Reload to try again.', variant: 'destructive' });
      return;
    }
    if (data) {
      setPatients(data.map(p => ({
        id: p.id,
        firstName: p.first_name,
        lastName: p.last_name,
        externalReference: p.external_reference || undefined,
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
        archivedAt: p.archived_at ? new Date(p.archived_at) : undefined,
        archiveReason: p.archive_reason || undefined,
        legalHold: Boolean(p.legal_hold),
        retentionUntil: p.retention_until ? new Date(p.retention_until) : undefined,
      })));
    }
  };

  const handleNewChat = useCallback(() => {
    clearMessages();
    setCurrentView("chat");
  }, [clearMessages]);

  const handleNewConsultation = useCallback(() => {
    setActiveEncounter(null);
    setCurrentView("voice-notes");
  }, []);

  const rememberPatient = useCallback((created: NewConsultationPatient): Patient => {
    const existing = patients.find(patient => patient.id === created.id);
    if (existing) return existing;
    const patient: Patient = {
      ...created,
      allergies: [], medicalHistory: [], currentMedications: [],
      createdAt: new Date(), updatedAt: new Date(),
    };
    setPatients(current => current.some(item => item.id === patient.id) ? current : [...current, patient]);
    return patient;
  }, [patients]);

  const handleStartLightweightConsultation = useCallback((created: NewConsultationPatient) => {
    const patient = rememberPatient(created);
    setActiveEncounter({ encounterId: crypto.randomUUID(), patient });
    setCurrentView("voice-notes");
  }, [rememberPatient]);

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

  const handleSaveNote = useCallback(async (note: PatientNote): Promise<boolean> => {
    if (!user) return false;
    const noteData = {
      physician_id: user.id,
      patient_id: note.patientId || null,
      appointment_id: note.appointmentId || null,
      patient_name: note.patientName,
      chief_complaint: note.chiefComplaint,
      notes: note.notes,
      diagnosis: note.diagnosis || null,
      treatment_plan: note.treatmentPlan || null,
      status: toDbStatus(note.status),
      ...(capabilities.scribe && {
        transcript: note.transcript || null,
        transcript_turns: note.transcriptTurns?.length ? note.transcriptTurns : null,
        audio_path: note.audioPath || null,
        audio_duration_seconds: note.audioDurationSeconds ?? null,
      }),
      rejection_reason: note.rejectionReason || null,
      regenerated_at: note.regeneratedAt ? note.regeneratedAt.toISOString() : null,
      ...(note.noteSource && { note_source: note.noteSource }),
    };

    let persisted: PatientNote;
    if (isNewNote) {
      const { data, error } = await api.from('patient_notes').insert({
        ...noteData,
        ...(note.aiConsent && {
          ai_consent_confirmed_at: note.aiConsent.confirmedAt,
          ai_consent_notice_version: note.aiConsent.noticeVersion,
        }),
      }).select('*');
      if (error || !data?.[0]) {
        toast({ title: 'Could not save note', description: error?.message ?? 'No saved note was returned.', variant: 'destructive' });
        return false;
      }
      persisted = mapPatientNote(data[0]);
      await logAction({
        action: 'create',
        tableName: 'patient_notes',
        recordId: persisted.id,
        patientId: note.patientId,
      });
    } else {
      let q = api.from('patient_notes').update(noteData).eq('id', note.id);
      if (note.version != null) q = q.eq('version', note.version);
      const { data, error } = await q.select('*');
      if (error) {
        toast({ title: 'Could not save note', description: error.message, variant: 'destructive' });
        return false;
      }
      if (!data?.[0]) {
        toast({
          title: 'This note was changed by someone else',
          description: 'Reload the note and try again.',
          variant: 'destructive',
        });
        return false;
      }
      persisted = mapPatientNote(data[0]);
      await logAction({
        action: 'update',
        tableName: 'patient_notes',
        recordId: note.id,
        patientId: note.patientId,
      });
    }
    if (toDbStatus(note.status) === 'approved') setConsultationWorkspace(null);
    if (note.appointmentId && toDbStatus(note.status) === 'approved') {
      const { error: apptError } = await api
        .from('appointments')
        .update({
          status: 'completed',
          last_event_reason: 'Note approved',
        })
        .eq('id', note.appointmentId);
      if (apptError) {
        toast({
          title: 'Note saved, but the visit could not be marked complete',
          description: apptError.message,
          variant: 'destructive',
        });
      } else {
        setActiveEncounter(null);
      }
    }
    // Use the committed row, including the signature, version and purged transcript.
    setNotes(current => [persisted, ...current.filter(row => row.id !== persisted.id)]);
    if (persisted.status === 'approved') {
      setSelectedNote(persisted);
      setIsNewNote(false);
    } else {
      setCurrentView("notes");
    }
    return true;
  }, [user, isNewNote, logAction, toast, capabilities.scribe, setCurrentView]);

  const handleDeleteNote = useCallback(async (noteId: string): Promise<boolean> => {
    const note = notes.find(n => n.id === noteId);
    if (note?.signedAt || note?.status === 'approved') {
      toast({
        title: 'Signed notes cannot be deleted',
        description: 'Add an addendum if the record needs a correction.',
        variant: 'destructive',
      });
      return false;
    }
    const { error } = await api.from('patient_notes').delete().eq('id', noteId);
    if (error) {
      toast({ title: 'Could not delete note', description: error.message, variant: 'destructive' });
      return false;
    }

    // The recording has no row of its own, so deleting the note is the only
    // thing that can clean it up. A failure here is logged rather than
    // surfaced: the clinical record is already gone and there is nothing the
    // clinician can do about an orphaned object.
    if (note?.audioPath) {
      const { error: audioError } = await api.storage.from('patient-documents').remove([note.audioPath]);
      if (audioError) toast({ title: 'Note deleted, but recording removal failed', variant: 'destructive' });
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
  }, [notes, logAction, toast]);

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
    setCurrentView("dashboard");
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
    setCurrentView("appointment-calendar");
  }, []);

  const handleNewLab = useCallback(() => {
    setCurrentView("lab-form");
  }, []);

  const handleBackFromLab = useCallback(() => {
    setCurrentView("labs");
  }, []);

  const handleNewVitals = useCallback(() => {
    setCorrectingVital(null);
    setCurrentView("vitals-form");
  }, []);

  const handleCorrectVitals = useCallback((vital: Vitals) => {
    setCorrectingVital(vital);
    setCurrentView("vitals-form");
  }, []);

  const handleBackFromVitals = useCallback(() => {
    setCorrectingVital(null);
    setCurrentView("vitals");
  }, []);

  const handleStartEncounter = useCallback((appointment: Appointment, linked?: NewConsultationPatient) => {
    const patient = linked ? rememberPatient(linked) : patients.find((p) => p.id === appointment.patientId);
    if (!patient) {
      toast({ title: 'The patient reference for this appointment is unavailable', variant: 'destructive' });
      return;
    }
    setActiveEncounter({ encounterId: crypto.randomUUID(), appointmentId: appointment.id, patient });
    setCurrentView("voice-notes");
  }, [patients, rememberPatient, toast]);

  const handleStartPatientConsultation = useCallback((patient: Patient) => {
    setActiveEncounter({ encounterId: crypto.randomUUID(), patient });
    setCurrentView("voice-notes");
  }, []);

  const handleStartOscarEncounter = useCallback(async (integrationId: string, appointment: OscarAppointmentSummary) => {
    if (!appointment.selectionToken) {
      toast({ title: 'Appointment unavailable', description: 'OSCAR did not provide enough information to start this consultation safely.', variant: 'destructive' });
      return;
    }
    const { data, error: linkError } = await api.oscar.createConsultation(integrationId, {
      appointmentSelectionToken: appointment.selectionToken,
    });
    if (linkError || !data?.consultation || !data?.localPatient) {
      toast({ title: 'Could not start OSCAR consultation', description: linkError?.message ?? 'The consultation association was not created.', variant: 'destructive' });
      return;
    }
    const now = new Date();
    const patient: Patient = {
      id: data.localPatient.id,
      firstName: data.localPatient.firstName,
      lastName: data.localPatient.lastName,
      allergies: [], medicalHistory: [], currentMedications: [], createdAt: now, updatedAt: now,
    };
    setPatients((current) => current.some((item) => item.id === patient.id) ? current : [...current, patient]);
    setActiveEncounter({ encounterId: crypto.randomUUID(), oscarConsultationId: data.consultation.id, patient });
    setCurrentView('voice-notes');
  }, [toast]);

  const handleStartOscarPatient = useCallback(async (integrationId: string, oscarPatient: OscarPatientSummary) => {
    const { data, error: linkError } = await api.oscar.createConsultation(integrationId, {
      demographicReference: oscarPatient.demographicReference,
      patientLabel: oscarPatient.displayName,
    });
    if (linkError || !data?.consultation || !data?.localPatient) {
      toast({ title: 'Could not start OSCAR consultation', description: linkError?.message ?? 'The patient association was not created.', variant: 'destructive' });
      return;
    }
    const now = new Date();
    const patient: Patient = {
      id: data.localPatient.id,
      firstName: data.localPatient.firstName,
      lastName: data.localPatient.lastName,
      allergies: [], medicalHistory: [], currentMedications: [], createdAt: now, updatedAt: now,
    };
    setPatients((current) => current.some((item) => item.id === patient.id) ? current : [...current, patient]);
    setActiveEncounter({ encounterId: crypto.randomUUID(), oscarConsultationId: data.consultation.id, patient });
    setCurrentView('voice-notes');
  }, [toast]);

  /**
   * Starting an encounter from the end-of-day queue, which knows the
   * appointment and patient by id rather than holding the loaded objects.
   *
   * A patient that is not in the loaded list has been archived since the
   * appointment was booked. The queue cannot open a scribe session for them,
   * so it hands the clinician the schedule, where the appointment is, instead
   * of doing nothing.
   */
  const handleStartEncounterById = useCallback((appointmentId: string, patientId: string | null) => {
    const patient = patientId ? patients.find((p) => p.id === patientId) : undefined;
    if (!patient) {
      setCurrentView("daily-schedule");
      return;
    }
    setActiveEncounter({ encounterId: crypto.randomUUID(), appointmentId, patient });
    setCurrentView("voice-notes");
  }, [patients]);

  const handleOpenNoteById = useCallback((noteId: string) => {
    const note = notes.find((n) => n.id === noteId);
    if (note) handleSelectNote(note);
    else toast({ title: 'This note is unavailable. Reload and try again.', variant: 'destructive' });
  }, [notes, handleSelectNote, toast]);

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
      if (view === 'notes') {
        setCurrentView('notes');
        setNotesPatientId(id);
      } else if (view === 'note-detail') {
        handleOpenNoteById(id);
      } else {
        setCurrentView(view);
      }
    } else {
      setCurrentView(view);
    }
  }, [handleOpenNoteById, setCurrentView]);

  // Require a valid server session at the application route.
  if (authLoading) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-background">
        <span className="icon-chip tone-mint" role="status" aria-label="Loading"><Loader2 className="size-6 animate-spin" aria-hidden="true" /></span>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/auth" replace />;
  }

  const viewPermitted = viewAvailable(jurisdictionCode, currentView) && capabilities.canOpenView(currentView) && hasViewPermission(currentView, permissions);
  return (
    <AccountRoleContext.Provider value={resolvedRole}>
      <Helmet>
        <title>Today — GPTDoc</title>
        <meta name="description" content="Your GPTDoc dashboard: consultations, notes, schedule, and clinical tools." />
        <meta name="robots" content="noindex, nofollow" />
      </Helmet>
      <div className="clinic-shell workspace-canvas flex flex-col">
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      <Suspense fallback={null}>
        <GlobalSearch onNavigate={handleGlobalSearch} open={searchOpen} onOpenChange={setSearchOpen} />
      </Suspense>
      <Suspense fallback={<SidebarPlaceholder />}>
        <Sidebar
          currentView={currentView}
          onViewChange={setCurrentView}
          mobileOpen={mobileNavigationOpen}
          onMobileOpenChange={setMobileNavigationOpen}
          permissions={permissions}
          permissionsLoading={rolesLoading}
          jurisdictionCode={jurisdictionCode}
        />
      </Suspense>
      <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-hidden">
        <Suspense fallback={<div className="h-[68px] shrink-0 border-b border-border bg-card" />}>
          <AppHeader
            onOpenNavigation={() => setMobileNavigationOpen(true)}
            onNewConsultation={handleNewConsultation}
            onNewNote={handleNewNote}
            onOpenSearch={() => setSearchOpen(true)}
            onNavigate={setCurrentView}
          />
        </Suspense>
        <Suspense fallback={null}>
          <TwoFactorNudge currentView={currentView} onNavigate={setCurrentView} />
        </Suspense>
        {!rolesLoading && !rolesError && platformRole === 'doctor' && (verificationStatus === 'pending' || verificationStatus === 'needs_more_information') && (
          <div className="border-b border-sun-ink/20 bg-sun-wash px-4 py-2 text-sm text-sun-ink md:px-6">
            <span className="font-medium">{verificationStatus === 'needs_more_information' ? 'More information needed for verification.' : 'Profile verification pending.'}</span>{' '}
            {verificationStatus === 'needs_more_information'
              ? 'Please provide the additional professional information requested. You can continue using GPTDoc while verification is in progress.'
              : 'Your professional credentials are currently being reviewed. You can continue using GPTDoc while verification is pending. We\'ll notify you when your verification is complete.'}
          </div>
        )}
        <Suspense fallback={<ViewLoader />}>
          {/* Gated where views are dispatched, not only where they are listed.
              The sidebar filters its own links, which hides a route without
              refusing it — a dashboard widget, the global search or any in-app
              button sets currentView directly. */}
          {!isViewEnabled(currentView) && <ViewUnavailable viewKey={currentView} />}
          {/* Permissions are decided here as well as in the sidebar, because
              only this refuses to render. Held until the role has loaded:
              permissions start empty, so deciding early would flash "not
              permitted" at everyone on every boot. */}
          {/* A failed load is not a refusal, and must not be reported as one:
              the permission set is empty in both cases, so only rolesError
              separates them. */}
          {isViewEnabled(currentView) && !rolesLoading && rolesError && (
            <PermissionsUnavailable error={rolesError} onRetry={retryRoles} />
          )}
          {isViewEnabled(currentView) && !rolesLoading && !rolesError && !viewPermitted && (
            <ViewNotPermitted />
          )}
          {isViewEnabled(currentView) && !rolesLoading && !rolesError && viewPermitted && (<>
          {currentView === "dashboard" && (
            <DashboardView
              onNavigate={setCurrentView}
              onStartNewConsultation={handleStartLightweightConsultation}
              onOpenNote={handleOpenNoteById}
              onOpenAssistant={handleNewChat}
              onNewNote={handleNewNote}
            />
          )}
          {currentView === "chat" && (
            <ChatView
              messages={messages}
              onSendMessage={sendMessage}
              isLoading={isLoading}
              error={error}
              patients={patients}
              notes={notes}
              consultationContext={activeEncounter || consultationWorkspace ? {
                patientId: consultationWorkspace?.patientId || activeEncounter?.patient.id,
                patientName: consultationWorkspace ? consultationWorkspace.patientName ?? undefined : (activeEncounter ? `${activeEncounter.patient.firstName} ${activeEncounter.patient.lastName}`.trim() : undefined),
                patientReference: activeEncounter?.patient.id === consultationWorkspace?.patientId ? activeEncounter?.patient.externalReference : undefined,
                transcript: consultationWorkspace?.transcript,
                clinicalNote: consultationWorkspace?.clinicalNote,
              } : null}
            />
          )}
          {currentView === "appointments" && (
            <AppointmentsListView onNewAppointment={handleNewAppointment} onSelectAppointment={handleSelectAppointment} />
          )}
          {currentView === "appointment-form" && (
            <AppointmentFormView appointment={selectedAppointment} patients={patients} onBack={handleBackFromAppointment} isNew={isNewAppointment} />
          )}
          {currentView === "notes" && (
            <NotesListView
              notes={notes}
              onSelectNote={handleSelectNote}
              patientFilter={notesPatientId}
              onClearFilter={() => setNotesPatientId(null)}
              patientRefs={Object.fromEntries(
                patients
                  .filter((p) => p.externalReference)
                  .map((p) => [p.id, p.externalReference]),
              )}
            />
          )}
          {currentView === "day-closeout" && (
            <DayCloseoutView onOpenNote={handleOpenNoteById} onStartEncounter={handleStartEncounterById} />
          )}
          {currentView === "note-detail" && (
            <NoteDetailView
              showOhipCoding={jurisdictionCode === "CA"}
              key={selectedNote?.id ?? "new"}
              onPatientLinked={rememberPatient}
              note={selectedNote}
              onBack={handleBackFromNote}
              onSave={handleSaveNote}
              onDelete={handleDeleteNote}
              isNew={isNewNote}
              onNavigate={setCurrentView}
              patients={patients}
              onAskAi={(ctx) => {
                setConsultationWorkspace({
                  transcript: ctx.transcript || "",
                  clinicalNote: ctx.clinicalNote || "",
                  patientId: ctx.patientId ?? null,
                  patientName: ctx.patientName ?? null,
                });
                handleNewChat();
              }}
            />
          )}
          {/* Patients list/detail removed from V1 product surface — product does not save patient charts. */}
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
          {currentView === "referral-letter" && <ReferralLetterView />}
          {currentView === "settings" && <ProfileSettingsView onNavigate={setCurrentView} />}
          {currentView === "subscription" && <SubscriptionView hasAccess={hasActiveSubscription} refreshAccess={retryRoles} />}
          {currentView === "tasks" && <TasksView onNewTask={handleNewTask} onSelectTask={handleSelectTask} />}
          {currentView === "task-form" && <TaskFormView task={selectedTask} patients={patients} onBack={handleBackFromTask} isNew={isNewTask} />}
          {currentView === "documents" && <DocumentsView patients={patients} />}
          {currentView === "immunizations" && <ImmunizationsView onNewImmunization={handleNewImmunization} onSelectImmunization={handleSelectImmunization} />}
          {currentView === "immunization-form" && <ImmunizationFormView immunization={selectedImmunization} patients={patients} onBack={handleBackFromImmunization} isNew={isNewImmunization} />}
          {currentView === "analytics" && <AnalyticsView />}
          {currentView === "audit-log" && <AuditLogView />}
          {currentView === "break-glass" && <BreakGlassAccessView />}
          {currentView === "waitlist" && <WaitlistView patients={patients} onScheduleFromWaitlist={handleScheduleFromWaitlist} />}
          {currentView === "portal-messages" && <PortalMessagesView />}
          {currentView === "practice" && <PracticeManagementView />}
          {currentView === "appointment-calendar" && <AppointmentCalendarView onOpenQueue={() => setCurrentView("daily-schedule")} />}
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
            <DailyScheduleView patients={patients} onStartEncounter={capabilities.scribe ? handleStartEncounter : undefined} />
          )}
          {currentView === "message-templates" && <MessageTemplatesView />}
          {currentView === "superbills" && <SuperbillView patients={patients} />}
          {currentView === "risk-stratification" && <RiskStratificationView />}
          {currentView === "voice-notes" && (
            <VoiceNotesView
              onOpenAssistant={handleNewChat}
              onStartNewConsultation={handleStartLightweightConsultation}
              onWorkspaceContext={setConsultationWorkspace}
              patients={patients}
              notes={notes}
              appointmentId={activeEncounter?.appointmentId}
              encounterId={activeEncounter?.encounterId}
              onReleaseEncounter={() => setActiveEncounter(null)}
              onOpenNote={handleSelectNote}
              onHistoryChanged={async (noteId) => {
                let linked = true;
                if (activeEncounter?.oscarConsultationId) {
                  const { error: attachError } = await api.oscar.attachNote(activeEncounter.oscarConsultationId, noteId);
                  if (attachError) {
                    linked = false;
                    toast({ title: 'Note saved, OSCAR link failed', description: attachError.message, variant: 'destructive' });
                  }
                }
                await fetchNotes();
                return linked;
              }}
              patientContext={activeEncounter ? {
                id: activeEncounter.patient.id,
                name: `${activeEncounter.patient.firstName} ${activeEncounter.patient.lastName}`,
                age: ageInYears(activeEncounter.patient.dateOfBirth),
                allergies: activeEncounter.patient.allergies,
                medications: activeEncounter.patient.currentMedications,
                problems: activeEncounter.patient.medicalHistory,
              externalReference: activeEncounter.patient.externalReference,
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
          {currentView === "security-settings" && <SecuritySettingsView onNavigate={setCurrentView} />}
          {currentView === "data-export" && <DataExportView />}
          {currentView === "provider-messages" && <ProviderMessaging />}
          {currentView === "patient-feedback" && <PatientFeedbackView />}
          {currentView === "consent-forms" && <ConsentFormView />}
          {currentView === "billing-dashboard" && <BillingDashboardView />}
          {currentView === "staff-schedule" && <StaffScheduleView />}
          {currentView === "compliance-tracker" && <ComplianceTrackerView />}
          {currentView === "reminder-settings" && <ReminderSettingsView />}
          {currentView === "payer-management" && <PayerManagementView />}
          {currentView === "fee-schedules" && <FeeScheduleView jurisdiction={jurisdictionCode} />}
          {currentView === "claims-management" && <ClaimFormView patients={patients} />}
          {currentView === "payment-posting" && <PaymentPostingView />}
          {currentView === "eligibility-check" && <EligibilityCheckView patients={patients} />}
          {currentView === "edi-export" && <EDIExportView patients={patients} />}
          {currentView === "batch-eligibility" && <BatchEligibilityView />}
          {currentView === "denial-analytics" && <DenialAnalyticsView />}
          {currentView === "patient-statements" && <PatientStatementsView />}
          {currentView === "ar-aging" && <ARAgingReportView />}
          {currentView === "era-import" && <ERAImportView />}
          {currentView === "appointment-reminders" && <AppointmentRemindersView />}
          {currentView === "role-management" && <RoleManagementView />}
          {currentView === "growth-charts" && <PediatricGrowthChartsView />}
          {currentView === "check-in-kiosk" && <CheckInKioskView />}
          {currentView === "provider-productivity" && <ProviderProductivityView />}
          {currentView === "inventory" && <InventoryManagementView />}
          {currentView === "form-builder" && <FormBuilderView />}
          {currentView === "clinical-decision-support" && <ClinicalDecisionSupportView />}
          {currentView === "order-sets" && <OrderSetsView />}
          {currentView === "fhir-export" && <FHIRExportView />}
          {currentView === "referral-tracking" && <ReferralTrackingView />}
          {currentView === "claim-scrubber" && <ClaimScrubberView />}
          {currentView === "denial-workqueue" && <DenialWorkqueueView />}
          {currentView === "care-plans" && <CarePlanBuilderView />}
          {currentView === "mips-dashboard" && <MIPSDashboardView />}
          {currentView === "incident-reports" && <IncidentReportingView />}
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
          {currentView === "ccda-import" && <CCDAImportView />}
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
          {currentView === "patient-kiosk" && <PatientKioskView />}
          {currentView === "sdoh-screenings" && <SdohScreeningView />}
          {currentView === "sdoh-resources" && <CommunityResourcesView />}
          {currentView === "behavioral-health" && <BehavioralHealthView />}
          {currentView === "rpm-dashboard" && <RpmDashboardView />}
          {currentView === "bhm-caseload" && <BhmCaseloadView />}
          {currentView === "psych-consults" && <PsychConsultsView />}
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
      </main>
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
          onExtend={extendSession}
          onLogout={logout}
        />
      </Suspense>
      {capabilities.scribe && showOnboarding && user && (
        <Suspense fallback={null}>
          <WorkflowOnboarding
            open={showOnboarding}
            onComplete={() => {
              localStorage.setItem(`gptdoc_workflow_tour_v1_${user.id}`, 'true');
              localStorage.setItem(`onboarding_complete_${user.id}`, 'true');
              setShowOnboarding(false);
            }}
          />
        </Suspense>
      )}
    </div>
    </AccountRoleContext.Provider>
  );
}
