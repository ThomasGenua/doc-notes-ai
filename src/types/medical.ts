import type { TemplateSection } from '@/lib/noteTemplate';

export type { TemplateSection };

export interface PatientContext {
  id: string;
  name: string;
  age?: number;
  gender?: string;
  allergies?: string[];
  medications?: string[];
  problems?: string[];
  recentLabs?: Array<{ name: string; value: number; unit?: string; isAbnormal?: boolean }>;
  vitals?: { bp?: string; hr?: string; weight?: string };
  lastVisit?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: Date;
}

export interface ChatConversation {
  id: string;
  title: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type NoteStatus = 'draft' | 'pending_review' | 'approved' | 'rejected';

/**
 * Who is speaking in a stretch of transcript. Inferred by an AI pass over the
 * transcript text rather than from the audio itself, so `speaker` is a
 * best-effort label — 'other' covers family and anything the
 * model could not place.
 */
export type TranscriptSpeaker = 'clinician' | 'patient' | 'interpreter' | 'other';

export interface TranscriptTurn {
  speaker: TranscriptSpeaker;
  text: string;
  /** Clinician-confirmed attribution, never inferred from a person's name. */
  participant?: string;
}

export interface PatientNote {
  id: string;
  patientId?: string;
  appointmentId?: string;
  patientName: string;
  chiefComplaint: string;
  notes: string;
  diagnosis?: string;
  treatmentPlan?: string;
  followUpDate?: Date;
  createdAt: Date;
  updatedAt: Date;
  status?: NoteStatus;
  transcript?: string;
  transcriptTurns?: TranscriptTurn[];
  /** The AI-generated note exactly as attached, before any human edit. Absent for hand-written notes. */
  aiDraft?: string;
  audioPath?: string;
  audioDurationSeconds?: number;
  rejectionReason?: string;
  regeneratedAt?: Date;
  /** Section text in template order, for a note generated from a non-SOAP template. */
  sections?: Array<{ heading: string; text: string; role?: import('@/lib/noteTemplate').SectionRole }>;
  /** Name of the template used, kept for provenance rather than as a live link. */
  templateName?: string;
  /** Language spoken, when the clinician declared it. Undefined means the model detected it. */
  encounterLanguage?: string;
  /** Language the note is written in, which need not match the language spoken. */
  noteLanguage?: string;
  /** Set when the note was approved. Clinical columns cannot change after this. */
  signedAt?: Date;
  signedBy?: string;
  contentHash?: string;
  /** Optimistic concurrency token. Updates must predicate on this version. */
  version?: number;
}

export interface Patient {
  id: string;
  firstName: string;
  lastName: string;
  /** Optional clinic/MRN/chart reference for consultation-first V1. */
  externalReference?: string;
  dateOfBirth?: Date;
  gender?: string;
  phone?: string;
  email?: string;
  address?: string;
  allergies: string[];
  medicalHistory: string[];
  currentMedications: string[];
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  createdAt: Date;
  updatedAt: Date;
  archivedAt?: Date;
  archiveReason?: string;
  legalHold?: boolean;
  /** Calendar date (local midnight) the chart must be kept until. */
  retentionUntil?: Date;
  /** Storage key of the chart photo (patients.photo_url), not a URL. */
  photoUrl?: string;
  /** Provincial health card number, normalized (no spaces). */
  healthCardNumber?: string;
  usState?: string;
  usZip?: string;
  /** Province that issued the card, e.g. 'ON'. */
  healthCardProvince?: string;
}

export interface Prescription {
  id: string;
  patientId?: string;
  patientName: string;
  medicationName: string;
  dosage: string;
  frequency: string;
  duration?: string;
  quantity?: number;
  refills: number;
  refillsRemaining?: number;
  instructions?: string;
  warnings: string[];
  expirationDate?: Date;
  lastRefillDate?: Date;
  status?: 'active' | 'expired' | 'needs-refill' | 'discontinued';
  createdAt: Date;
}

export interface Appointment {
  id: string;
  patientId?: string;
  patientName: string;
  appointmentType: 'new-patient' | 'follow-up' | 'urgent' | 'telehealth' | 'phone' | 'annual-physical';
  scheduledAt: Date;
  durationMinutes: number;
  status:
    | 'scheduled'
    | 'confirmed'
    | 'checked-in'
    | 'in-room'
    | 'with-provider'
    | 'checkout'
    | 'completed'
    | 'cancelled'
    | 'no-show';
  notes?: string;
  calendarColor?: string;
  isRecurring?: boolean;
  recurrencePattern?: 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'annual';
  recurrenceEndDate?: Date;
  parentAppointmentId?: string;
  overlapOverride?: boolean;
  checkInStatus?: string;
  checkedInAt?: Date;
  lastEventReason?: string;
  /** The newest non-rejected note filed for this visit. Absent when none is filed. */
  documentingNoteId?: string;
  /** A video visit's meeting link, as pasted from the clinic's video platform. */
  callLink?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface NoteTemplate {
  id: string;
  name: string;
  templateType: 'general' | 'annual-physical' | 'acute-visit' | 'follow-up' | 'telehealth';
  subjective?: string;
  objective?: string;
  assessment?: string;
  plan?: string;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
  sections?: TemplateSection[];
}

export interface LabResult {
  id: string;
  patientId?: string;
  patientName: string;
  testName: string;
  testCategory?: string;
  value?: number;
  unit?: string;
  referenceRange?: string;
  isAbnormal: boolean;
  testDate: Date;
  notes?: string;
  physicianNotes?: string;
  releasedToPatient: boolean;
  releasedAt?: Date;
  createdAt: Date;
}

export interface Vitals {
  id: string;
  patientId?: string;
  patientName: string;
  bloodPressureSystolic?: number;
  bloodPressureDiastolic?: number;
  heartRate?: number;
  temperature?: number;
  weight?: number;
  height?: number;
  oxygenSaturation?: number;
  respiratoryRate?: number;
  recordedAt: Date;
  measurementSource?: 'manual' | 'device' | 'imported';
  criticalWarningAcknowledged?: boolean;
  notes?: string;
  supersedesId?: string;
  correctionReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface Task {
  /** Exact database token; do not round through Date before lifecycle writes. */
  updatedAtToken?: string;
  id: string;
  patientId?: string;
  patientName?: string;
  title: string;
  description?: string;
  taskType: 'follow-up' | 'callback' | 'lab-review' | 'refill' | 'referral' | 'general';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  status: 'pending' | 'in-progress' | 'completed' | 'cancelled';
  /**
   * A calendar date as 'YYYY-MM-DD', not a Date.
   *
   * `tasks.due_date` is a `date` column: it names a day, with no time and no
   * zone to be converted between. Parsing it with `new Date()` produces UTC
   * midnight, which is the previous evening everywhere in Canada, so every
   * due date rendered a day early — see formatDocumentCalendarDate in
   * clinicTime.ts, which exists because the same defect hit dates of birth.
   */
  dueDate?: string;
  completedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
  /** The note whose documented plan produced this task, when one did. */
  sourceNoteId?: string;
  /** The note version the task was justified by, for provenance. */
  sourceNoteVersion?: number;
  /** Whether a clinician typed this task or accepted a reviewed proposal. */
  origin?: 'manual' | 'note-review';
}

export interface PatientDocument {
  id: string;
  patientId?: string;
  patientName: string;
  fileName: string;
  filePath: string;
  fileType: string;
  fileSize: number;
  category: 'lab-report' | 'imaging' | 'referral' | 'consent' | 'insurance' | 'general';
  description?: string;
  uploadedAt: Date;
}

export interface Immunization {
  id: string;
  patientId?: string;
  patientName: string;
  vaccineName: string;
  vaccineCode?: string;
  doseNumber: number;
  administeredDate: Date;
  expirationDate?: Date;
  lotNumber?: string;
  manufacturer?: string;
  site?: 'left-arm' | 'right-arm' | 'left-thigh' | 'right-thigh' | 'other';
  route?: 'intramuscular' | 'subcutaneous' | 'intradermal' | 'oral' | 'intranasal';
  administeringProvider?: string;
  notes?: string;
  nextDoseDue?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface Problem {
  id: string;
  patientId?: string;
  patientName: string;
  problemName: string;
  icdCode?: string;
  status: 'active' | 'resolved' | 'inactive';
  severity?: 'mild' | 'moderate' | 'severe';
  onsetDate?: Date;
  resolutionDate?: Date;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface SdohScreening {
  id: string;
  patientId: string;
  physicianId?: string;
  screeningType: string;
  responses: Record<string, string | number | boolean>;
  totalScore?: number;
  riskLevel?: 'low' | 'moderate' | 'high';
  completedAt: Date;
  completedBy: 'patient' | 'staff' | 'provider';
  notes?: string;
  createdAt: Date;
}

export interface SdohFactor {
  id: string;
  patientId: string;
  factorType: string;
  severity: 'mild' | 'moderate' | 'severe';
  status: 'active' | 'resolved' | 'monitored';
  description?: string;
  zCode?: string;
  firstIdentifiedAt: Date;
  resolvedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface CommunityResource {
  id: string;
  name: string;
  category: string;
  description?: string;
  address?: string;
  city?: string;
  state?: string;
  zipCode?: string;
  phone?: string;
  website?: string;
  email?: string;
  eligibilityCriteria?: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface SdohReferral {
  id: string;
  patientId: string;
  resourceId?: string;
  factorType: string;
  status: 'pending' | 'contacted' | 'enrolled' | 'declined' | 'closed';
  referredBy?: string;
  notes?: string;
  contactDate?: Date;
  outcome?: string;
  createdAt: Date;
  updatedAt: Date;
}

export type ViewType =
  | 'dashboard' 
  | 'subscription'
  | 'chat' 
  | 'notes' 
  | 'note-detail' 
  | 'day-closeout' 
  | 'research'
  | 'patients' 
  | 'patient-detail' 
  | 'prescriptions' 
  | 'prescription-form'
  | 'appointments'
  | 'appointment-form'
  | 'appointment-calendar'
  | 'labs'
  | 'lab-form'
  | 'lab-orders'
  | 'calculators'
  | 'vitals'
  | 'vitals-form'
  | 'code-lookup'
  | 'drug-interactions'
  | 'referral-letter'
  | 'work-note'
  | 'settings'
  | 'security-settings'
  | 'tasks'
  | 'task-form'
  | 'documents'
  | 'immunizations'
  | 'immunization-form'
  | 'analytics'
  | 'audit-log'
  | 'templates'
  | 'waitlist'
  | 'portal-messages'
  | 'practice'
  | 'medication-favorites'
  | 'worklist'
  | 'care-gaps'
  | 'daily-schedule'
  | 'message-templates'
  | 'superbills'
  | 'risk-stratification'
  | 'voice-notes'
  | 'quality-measures'
  | 'patient-education'
  | 'prior-auth'
  | 'med-reconciliation'
  | 'disease-registry'
  | 'telehealth'
  | 'notifications'
  | 'reports'
  | 'claims'
  | 'data-export'
  | 'provider-messages'
  | 'patient-feedback'
  | 'consent-forms'
  | 'billing-dashboard'
  | 'staff-schedule'
  | 'compliance-tracker'
  | 'reminder-settings'
  | 'patient-insurance'
  | 'payer-management'
  | 'fee-schedules'
  | 'ohip-claims'
  | 'claims-management'
  | 'payment-posting'
  | 'eligibility-check'
  | 'edi-export'
  | 'batch-eligibility'
  | 'denial-analytics'
  | 'patient-statements'
  | 'ar-aging'
  | 'era-import'
  | 'appointment-reminders'
  | 'role-management'
  | 'growth-charts'
  | 'check-in-kiosk'
  | 'provider-productivity'
  | 'inventory'
  | 'form-builder'
  | 'form-drafting'
  | 'clinical-decision-support'
  | 'order-sets'
  | 'fhir-export'
  | 'referral-tracking'
  | 'claim-scrubber'
  | 'care-plans'
  | 'mips-dashboard'
  | 'incident-reports'
  | 'privacy-records'
  | 'payment-plans'
  | 'recall-management'
  | 'audit-analytics'
  | 'compliance-review'
  | 'medication-timeline'
  | 'disease-flowsheets'
  | 'auto-avs'
  | 'population-health'
  | 'demographics-analytics'
  | 'credentialing'
  | 'multi-location'
  | 'batch-print'
  | 'hl7-lab-interface'
  | 'ccda-import'
  | 'pdf-templates'
  | 'ai-observability'
  | 'break-glass'
  | 'denial-workqueue'
  | 'fhir-subscriptions'
  | 'client-observability'
  | 'letter-templates'
  | 'ocr-chart-import'
  | 'video-visit-room'
  | 'proms'
  | 'no-show-risk'
  | 'clinical-trials'
  | 'care-gap-outreach'
  | 'education-assignments'
  | 'vaccine-lots'
  | 'direct-messaging'
  | 'device-integrations'
  | 'pharmacogenomics'
  | 'revenue-dashboard'
  | 'patient-kiosk'
  | 'sdoh-screenings'
  | 'sdoh-resources'
  | 'behavioral-health'
  | 'bhm-caseload'
  | 'psych-consults'
  | 'rpm-dashboard'
  | 'evidence'
  | 'annual-exam'
  | 'econsults'
  | 'group-visits';
