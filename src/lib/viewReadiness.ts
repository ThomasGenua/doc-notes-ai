/**
 * What each screen in this application actually does.
 *
 * The premise is that 125 dispatched views is not a product — it is 125
 * claims, and until now nothing recorded which of them are true. A screen that
 * queries no table looks identical, from the sidebar, to one that works. Three
 * of them collected clinical or administrative data, told the user it was
 * saved, and stored it nowhere.
 *
 * So this file is the inventory, and `isViewEnabled` is the consequence: the
 * pilot ships the scribe workflow and nothing else, because that is the part
 * that has been carried end to end.
 *
 * THE STATUSES, AND WHAT EVIDENCE EACH ONE REQUIRED
 *
 *   pilot       In the workflow the pilot sells — record, draft, edit,
 *               approve, export — and exercised by the end-to-end specs.
 *   ready       Verified to do what it says. The three here read no table
 *               because they correctly have none to read: two render their
 *               own static content, one renders the in-browser error tracker.
 *   partial     Queries real tables and works, but carries a known defect —
 *               almost always a write that reports success without checking
 *               whether it succeeded (the KNOWN_UNCHECKED inventory), which is
 *               how a clinician comes to believe something was saved.
 *   demo        Reports success and persists nothing, or has no data source at
 *               all. These are the ones that must not be in front of a
 *               clinician.
 *   disabled    Deliberately turned off, with an explanation on the screen
 *               itself rather than a blank panel.
 *   unreviewed  Queries real tables, has no known unchecked write, and nothing
 *               verifies it end to end. This is 89 of the 125.
 *
 * `unreviewed` is the honest majority and it is deliberately not called
 * "ready". Marking a screen ready because it compiles and issues a query is
 * the exact move that produced four screens filtering on `practices.owner_id`,
 * a column that has never existed. A status here is a claim, and a claim needs
 * evidence; "nobody has checked" is a real answer and the only defensible one
 * for most of this surface.
 *
 * HOW THE CLASSIFICATION WAS MADE. Every entry below is derived from evidence
 * rather than impression: whether the view's whole component tree issues any
 * database query (an import-graph walk, not a per-file grep — a view fed by
 * props from Index.tsx queries nothing itself), whether it appears in
 * KNOWN_UNCHECKED, and whether an end-to-end spec exercises it. The screens
 * whose trees query nothing were then read individually, because that signal
 * alone cannot tell a static calculator from a screen that throws its input
 * away.
 */

export type ViewStatus = 'pilot' | 'ready' | 'partial' | 'demo' | 'disabled' | 'unreviewed';

export interface ViewReadiness {
  status: ViewStatus;
  /** The component Index.tsx dispatches for this key. */
  component: string;
  /** Why it carries that status — the evidence, not a restatement. */
  note: string;
}

export const VIEW_READINESS: Record<string, ViewReadiness> = {
  'ai-observability': { status: 'unreviewed', component: 'AIObservabilityView', note: "Queries real tables (4 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'analytics': { status: 'unreviewed', component: 'AnalyticsView', note: "Queries real tables (13 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'appointment-calendar': { status: 'unreviewed', component: 'AppointmentCalendarView', note: "Queries real tables (3 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'appointment-form': { status: 'unreviewed', component: 'AppointmentFormView', note: "Queries real tables (6 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'appointment-reminders': { status: 'partial', component: 'AppointmentRemindersView', note: "Queries real tables, but has a write that reports success without checking it (KNOWN_UNCHECKED)." },
  'appointments': { status: 'unreviewed', component: 'AppointmentsListView', note: "Queries real tables (7 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'ar-aging': { status: 'unreviewed', component: 'ARAgingReportView', note: "Queries real tables (3 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'audit-analytics': { status: 'unreviewed', component: 'AuditAnalyticsView', note: "Queries real tables (6 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'audit-log': { status: 'unreviewed', component: 'AuditLogView', note: "Queries real tables (7 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'auto-avs': { status: 'unreviewed', component: 'AutoAVSView', note: "Queries real tables (6 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'batch-eligibility': { status: 'unreviewed', component: 'BatchEligibilityView', note: "Queries real tables (4 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'batch-print': { status: 'unreviewed', component: 'BatchPrintView', note: "Queries real tables (8 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'behavioral-health': { status: 'partial', component: 'BehavioralHealthView', note: "Queries real tables, but has a write that reports success without checking it (KNOWN_UNCHECKED)." },
  'bhm-caseload': { status: 'partial', component: 'BhmCaseloadView', note: "Queries real tables, but has a write that reports success without checking it (KNOWN_UNCHECKED)." },
  'billing-dashboard': { status: 'unreviewed', component: 'BillingDashboardView', note: "Queries real tables (6 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'break-glass': { status: 'unreviewed', component: 'BreakGlassAccessView', note: "Queries real tables (2 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'calculators': { status: 'ready', component: 'CalculatorsView', note: "Clinical calculators. Pure computation — correctly reads no table." },
  'care-gap-outreach': { status: 'unreviewed', component: 'CareGapOutreachView', note: "Queries real tables (8 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'care-gaps': { status: 'unreviewed', component: 'CareGapsWidget', note: "Queries real tables (7 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'care-plans': { status: 'unreviewed', component: 'CarePlanBuilderView', note: "Queries real tables (5 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'ccda-import': { status: 'demo', component: 'CCDAImportView', note: "Parses C-CDA in the browser and reports \"imported\". Nothing is written to any table." },
  'chat': { status: 'unreviewed', component: 'ChatView', note: "Queries real tables (1 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'check-in-kiosk': { status: 'unreviewed', component: 'CheckInKioskView', note: "Queries real tables (4 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'claim-scrubber': { status: 'unreviewed', component: 'ClaimScrubberView', note: "Queries real tables (7 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'claims': { status: 'unreviewed', component: 'ClaimsTrackingView', note: "Queries real tables (3 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'claims-management': { status: 'unreviewed', component: 'ClaimFormView', note: "Queries real tables (6 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'client-observability': { status: 'ready', component: 'ClientObservabilityView', note: "Renders errors from the in-browser error tracker. That is its whole data source." },
  'clinical-decision-support': { status: 'unreviewed', component: 'ClinicalDecisionSupportView', note: "Queries real tables (7 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'clinical-trials': { status: 'unreviewed', component: 'ClinicalTrialMatchView', note: "Queries real tables (4 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'code-lookup': { status: 'unreviewed', component: 'CodeLookupView', note: "Queries real tables (1 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'compliance-review': { status: 'unreviewed', component: 'ComplianceReviewQueueView', note: "Queries real tables (6 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'compliance-tracker': { status: 'unreviewed', component: 'ComplianceTrackerView', note: "Queries real tables (5 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'consent-forms': { status: 'unreviewed', component: 'ConsentFormView', note: "Queries real tables (5 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'credentialing': { status: 'unreviewed', component: 'CredentialingTrackerView', note: "Queries real tables (4 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'daily-schedule': { status: 'unreviewed', component: 'DailyScheduleView', note: "Queries real tables (5 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'dashboard': { status: 'pilot', component: 'DashboardView', note: "Landing screen. Covered by the sign-in and patients end-to-end specs." },
  'data-export': { status: 'unreviewed', component: 'DataExportView', note: "Queries real tables (10 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'demographics-analytics': { status: 'unreviewed', component: 'DemographicsAnalyticsView', note: "Queries real tables (4 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'denial-analytics': { status: 'unreviewed', component: 'DenialAnalyticsView', note: "Queries real tables (5 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'denial-workqueue': { status: 'partial', component: 'DenialWorkqueueView', note: "Queries real tables, but has a write that reports success without checking it (KNOWN_UNCHECKED)." },
  'device-integrations': { status: 'disabled', component: 'DeviceIntegrationsView', note: "Turned off deliberately: no device vendor is connected, and the screen says so." },
  'direct-messaging': { status: 'disabled', component: 'DirectMessagingInboxView', note: "Turned off deliberately: needs a HISP and DirectTrust certificates, and the screen says so." },
  'disease-flowsheets': { status: 'unreviewed', component: 'DiseaseFlowsheetsView', note: "Queries real tables (5 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'disease-registry': { status: 'unreviewed', component: 'ChronicDiseaseRegistryView', note: "Queries real tables (7 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'documents': { status: 'unreviewed', component: 'DocumentsView', note: "Queries real tables (6 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'drug-interactions': { status: 'unreviewed', component: 'DrugInteractionView', note: "Queries real tables (1 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'edi-export': { status: 'unreviewed', component: 'EDIExportView', note: "Queries real tables (7 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'education-assignments': { status: 'unreviewed', component: 'EducationAssignmentsView', note: "Queries real tables (7 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'eligibility-check': { status: 'unreviewed', component: 'EligibilityCheckView', note: "Queries real tables (2 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'era-import': { status: 'partial', component: 'ERAImportView', note: "Queries real tables, but has a write that reports success without checking it (KNOWN_UNCHECKED)." },
  'evidence': { status: 'partial', component: 'EvidenceView', note: "Queries real tables, but has a write that reports success without checking it (KNOWN_UNCHECKED)." },
  'fee-schedules': { status: 'unreviewed', component: 'FeeScheduleView', note: "Queries real tables (7 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'fhir-export': { status: 'unreviewed', component: 'FHIRExportView', note: "Queries real tables (8 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'fhir-subscriptions': { status: 'partial', component: 'FHIRSubscriptionsView', note: "Queries real tables, but has a write that reports success without checking it (KNOWN_UNCHECKED)." },
  'form-builder': { status: 'partial', component: 'FormBuilderView', note: "Queries real tables, but has a write that reports success without checking it (KNOWN_UNCHECKED)." },
  'growth-charts': { status: 'unreviewed', component: 'PediatricGrowthChartsView', note: "Queries real tables (4 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'hl7-lab-interface': { status: 'unreviewed', component: 'HL7LabInterfaceView', note: "Queries real tables (4 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'immunization-form': { status: 'unreviewed', component: 'ImmunizationFormView', note: "Queries real tables (6 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'immunizations': { status: 'unreviewed', component: 'ImmunizationsView', note: "Queries real tables (4 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'incident-reports': { status: 'unreviewed', component: 'IncidentReportingView', note: "Queries real tables (5 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'inventory': { status: 'partial', component: 'InventoryManagementView', note: "Queries real tables, but has a write that reports success without checking it (KNOWN_UNCHECKED)." },
  'lab-form': { status: 'unreviewed', component: 'LabFormView', note: "Queries real tables (4 call sites). Its write paths are asserted to check their errors — it is on the clinical-record and access-control list in uncheckedWrites.test.ts — but nothing verifies the screen end to end." },
  'lab-orders': { status: 'unreviewed', component: 'LabOrdersView', note: "Queries real tables (6 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'labs': { status: 'unreviewed', component: 'LabResultsView', note: "Queries real tables (5 call sites). Its write paths are asserted to check their errors — it is on the clinical-record and access-control list in uncheckedWrites.test.ts — but nothing verifies the screen end to end." },
  'letter-templates': { status: 'unreviewed', component: 'LetterTemplatesView', note: "Queries real tables (9 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'med-reconciliation': { status: 'unreviewed', component: 'MedicationReconciliationView', note: "Queries real tables (6 call sites). Its write paths are asserted to check their errors — it is on the clinical-record and access-control list in uncheckedWrites.test.ts — but nothing verifies the screen end to end." },
  'medication-favorites': { status: 'partial', component: 'MedicationFavoritesView', note: "Queries real tables, but has a write that reports success without checking it (KNOWN_UNCHECKED)." },
  'medication-timeline': { status: 'unreviewed', component: 'MedicationTimelineView', note: "Queries real tables (4 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'message-templates': { status: 'unreviewed', component: 'MessageTemplatesView', note: "Queries real tables (6 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'mips-dashboard': { status: 'disabled', component: 'MIPSDashboardView', note: "Turned off deliberately: a US CMS program, unimplemented, and the screen says so." },
  'multi-location': { status: 'unreviewed', component: 'MultiLocationView', note: "Queries real tables (5 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'no-show-risk': { status: 'unreviewed', component: 'NoShowRiskView', note: "Queries real tables (4 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'note-detail': { status: 'pilot', component: 'NoteDetailView', note: "Edit, approve or reject, and export the note as PDF. Covered end-to-end." },
  'notes': { status: 'pilot', component: 'NotesListView', note: "Note list. Covered end-to-end." },
  'notifications': { status: 'partial', component: 'NotificationCenter', note: "Queries real tables, but has a write that reports success without checking it (KNOWN_UNCHECKED)." },
  'ocr-chart-import': { status: 'unreviewed', component: 'OCRChartImportView', note: "Queries real tables (1 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'order-sets': { status: 'unreviewed', component: 'OrderSetsView', note: "Queries real tables (6 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'patient-detail': { status: 'pilot', component: 'PatientDetailView', note: "The chart. Covered end-to-end." },
  'patient-education': { status: 'ready', component: 'PatientEducationView', note: "A static education library. Renders its own content; nothing to persist." },
  'patient-feedback': { status: 'unreviewed', component: 'PatientFeedbackView', note: "Queries real tables (4 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'patient-kiosk': { status: 'demo', component: 'PatientKioskView', note: "Collects demographics, insurance and consents, reports completion, and stores none of it." },
  'patient-statements': { status: 'unreviewed', component: 'PatientStatementsView', note: "Queries real tables (4 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'patients': { status: 'pilot', component: 'PatientsListView', note: "Patient list — choosing who the encounter is for. Covered end-to-end." },
  'payer-management': { status: 'unreviewed', component: 'PayerManagementView', note: "Queries real tables (6 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'payment-plans': { status: 'partial', component: 'PaymentPlanView', note: "Queries real tables, but has a write that reports success without checking it (KNOWN_UNCHECKED)." },
  'payment-posting': { status: 'partial', component: 'PaymentPostingView', note: "Queries real tables, but has a write that reports success without checking it (KNOWN_UNCHECKED)." },
  'pdf-templates': { status: 'partial', component: 'PdfTemplateLibraryView', note: "Works, but the default and favourites live in localStorage, so they are per-browser rather than per-user." },
  'pharmacogenomics': { status: 'unreviewed', component: 'PharmacogenomicsView', note: "Queries real tables (8 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'population-health': { status: 'unreviewed', component: 'PopulationHealthView', note: "Queries real tables (9 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'portal-messages': { status: 'partial', component: 'PortalMessagesView', note: "Queries real tables, but has a write that reports success without checking it (KNOWN_UNCHECKED)." },
  'practice': { status: 'unreviewed', component: 'PracticeManagementView', note: "Queries real tables (5 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'prescription-form': { status: 'unreviewed', component: 'PrescriptionFormView', note: "Queries real tables (8 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'prescriptions': { status: 'unreviewed', component: 'PrescriptionsListView', note: "Queries real tables (5 call sites). Its write paths are asserted to check their errors — it is on the clinical-record and access-control list in uncheckedWrites.test.ts — but nothing verifies the screen end to end." },
  'prior-auth': { status: 'unreviewed', component: 'PriorAuthView', note: "Queries real tables (5 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'proms': { status: 'unreviewed', component: 'PROMsView', note: "Queries real tables (6 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'provider-messages': { status: 'unreviewed', component: 'ProviderMessaging', note: "Queries real tables (7 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'provider-productivity': { status: 'unreviewed', component: 'ProviderProductivityView', note: "Queries real tables (4 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'psych-consults': { status: 'partial', component: 'PsychConsultsView', note: "Queries real tables, but has a write that reports success without checking it (KNOWN_UNCHECKED)." },
  'quality-measures': { status: 'unreviewed', component: 'QualityMeasuresView', note: "Queries real tables (7 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'recall-management': { status: 'partial', component: 'RecallManagementView', note: "Queries real tables, but has a write that reports success without checking it (KNOWN_UNCHECKED)." },
  'referral-letter': { status: 'unreviewed', component: 'ReferralLetterView', note: "Queries real tables (4 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'referral-tracking': { status: 'unreviewed', component: 'ReferralTrackingView', note: "Queries real tables (8 call sites). Its write paths are asserted to check their errors — it is on the clinical-record and access-control list in uncheckedWrites.test.ts — but nothing verifies the screen end to end." },
  'reminder-settings': { status: 'demo', component: 'ReminderSettingsView', note: "Saves to localStorage only. No reminder job reads these settings." },
  'reports': { status: 'unreviewed', component: 'ReportsView', note: "Queries real tables (7 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'revenue-dashboard': { status: 'unreviewed', component: 'RevenueDashboardView', note: "Queries real tables (3 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'risk-stratification': { status: 'partial', component: 'RiskStratificationView', note: "Queries real tables, but has a write that reports success without checking it (KNOWN_UNCHECKED)." },
  'role-management': { status: 'unreviewed', component: 'RoleManagementView', note: "Queries real tables (7 call sites). Its write paths are asserted to check their errors — it is on the clinical-record and access-control list in uncheckedWrites.test.ts — but nothing verifies the screen end to end." },
  'rpm-dashboard': { status: 'unreviewed', component: 'RpmDashboardView', note: "Queries real tables (8 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'sdoh-resources': { status: 'unreviewed', component: 'CommunityResourcesView', note: "Queries real tables (3 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'sdoh-screenings': { status: 'unreviewed', component: 'SdohScreeningView', note: "Queries real tables (8 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'security-settings': { status: 'unreviewed', component: 'SecuritySettingsView', note: "Queries real tables (6 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'settings': { status: 'pilot', component: 'ProfileSettingsView', note: "Profile and preferences. A clinician cannot work without it." },
  'staff-schedule': { status: 'unreviewed', component: 'StaffScheduleView', note: "Queries real tables (6 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'superbills': { status: 'unreviewed', component: 'SuperbillView', note: "Queries real tables (5 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'task-form': { status: 'unreviewed', component: 'TaskFormView', note: "Queries real tables (6 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'tasks': { status: 'unreviewed', component: 'TasksView', note: "Queries real tables (6 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'telehealth': { status: 'partial', component: 'TelehealthView', note: "Queries real tables, but has a write that reports success without checking it (KNOWN_UNCHECKED)." },
  'templates': { status: 'unreviewed', component: 'TemplateManagementView', note: "Queries real tables (8 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'vaccine-lots': { status: 'unreviewed', component: 'VaccineLotTrackerView', note: "Queries real tables (7 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'video-visit-room': { status: 'unreviewed', component: 'VideoVisitRoomView', note: "Queries real tables (5 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'vitals': { status: 'unreviewed', component: 'VitalsView', note: "Queries real tables (3 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'vitals-form': { status: 'unreviewed', component: 'VitalsFormView', note: "Queries real tables (4 call sites) with no known unchecked write, but nothing verifies it end to end." },
  'voice-notes': { status: 'pilot', component: 'VoiceNotesView', note: "The scribe: records the encounter and drafts the note." },
  'waitlist': { status: 'partial', component: 'WaitlistView', note: "Queries real tables, but has a write that reports success without checking it (KNOWN_UNCHECKED)." },
  'worklist': { status: 'unreviewed', component: 'WorklistView', note: "Queries real tables (6 call sites) with no known unchecked write, but nothing verifies it end to end." },
};

/**
 * Whether a view may be reached at all.
 *
 * Default is the pilot surface only. Everything else is off unless
 * VITE_ENABLE_ALL_VIEWS is set, which is how development and demos see the
 * whole tree.
 *
 * This is enforced where views are DISPATCHED, not only where they are listed.
 * The sidebar already filtered its own links by permission, and that is not an
 * access control: Index.tsx renders on `currentView` with no check, and a
 * dashboard widget, the global search or an in-app button can set it. Hiding a
 * link and refusing to render a screen are different claims, and only the
 * second one is true here.
 *
 * It is also not a security boundary and is not offered as one — the server's
 * row-level policies are what stop a user reading another practice's data.
 * This decides what the product presents as finished.
 */
export function isViewEnabled(key: string): boolean {
  if (import.meta.env.VITE_ENABLE_ALL_VIEWS) return true;
  return VIEW_READINESS[key]?.status === 'pilot';
}

/** Views the pilot ships, in workflow order. */
export const PILOT_VIEWS = Object.entries(VIEW_READINESS)
  .filter(([, v]) => v.status === 'pilot')
  .map(([key]) => key);
