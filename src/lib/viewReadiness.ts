/**
 * What each screen in this application actually does.
 *
 * The premise is that 128 dispatched views is not a product — it is 128
 * claims, and until now nothing recorded which of them are true. A screen that
 * queries no table looks identical, from the sidebar, to one that works. Three
 * of them collected clinical or administrative data, told the user it was
 * saved, and stored it nowhere.
 *
 * So this file is the inventory, and `isViewEnabled` is the consequence: the
 * pilot ships the scribe workflow, the day's schedule (book and check in),
 * vitals, plus the two screens a clinician cannot work without — their profile
 * and their own account security — and nothing else, because that is the part
 * that has been carried end to end.
 *
 * THE STATUSES, AND WHAT EVIDENCE EACH ONE REQUIRED
 *
 *   pilot       In the workflow the pilot sells — record, draft, edit,
 *               approve, export — plus today's schedule, vitals, and the two
 *               screens a clinician cannot work without: their profile, and
 *               their own account security. Exercised by the end-to-end specs.
 *   ready       Verified to do what it says. The three here read no table
 *               because they correctly have none to read: two render their
 *               own static content, one renders the in-browser error tracker.
 *               Others were promoted after a review with a test behind it;
 *               each note names the spec.
 *   partial     Queries real tables and works, but carries a known defect.
 *               None remaining. It used to be twenty: the rest were writes that
 *               reported success without checking whether they succeeded, then
 *               a screen whose preferences lived in localStorage. Those are now
 *               all on the profile or otherwise checked, with an empty
 *               allowlist and a test holding unchecked writes at zero.
 *   demo        Reports success and persists nothing, or has no data source at
 *               all. These are the ones that must not be in front of a
 *               clinician.
 *   disabled    Deliberately turned off, with an explanation on the screen
 *               itself rather than a blank panel. A note beginning
 *               "Archived 2026-11:" is a stronger claim: the component was
 *               moved to src/components/medical/_archive/, its sidebar entry
 *               was removed, and Index.tsx no longer dispatches it at all.
 *   unreviewed  Queries real tables, every write in it checks its error, and
 *               nothing verifies it end to end. This is 92 of the 135 entries.
 *
 * `unreviewed` is the honest majority and it is deliberately not called
 * "ready". It grew when the unchecked writes were fixed, which is the right
 * direction: those screens no longer have a known defect, and "no known defect"
 * is not the same claim as "verified to work".
 *
 * Marking a screen ready because it compiles and issues a query is the exact
 * move that produced four screens filtering on `practices.owner_id`, a column
 * that has never existed. A status here is a claim, and a claim needs evidence;
 * "nobody has checked" is a real answer and the only defensible one for most of
 * this surface.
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

/** Notes beginning with this were archived and are no longer dispatched at all. */
export const ARCHIVED_PREFIX = 'Archived 2026-11:';

export interface ViewReadiness {
  status: ViewStatus;
  /** The component Index.tsx dispatches for this key. */
  component: string;
  /** Why it carries that status — the evidence, not a restatement. */
  note: string;
}

/**
 * The focused product surface doctors can enter in V1. Detail/form views are
 * children of an enabled workflow rather than sidebar destinations. Legacy
 * components stay in the repository for deliberate future reactivation.
 */
const V1_ENABLED_VIEWS = new Set([
  'research',
  'dashboard',
  'appointment-calendar',
  'daily-schedule',
  'voice-notes',
  'notes',
  'note-detail',
  'notifications',
  'chat',
  'reports',
  'calculators',
  'code-lookup',
  'drug-interactions',
  'referral-letter',
  'patient-education',
  'med-reconciliation',
  'subscription',
  'settings',
  'security-settings',
  'appointment-form',
  'vitals',
  'vitals-form',
  'day-closeout',
]);

export const VIEW_READINESS: Record<string, ViewReadiness> = {
  'research': {status:'ready',component:'ResearchHubView',note:'Patient-free research, private questions, evidence review and learning journal. Restricted database and synthetic browser qualification; no clinical approval or accredited credits.'},
  'subscription': { status: 'ready', component: 'SubscriptionView', note: "Reads the GPTDoc SaaS entitlement and usage projection. Checkout and Customer Portal are enabled only when Stripe server credentials and price IDs are configured." },
  'ai-observability': { status: 'unreviewed', component: 'AIObservabilityView', note: "Queries real tables (4 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'analytics': { status: 'unreviewed', component: 'AnalyticsView', note: "Queries real tables (13 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'appointment-calendar': { status: 'ready', component: 'AppointmentCalendarView', note: "Reviewed 2026-11-16. e2e/shipped-screens.spec.ts books from the month view on a phone and finds the visit under its day. Fixed: the day panel sat beside the grid and ran off a phone; saving returned to the gated appointments list." },
  'appointment-form': { status: 'ready', component: 'AppointmentFormView', note: "Reviewed 2026-11-16. e2e/shipped-screens.spec.ts books through it from the calendar. Fixed: a repeat could end before the appointment it repeats." },
  'appointment-reminders': { status: 'ready', component: 'AppointmentRemindersView', note: "Reviewed 2026-12-31 at phone width. e2e/office-screens.spec.ts (@full-surface) generates reminders for a booked visit, finds the row with the patient's email, and reloads to see it again. Fixed: the header actions and the reminder row ran off a 393px screen." },
  'appointments': { status: 'ready', component: 'AppointmentsListView', note: "Reviewed 2026-12-31 at phone width. e2e/office-screens.spec.ts (@full-surface) checks a booked visit in and reloads to see it confirmed. Fixed: the header and the card's action buttons ran off a 393px screen; the status pill drew its word in the same colour as its background in light mode." },
  'ar-aging': { status: 'disabled', component: 'ARAgingReportView', note: "Archived 2026-11: US accounts-receivable aging for payer claims, not the Canadian billing path. No Canadian workflow depends on it; the component is in src/components/medical/_archive/ and is not dispatched." },
  'annual-exam': { status: 'pilot', component: 'AnnualExamView', note: "Queries real tables. e2e/practice-modules.spec.ts (@full-surface) exercises create, save and read-back, and another clinician's isolation. Clinically approved for the pilot by the product owner on 2026-11-08." },
  'audit-analytics': { status: 'unreviewed', component: 'AuditAnalyticsView', note: "Queries real tables (6 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'audit-log': { status: 'ready', component: 'AuditLogView', note: "Reviewed 2026-12-31 at phone width. e2e/office-screens.spec.ts (@full-surface) reviews the filtered events, reads the saved review rows through the API, and reloads to find the Reviewed badge. Fixed: action tiles drew their icon in the same colour as the tile background in light mode; review lookups asked for every loaded event in one URL and got a 431 once the log passed ~400 events, so the review badges vanished on reload (now batched)." },
  'auto-avs': { status: 'ready', component: 'AutoAVSView', note: "Reviewed 2026-12-31 at phone width. e2e/office-screens.spec.ts (@full-surface) picks a note, generates the summary from it and saves it to the session-only history." },
  'batch-eligibility': { status: 'disabled', component: 'BatchEligibilityView', note: "Archived 2026-11: US payer eligibility batches, not a Canadian coverage workflow. No Canadian workflow depends on it; the component is in src/components/medical/_archive/ and is not dispatched." },
  'batch-print': { status: 'unreviewed', component: 'BatchPrintView', note: "Queries real tables (8 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'behavioral-health': { status: 'unreviewed', component: 'BehavioralHealthView', note: "Queries real tables (10 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'bhm-caseload': { status: 'unreviewed', component: 'BhmCaseloadView', note: "Queries real tables (9 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'billing-dashboard': { status: 'ready', component: 'BillingDashboardView', note: "Reviewed 2026-12-31 at phone width. e2e/office-screens.spec.ts (@full-surface) opens the dashboard and switches all three tabs. Reads superbills and claims (US insurance tables) and is not on jurisdiction.ts's hidden list for CA — owner to decide." },
  'break-glass': { status: 'unreviewed', component: 'BreakGlassAccessView', note: "Queries real tables (2 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'calculators': { status: 'ready', component: 'CalculatorsView', note: "Clinical calculators. Pure computation — correctly reads no table." },
  'care-gap-outreach': { status: 'unreviewed', component: 'CareGapOutreachView', note: "Queries real tables (8 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'care-gaps': { status: 'unreviewed', component: 'CareGapsWidget', note: "Queries real tables (7 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'care-plans': { status: 'ready', component: 'CarePlanBuilderView', note: "Reviewed 2026-12-31 at phone width. e2e/office-screens.spec.ts (@full-surface) creates a plan from the dialog and reloads to find it. Fixed: the dialog kept two- and three-column grids on a phone (the date field was cut off), and a failed insert closed with 'Care plan created'." },
  'ccda-import': { status: 'disabled', component: 'CCDAImportView', note: "Archived 2026-11: C-CDA import demo that parsed in the browser, reported success and persisted nothing. No Canadian workflow depends on it; the component is in src/components/medical/_archive/ and is not dispatched." },
  'chat': { status: 'unreviewed', component: 'ChatView', note: "Queries real tables (1 call sites). Reviewed 2026-11-16 for layout and attachment errors (e2e/shipped-screens.spec.ts opens it on a phone); a model answer is not verified end to end." },
  'check-in-kiosk': { status: 'unreviewed', component: 'CheckInKioskView', note: "Queries real tables (4 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'claim-scrubber': { status: 'unreviewed', component: 'ClaimScrubberView', note: "Queries real tables (7 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'claims': { status: 'unreviewed', component: 'ClaimsTrackingView', note: "US-only view (x12_revenue_cycle): hidden in a Canadian practice, so the Canadian e2e fixtures cannot open it. Queries real tables (3 call sites); nothing verifies the screen end to end." },
  'claims-management': { status: 'unreviewed', component: 'ClaimFormView', note: "Queries real tables (6 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'client-observability': { status: 'ready', component: 'ClientObservabilityView', note: "Renders errors from the in-browser error tracker. That is its whole data source." },
  'clinical-decision-support': { status: 'unreviewed', component: 'ClinicalDecisionSupportView', note: "Queries real tables (7 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'clinical-trials': { status: 'unreviewed', component: 'ClinicalTrialMatchView', note: "Queries real tables (4 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'code-lookup': { status: 'ready', component: 'CodeLookupView', note: "Reviewed 2026-11-16. Jurisdiction-aware (Refs #10): diagnosis lookup is available everywhere (ICD-10-CA / ICD-10 / ICD-10-CM), and the CPT tab only appears for a practice with cpt_procedure_coding. Pinned by CodeLookupView.test.tsx rather than e2e. Fixed: model-suggested codes are labelled as such, ICD-10 results no longer appear under CPT, a failed or empty search no longer shows the common list as results." },
  'compliance-review': { status: 'unreviewed', component: 'ComplianceReviewQueueView', note: "Queries real tables (6 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'compliance-tracker': { status: 'unreviewed', component: 'ComplianceTrackerView', note: "Queries real tables (5 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'consent-forms': { status: 'unreviewed', component: 'ConsentFormView', note: "Queries real tables (5 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'credentialing': { status: 'unreviewed', component: 'CredentialingTrackerView', note: "Queries real tables (4 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'daily-schedule': { status: 'pilot', component: 'DailyScheduleView', note: "Today's book, reschedule, cancel and check-in in the configured clinic timezone. A visit linked to a chart can open that chart without checking in, starting the visit, or opening the booking dialog. Overlaps require explicit acknowledgement. Covered end-to-end; the full appointment form remains unreviewed." },
  'day-closeout': { status: 'pilot', component: 'DayCloseoutView', note: "Finish my day: unfinished encounters — interrupted recordings, unreconciled autosaved edits, visits with no note, unsigned drafts, and signed notes not yet confirmed in the EMR — grouped by the encounter they belong to, each with one next action. Reads only unfinished work (visits with no documenting note, unsigned notes, signed notes not yet confirmed in the EMR, open or unacknowledged recordings), so a long history does not stop a finished day from reading as finished. Every row is a link to the screen where the work is done, and opening one neither signs, discards, completes nor confirms anything. The one write is a separate Acknowledge button on a recording the retention purge removed: it records once that the clinician knows the audio is gone, and the row clears. Grouping is by explicit foreign key only, so two visits by one patient in a day are never merged. Classification is unit-tested; a failed query and an exhausted page are both reported, and neither can be mistaken for a clear day." },
  'dashboard': { status: 'pilot', component: 'DashboardView', note: "Landing screen. Covered by the sign-in and patients end-to-end specs." },
  'data-export': { status: 'unreviewed', component: 'DataExportView', note: "Queries real tables (10 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end. The Patient requests panel (export/deletion log, server/migrations/0083; deadlines and retention in privacyRules.ts with unit tests) needs the 0083 migration deployed." },
  'demographics-analytics': { status: 'unreviewed', component: 'DemographicsAnalyticsView', note: "Queries real tables (4 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'denial-analytics': { status: 'unreviewed', component: 'DenialAnalyticsView', note: "Queries real tables (5 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'denial-workqueue': { status: 'unreviewed', component: 'DenialWorkqueueView', note: "Queries real tables (6 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'device-integrations': { status: 'disabled', component: 'DeviceIntegrationsView', note: "Turned off deliberately: no device vendor is connected, and the screen says so." },
  'direct-messaging': { status: 'disabled', component: 'DirectMessagingInboxView', note: "Turned off deliberately: needs a HISP and DirectTrust certificates, and the screen says so." },
  'disease-flowsheets': { status: 'unreviewed', component: 'DiseaseFlowsheetsView', note: "Queries real tables (5 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'disease-registry': { status: 'unreviewed', component: 'ChronicDiseaseRegistryView', note: "Queries real tables (7 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'documents': { status: 'ready', component: 'DocumentsView', note: "Reviewed 2027-01-02 at phone width. e2e/office-screens-2.spec.ts (@full-surface) stores a document, sees its card at 393px and reloads. Fixed: the Review document text button overlapped the file name and the metadata row." },
  'drug-interactions': { status: 'unreviewed', component: 'DrugInteractionView', note: "Queries real tables (1 call sites). Reviewed 2026-11-16 (no defect found; e2e/shipped-screens.spec.ts opens it on a phone); a live Health Canada search is not verified end to end." },
  'econsults': { status: 'pilot', component: 'EconsultsView', note: "Queries real tables. e2e/practice-modules.spec.ts (@full-surface) exercises create, save and read-back, and another clinician's isolation. Clinically approved for the pilot by the product owner on 2026-11-08." },
  'edi-export': { status: 'disabled', component: 'EDIExportView', note: "Archived 2026-11: US X12 837P file export. No payer conformance testing. No Canadian workflow depends on it; the component and its EDI helpers are in src/components/medical/_archive/ and are not dispatched." },
  'education-assignments': { status: 'unreviewed', component: 'EducationAssignmentsView', note: "Queries real tables (7 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'eligibility-check': { status: 'unreviewed', component: 'EligibilityCheckView', note: "Queries real tables (2 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'era-import': { status: 'disabled', component: 'ERAImportView', note: "Archived 2026-11: US X12 835 remittance import. No payer conformance testing. No Canadian workflow depends on it; the component and its ERA parser are in src/components/medical/_archive/ and are not dispatched." },
  'evidence': { status: 'unreviewed', component: 'EvidenceView', note: "Queries real tables (11 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'fee-schedules': { status: 'unreviewed', component: 'FeeScheduleView', note: "Queries real tables (7 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'ohip-claims': { status: 'unreviewed', component: 'OhipClaimsView', note: "Queries ohip_claims/ohip_claim_batches and the /billing/ohip routes; writes check their errors. The MC EDT file layout has not been conformance-tested against the ministry's test environment, and no end-to-end spec exercises the screen." },
  'fhir-export': { status: 'unreviewed', component: 'FHIRExportView', note: "Queries real tables (8 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'fhir-subscriptions': { status: 'unreviewed', component: 'FHIRSubscriptionsView', note: "Queries real tables (9 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'form-drafting': { status: 'unreviewed', component: 'FormDraftingView', note: "Drafts form answers from selected chart records, including a clinician's own templates and two labeled clinic samples. The demonstration template is still fictional. Source resolution, evidence checking and authorization are server-side. PDF and chart save exist. The screen has an end-to-end test but no clinician has used it, so it stays out of the pilot." },
  'form-builder': { status: 'unreviewed', component: 'FormBuilderView', note: "Queries real tables (7 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'growth-charts': { status: 'unreviewed', component: 'PediatricGrowthChartsView', note: "Queries real tables (4 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'group-visits': { status: 'pilot', component: 'GroupVisitsView', note: "Queries real tables. e2e/practice-modules.spec.ts (@full-surface) exercises create, save and read-back, and another clinician's isolation. Clinically approved for the pilot by the product owner on 2026-11-08." },
  'hl7-lab-interface': { status: 'unreviewed', component: 'HL7LabInterfaceView', note: "Optional HL7 sample and document preview surface. Manual ORUs use the same held-only intake as End of Day; this does not enable a live lab feed." },
  'immunization-form': { status: 'ready', component: 'ImmunizationFormView', note: "Reviewed 2026-11-16 at phone width. e2e/clinical-record-screens.spec.ts (@full-surface) saves a dose, reopens it, saves again and the date has not moved; deleting asks first. Fixed: reopening and saving moved the date back a day; a future dose date or a next dose due before this one was accepted (immunizationDates.ts, unit-tested); one tap on the bin deleted the record; a typed name kept another patient's chart id." },
  'immunizations': { status: 'ready', component: 'ImmunizationsView', note: "Reviewed 2026-11-16 at phone width. e2e/clinical-record-screens.spec.ts (@full-surface) records a dose, reloads, and finds it under the day it was given. Fixed: every dose was listed a day early (a date column read as UTC midnight); a dose due today showed as overdue; a failed load read as an empty record; the exported record fell back to \"Healthcare Provider\" as its signer." },
  'privacy-records': { status: 'unreviewed', component: 'PrivacyRecordsView', note: "Privacy breach log and consent directives (server/migrations/0081), rules in privacyRules.ts with unit tests. Not yet exercised against a live server: the tables exist only after the 0081 migration is deployed." },
  'incident-reports': { status: 'unreviewed', component: 'IncidentReportingView', note: "Queries real tables (5 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'inventory': { status: 'unreviewed', component: 'InventoryManagementView', note: "Queries real tables (7 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'lab-form': { status: 'ready', component: 'LabFormView', note: "Reviewed 2026-11-16 at phone width. e2e/clinical-record-screens.spec.ts (@full-surface) enters a potassium of 6.8 against 3.5-5.0, sees it flagged abnormal before saving, and reads the flag back after a reload. Fixed: an out-of-range value saved as normal unless the switch was set by hand (labReferenceRange.ts, unit-tested)." },
  'lab-orders': { status: 'unreviewed', component: 'LabOrdersView', note: "Queries real tables (6 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end. The print button writes a lab requisition (src/lib/requisition.ts, province rules in src/lib/provinces.ts) from the chart and the orders sharing its requisition number: Ontario asks for OHIP/uninsured/WSIB, clinical information is only what the clinician types, and the copy is held until the clinician confirms they read it, then saved to the chart like a referral letter." },
  'labs': { status: 'ready', component: 'LabResultsView', note: "Reviewed 2026-11-16 at phone width. e2e/clinical-record-screens.spec.ts (@full-surface) enters a potassium of 6.8 against 3.5-5.0, sees it flagged abnormal before saving, and reads the flag back after a reload; LabResultsView.test.tsx mounts the view against a mocked API and asserts every lab_results read is scoped to the signed-in physician, a failed load is not shown as an empty list, and the previous physician's results are dropped on account change. Fixed: a value outside its reference range but not flagged now shows a warning instead of a green tick; test dates no longer read a day early. Release to the patient portal and physician notes are not verified end to end." },
  'letter-templates': { status: 'unreviewed', component: 'LetterTemplatesView', note: "Queries real tables (9 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'med-reconciliation': { status: 'ready', component: 'MedicationReconciliationView', note: 'Explicit chart-list review with atomic history, version checks and retry receipts. Restricted Postgres and synthetic browser tests cover save/reload and stale tabs. No prescribing, interaction checking or clinical validation is claimed.' },
  'medication-favorites': { status: 'unreviewed', component: 'MedicationFavoritesView', note: "Queries real tables (7 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'medication-timeline': { status: 'unreviewed', component: 'MedicationTimelineView', note: "Queries real tables (4 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'message-templates': { status: 'unreviewed', component: 'MessageTemplatesView', note: "Queries real tables (6 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'mips-dashboard': { status: 'disabled', component: 'MIPSDashboardView', note: "Archived 2026-11: US CMS MIPS program, unimplemented and unreviewed. No Canadian workflow depends on it; the component is in src/components/medical/_archive/ and is not dispatched." },
  'multi-location': { status: 'unreviewed', component: 'MultiLocationView', note: "Queries real tables (5 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'no-show-risk': { status: 'unreviewed', component: 'NoShowRiskView', note: "Queries real tables (4 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'note-detail': { status: 'pilot', component: 'NoteDetailView', note: "Edit, approve or reject, export the note as PDF, and record the EMR handoff (approved → export attempted → export confirmed). Covered end-to-end." },
  'notes': { status: 'pilot', component: 'NotesListView', note: "Note list. Covered end-to-end." },
  'notifications': { status: 'unreviewed', component: 'NotificationCenter', note: "Queries real tables (8 call sites). Reviewed 2026-11-16: times now use the clinic zone, Dismiss cannot double-submit, and e2e/shipped-screens.spec.ts loads it on a phone; dismissing is not verified end to end." },
  'ocr-chart-import': { status: 'unreviewed', component: 'OCRChartImportView', note: "Queries real tables (1 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'order-sets': { status: 'unreviewed', component: 'OrderSetsView', note: "Queries real tables (6 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end. Apply to patient opens the bundle for one active chart: medications start unticked, labs share one requisition, the bundle's diagnosis is not written onto the orders. Auto-fire: a condition newly added to a chart's problem list offers matching auto-fire sets in the same dialog after the chart is saved; nothing is ordered until the clinician applies." },
  'patient-detail': { status: 'pilot', component: 'PatientDetailView', note: "The chart. Covered end-to-end." },
  'patient-education': { status: 'ready', component: 'PatientEducationView', note: "A static education library. Renders its own content; nothing to persist." },
  'patient-feedback': { status: 'ready', component: 'PatientFeedbackView', note: "Reviewed 2027-01-02 at phone width. e2e/office-screens-2.spec.ts (@full-surface) stores a response, sees its card at 393px and reloads. Fixed: the screen had no padding; the header ran off the right edge; the four rating columns and the Respond button overlapped; the count read 1 responses." },
  'patient-kiosk': { status: 'disabled', component: 'PatientKioskView', note: "Archived 2026-11: kiosk demo that collected demographics, insurance and consents, reported completion and stored none of it. No Canadian workflow depends on it; the component is in src/components/medical/_archive/ and is not dispatched." },
  'patient-statements': { status: 'unreviewed', component: 'PatientStatementsView', note: "Queries real tables (4 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'patients': { status: 'pilot', component: 'PatientsListView', note: "Patient list — choosing who the encounter is for. Covered end-to-end." },
  'payer-management': { status: 'unreviewed', component: 'PayerManagementView', note: "Queries real tables (6 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'payment-plans': { status: 'unreviewed', component: 'PaymentPlanView', note: "Queries real tables (5 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'payment-posting': { status: 'unreviewed', component: 'PaymentPostingView', note: "Queries real tables (6 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'pdf-templates': { status: 'unreviewed', component: 'PdfTemplateLibraryView', note: "Queries real tables (the default and favourites live on profiles). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'pharmacogenomics': { status: 'unreviewed', component: 'PharmacogenomicsView', note: "Queries real tables (8 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'population-health': { status: 'unreviewed', component: 'PopulationHealthView', note: "Queries real tables (9 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'portal-messages': { status: 'unreviewed', component: 'PortalMessagesView', note: "Queries real tables (8 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'practice': { status: 'unreviewed', component: 'PracticeManagementView', note: "Queries real tables (5 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'prescription-form': { status: 'unreviewed', component: 'PrescriptionFormView', note: "Queries real tables (8 call sites). Reviewed 2026-11-16: the drug-allergy gate is covered by e2e/prescribing-safety.spec.ts and saving by e2e/clinical-record-screens.spec.ts (@full-surface); a double tap no longer writes two prescriptions. Create & Fax and the dose/PGx panels are not verified end to end." },
  'prescriptions': { status: 'ready', component: 'PrescriptionsListView', note: "Reviewed 2026-11-16 at phone width. e2e/clinical-record-screens.spec.ts (@full-surface) writes a prescription with two refills, reloads and reads them back. Fixed: a new prescription read \"0 refills left\" and Needs Refill; expiry dates read a day early; the PDF was signed \"Dr. Physician\"; a failed load read as an empty list; CSV export split names containing commas. Removed: Refill and Batch Refill, which reported success and stored nothing because the database has no physician UPDATE policy on prescriptions." },
  'prior-auth': { status: 'unreviewed', component: 'PriorAuthView', note: "Queries real tables (5 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'proms': { status: 'unreviewed', component: 'PROMsView', note: "Queries real tables (6 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'provider-messages': { status: 'unreviewed', component: 'ProviderMessaging', note: "Queries real tables (7 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'provider-productivity': { status: 'unreviewed', component: 'ProviderProductivityView', note: "Queries real tables (4 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'psych-consults': { status: 'unreviewed', component: 'PsychConsultsView', note: "Queries real tables (6 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'quality-measures': { status: 'unreviewed', component: 'QualityMeasuresView', note: "Queries real tables (7 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'recall-management': { status: 'ready', component: 'RecallManagementView', note: "Reviewed 2027-01-02 at phone width. e2e/office-screens-2.spec.ts (@full-surface) adds an overdue recall on a phone, marks it contacted and reloads. Fixed: the overdue badge drew its word in the same colour as its background in light mode; the card details and buttons ran off a 393px screen; a failed insert still announced Recall entry created." },
  'referral-letter': { status: 'pilot', component: 'ReferralLetterView', note: "Referral letters to a specialist, written from a chart: active patients only, allergies, medications and history from the chart, optionally started from a signed note; English or French; edited before it goes out. The letter is bound to the patient it was written for (choosing another clears it, and Fax sends the letter's own patient and text). Documents are listed only when the clinician selects them. Copy, Download, Print and Fax each record the disclosure first and release nothing if it cannot be recorded. Fax states plainly when no provider is set up and that nothing was sent. A server-side draft can be resumed; a saved chart copy stays immutable. PDF download is of that saved copy. Starting a referral from the letter stores the patient id and does not mark it sent. Covered end-to-end by e2e/referral-letter.spec.ts and e2e/letter-workflow.spec.ts." },
  'work-note': { status: 'pilot', component: 'WorkNoteView', note: "Work and school notes for a patient to hand an employer or a school: the day the patient was seen, optionally an absence between two calendar days with a return date and restrictions, English or French, edited before it leaves. Says nothing about the illness unless the clinician types it, names no pronoun, refuses a visit day that has not come, warns when the record shows no visit that day or the absence starts before the visit, and is signed by the profile or not written. Bound to its patient like the referral letter; Copy, Download, Print and Fax record the disclosure first. Covered end-to-end (e2e/work-note.spec.ts)." },
  'referral-tracking': { status: 'ready', component: 'ReferralTrackingView', note: "Reviewed 2027-01-02 at phone width. e2e/office-screens-2.spec.ts (@full-surface) stores a chart-bound referral and opens its card at 393px; no defect found. A referral still needs a chart: the database rejects a row with no patient id and stores the chart's name (e2e/referral-tracker-qualification.spec.ts checks sent_at stays null). Overdue items are listed on Finish my day." },
  'reminder-settings': { status: 'unreviewed', component: 'ReminderSettingsView', note: "Reads and writes public.reminder_settings through GET/PUT /reminders/settings; the hourly reminder-notifications job acts on it, and a practice with no saved row receives nothing. Every write checks its error. ReminderSettingsView.test.tsx covers loading, confirmed save and save failure, but nothing exercises the screen end to end." },
  'reports': { status: 'pilot', component: 'ReportsView', note: "Consultation and note metrics scoped to the signed-in doctor." },
  'revenue-dashboard': { status: 'unreviewed', component: 'RevenueDashboardView', note: "Queries real tables (3 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'risk-stratification': { status: 'unreviewed', component: 'RiskStratificationView', note: "Queries real tables (9 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'role-management': { status: 'unreviewed', component: 'RoleManagementView', note: "Queries real tables (7 call sites). Named explicitly on the clinical-record and access-control list in uncheckedWrites.test.ts, so its write paths are asserted clean rather than merely uninventoried — but nothing verifies the screen end to end." },
  'rpm-dashboard': { status: 'unreviewed', component: 'RpmDashboardView', note: "Queries real tables (8 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'sdoh-resources': { status: 'unreviewed', component: 'CommunityResourcesView', note: "Queries real tables (3 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'sdoh-screenings': { status: 'unreviewed', component: 'SdohScreeningView', note: "Queries real tables (8 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'security-settings': { status: 'pilot', component: 'SecuritySettingsView', note: "Where a clinician changes their password, turns on two-factor, reviews their sessions and login history, and sets recording retention. In the pilot because a build with no way to enable 2FA is not shippable for health records — the nudge prompting for it led here and the gate was refusing it." },
  'settings': { status: 'pilot', component: 'ProfileSettingsView', note: "Profile and preferences. A clinician cannot work without it." },
  'staff-schedule': { status: 'ready', component: 'StaffScheduleView', note: "Reviewed 2027-01-02 at phone width. e2e/office-screens-2.spec.ts (@full-surface) adds a schedule block on a phone and reloads to find it. Fixed: Request Time Off announced Time off request submitted and stored nothing (no table holds its fields) and was removed." },
  'superbills': { status: 'unreviewed', component: 'SuperbillView', note: "Queries real tables (5 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'task-form': { status: 'ready', component: 'TaskFormView', note: "Reviewed 2026-11-16 at phone width. e2e/clinical-record-screens.spec.ts (@full-surface) creates a task linked to a chart and reads it back; TaskFormView.test.tsx covers the due-date rule. Fixed: a typed name kept the previously chosen patient's chart id, and a double tap could create two tasks." },
  'tasks': { status: 'ready', component: 'TasksView', note: "Reviewed 2026-11-16 at phone width. e2e/clinical-record-screens.spec.ts (@full-surface) creates a task and finds it after a reload; e2e/follow-up-tasks.spec.ts lists tasks created from a note; TasksView.test.tsx covers load failure and filters. Fixed: header and filters overflowed a phone." },
  'templates': { status: 'unreviewed', component: 'TemplateManagementView', note: "Queries real tables (8 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'telehealth': { status: 'unreviewed', component: 'TelehealthView', note: "Queries real tables (4 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'vaccine-lots': { status: 'unreviewed', component: 'VaccineLotTrackerView', note: "Queries real tables (7 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'video-visit-room': { status: 'unreviewed', component: 'VideoVisitRoomView', note: "Queries real tables (5 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
  'vitals': { status: 'pilot', component: 'VitalsView', note: "The vitals list. A recording that lands here is covered end-to-end and survives a reload." },
  'vitals-form': { status: 'pilot', component: 'VitalsFormView', note: "Record timestamped/source-labelled vitals against a named patient. Impossible values are blocked in UI and database; possible critical values require acknowledgement. Covered end-to-end with the list." },
  'voice-notes': { status: 'pilot', component: 'VoiceNotesView', note: "The scribe: records the encounter and drafts the note." },
  'waitlist': { status: 'ready', component: 'WaitlistView', note: "Reviewed 2027-01-02 at phone width. e2e/office-screens-2.spec.ts (@full-surface) adds an entry on a phone and reloads to see it again. Fixed: the status pill drew its word in the same colour as its background in light mode; the card buttons ran off a 393px screen; the header stacked; the waiting count read 1 patients." },
  'worklist': { status: 'unreviewed', component: 'WorklistView', note: "Queries real tables (6 call sites). Every write in the tree checks its error, but nothing verifies the screen end to end." },
};

/**
 * Whether a view may be reached at all.
 *
 * Default is the focused V1 surface only. Everything else is off unless
 * VITE_ENABLE_LEGACY_VIEWS is deliberately enabled for development.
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
export function isArchivedView(key: string): boolean {
  return VIEW_READINESS[key]?.note.startsWith(ARCHIVED_PREFIX) ?? false;
}

export function isViewEnabled(key: string): boolean {
  const entry = VIEW_READINESS[key];
  // An archived screen has no lazy import and no render branch; no flag
  // reopens it. VITE_ENABLE_ALL_VIEWS is for reaching screens that still
  // exist and are merely gated, not for resurrecting code that was removed.
  if (entry?.note.startsWith(ARCHIVED_PREFIX)) return false;
  const status = entry?.status;
  // Main opens the whole registry for development. Launch opens legacy views
  // the same way. Either flag is enough.
  if (import.meta.env.VITE_ENABLE_ALL_VIEWS) return Boolean(status);
  if (!status || status === 'disabled' || status === 'demo') return false;
  if (import.meta.env.VITE_ENABLE_LEGACY_VIEWS === 'true') return true;
  // Pilot screens from main, plus the consultation tools the launch surface enables.
  if (status === 'pilot') return true;
  return V1_ENABLED_VIEWS.has(key);
}

/** Views the pilot ships, in workflow order. */
export const PILOT_VIEWS = Object.entries(VIEW_READINESS)
  .filter(([, v]) => v.status === 'pilot')
  .map(([key]) => key);
