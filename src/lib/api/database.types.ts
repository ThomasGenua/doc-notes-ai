export type ReadingEntry = { pmid: string; hash: string; title: string; starred: boolean; read: boolean };
export interface ResearchCollection {
  id: string;
  title: string;
  version: number;
  entries: ReadingEntry[];
  updated_at: string;
}

export type AiProcessingConsentKind = 'in-canada' | 'cross-border' | 'us-practice';
/** Standalone API projections: no clinical text is present in the staff queue. */
export type VisitAccountKind = 'claim' | 'eligibility' | 'invoice' | 'excluded';
export interface VisitAccountRow {
  patient: string;
  patientId: string;
  noteId?: string | null;
  appointmentId: string | null;
  day: string;
  kind?: VisitAccountKind;
  accountId: string | null;
  stage: string | null;
  reason: string | null;
  reference: string | null;
  local?: string | null;
  localRevision?:string|null;
  localItems?:OntarioItem[]|null;
  screen?: Array<{channel:'ohip'|'partner';code:string;total:number;rejected:number;reason:string|null;amount:number;percent:number;low:number;high:number}>;
  depositMatch?: {matched:boolean;movements:number;gain:number};
  firstReport?: {
    channel: 'ohip' | 'partner';
    status: 'pending' | 'paid' | 'adjusted' | 'rejected';
    paidCents: number | null;
  };
  serviceReview?: { snapshot: string; reviewed: number };
  missingServices?: Array<{ code: string; unitCents: number | null }>;
  unbilled?: boolean;
  shortCents?: number;
  rejectedServices?: number;
  carriedFee?:number|null;
  carriedPaid?:number|null;
  correction?:{code:string;reason:string;sample:number;success:number;change:'fee'|'diagnosis'|'quantity'|'rate'|'other'|null;estimate:number};
  feeAlert?:Array<{code:string;from:string|null;before:number;after:number|null}>;
  rejectedFee?:number|null;
  disposition?: string | null;
  revision: number;
  model?: string;
  amount: number;
  paid: number;
  reviewMs: number | null;
  age: number;
  flag?: 'documentation' | 'conflict' | 'rejected' | 'amended' | 'difference' | 'missing' | 'closed' | 'stalled' | 'pending';
  due?: string;
  ruleSource?: string;
  reportId?:string|null;reportPaid?:string|null;reportSubmitted?:string|null;reportAt?:string|null;reportRejected?:boolean|null;
  correctionDue?:string|null;
  daysLeft?:number|null;
  stamp?:string;
  caseVersion?:number|null;
  caseReason?:string|null;
  assignedTo?:string|null;
  openedAt?:string|null;
  seenAt?:string|null;
  closedAt?:string|null;
  recovered?:number;
}
export interface DenialSummary {
  code: string;
  total: number;
  rejected: number;
  reasons: Array<{code: string; count: number}>;
}
export interface ClinicBilling {
  reconciliation?:{name:string|null;offset:number;total:number;rows:{note:string;filing:'pending'|'verified'|'missing'|'disabled'|'restricted'|'changed';destination:'partner'|'changed'|'ohip'|'other'}[]};
  denials?: DenialSummary[];
  claimProtocol?: 'services-v2';
  feeBook:OntarioBook;
  paymentReminders: number;
  generated:OntarioBatch[];
  submitted:OntarioBatch[];
  provider:OntarioProvider|null;
  practiceId?:string;
  staff?:Array<{id:string;name:string}>;
  practice: string;
  partner?: string;
  statusUpdates?: boolean;
  direct: boolean;
  items: VisitAccountRow[];
  scheduled: VisitAccountRow[];
  more: boolean;
}
export interface PartnerReceiptPreview {
  snapshot: string;
  changes: number;
  delta: number;
  items: Array<{
    id: string;
    patient: string;
    day: string;
    amount: number;
    stage: string;
    revision: number;
    paid: number;
    incoming: string;
    incomingRevision: number;
    reference: string;
    balance: number;
    reason: string;
    replay: boolean;
    correctionDue: string | null;
    services?: Array<{ position: number; code: string; status: string; paidCents: number; reason: string }>;
  }>;
}
export interface AccountReview {
  hash: string;
  patient: string;
  dob: string | null;
  day: string;
  packet: Record<string, unknown>;
  issues: string[];
  checklist: string[];
  note: string | null;
  ruleSource?: string;
  partner?: string;
  prior: string | null;
}
export interface EvidenceAssessment {
  decisionId: string;
  version: number;
  applicability: string;
  limitations: string;
  disposition: 'revisit' | 'unchanged' | 'uncertain';
}
export interface ClinicalImpact {
  corrections: {
    note: string;
    addendum: string;
    amended: string;
    created: string;
    artifact: string;
    category: 'letter' | 'referral' | 'handoff' | 'instructions' | 'packet' | 'claim' | 'partner';
    outcome: 'addressed' | 'unaffected' | null;
  }[];
  medication: {
    name: string;
    dosage: string | null;
    frequency: string | null;
    status: string | null;
    at: string;
  }[];
  symptoms: { name: string; score: number; at: string }[];
  partial: boolean;
}
export interface SupportingSources {
  stamp: string;
  notes: { id: string; at: string; body: string; additions: { at: string; body: string }[] }[];
}
export interface ChartReview {
  decisions: {
    id: string;
    version: number;
    title: string;
    state: string;
    due: string | null;
    choice: string | null;
    criteria: string | null;
    at: string;
  }[];
  assessments: {
    pmid: string;
    publication: string;
    decision: string;
    applicability: string;
    limitations: string;
    disposition: EvidenceAssessment['disposition'];
    at: string;
    changed: boolean;
  }[];
  visits: { id: string; at: string; label: string | null; diagnosis: string | null; addenda: number }[];
  total: number;
  partial: boolean;
  medicationChanges?:Array<{id:string;prior:string;name:string;at:string;earlier:string;dosage:string;frequency:string;status:string;dose:string;freq:string;previous:string}>;
  labs: {
    id?:string;original?:string;flags?:number;
    name: string;
    unit: string;
    latest: string;
    baseline: string;
    firstDay: string;
    lastDay: string;
    flagged: boolean | null;
    samples: number;
  }[];
  updates: {
    priorDecisions?:string[];
    id: string;
    generation: string;
    name: string;
    title: string;
    kind: string;
    at: string;
    pmid: string;
    notices: string[];
  }[];
}
export interface ClinicalWorkload {
  signed: number;
  measured: number;
  totalMs: number;
  afterHours: number;
  zone: string;
  overdue: number;
  unsigned: number;
  partial: boolean;
  referrals: {
    specialty: string | null;
    destination: string | null;
    requirements?:string[]|null;verified?:string|null;
    sent: number;
    returned: number;
    outstanding: number;
    oldest: string | null;
    median: number | null;
    unreviewed: number;
  }[];
}
export type VisitCheck={id:string;questions:string;replies:number|null;snapshot:string;scheduled:string;patientId:string;name:string;state:'pending'|'sent'|'blocked';due:string|null;reply:string|null;replyId:string|null;urgent:boolean;overdue:boolean};
export type DeskContactOutcome = 'reached' | 'no_answer' | 'needs_clinician';
export type DeskContact = {
  id: string;
  name: string;
  dob: string | null;
  phone: string | null;
  at: string;
  channel: 'email' | 'sms';
  due: string;
  overdue: boolean;
  backup: boolean;
  snapshot: string;
};
export type DeskContactPage = { items: DeskContact[]; offset: number; more: boolean };
type DeliveryHandoff = {
  practice: string;
  primary: string;
  backup: string | null;
  active: 'primary' | 'backup' | null;
  outcome: DeskContactOutcome | null;
  reporter: string | null;
  reportedAt: string | null;
};
export type DeliveryDecision = 'retry' | 'reached' | 'unnecessary' | 'reopen';
export type ContactAttempt = {
  handoff: DeliveryHandoff | null;
  sourcePractice: string | null;
  id: string;
  name: string;
  patientId: string;
  at: string;
  kind: 'visit-reminder' | 'portal-message' | 'follow-up' | 'visit' | 'opening' | 'followup';
  channel: 'sms' | 'email';
  state: string;
  delivery: 'delivered' | 'failed' | 'bounced' | 'delayed' | 'unverified' | 'suppressed';
  revision: number;
  snapshot: string;
  decision: DeliveryDecision | null;
  due: string | null;
  overdue: boolean;
  history: Array<{
    revision: number;
    delivery: 'failed' | 'bounced';
    decision: DeliveryDecision;
    primary: string | null;
    backup: string | null;
    reporter: string | null;
    outcome: DeskContactOutcome | null;
    reportedAt: string | null;
    due: string | null;
    at: string;
  }>;
};
export interface DeliveryPage {
  staff: Array<{ practiceId: string; practice: string; name: string; token: string }>;
  desk: number;
  items: ContactAttempt[];
  today: string;
  latest: string;
  total: number;
  pending: number;
  overdue: number;
  offset: number;
  more: boolean;
}
export type CheckRecipient={patient:{first_name:string;last_name:string;date_of_birth:string|null};accounts:{id:string;email:string}[];snapshot:string;subject:string;footer:string};
export interface ContinuityItem {
  priority?:number;
  kind: 'message' | 'referral' | 'lab' | 'prescription' | 'document' | 'research';
  patientId: string;
  patient: string;
  sourceId: string;
  label: string | null;
  at: string;
  detail: string | null;
}
export interface ClinicProgram {
  id:string;approved_at:string;
  settings:{name:string;draft:string;kind:'lab'|'vaccine'|'insurance'|'fax'|'referral'|'letter';reference:string;dueDays:number;
    match?:string;minAge?:number;maxAge?:number;includeMissing?:boolean;interval?:number};
}
export interface ClinicAlert {
 owner:string; name:string;mine:boolean;covered:boolean;kind:'abnormal'|'result'|'referral'|'expected'|'task';
 count:number;oldest:string|null;fingerprint:string;seen:string|null;
}
export interface ClinicMetric {
 name:string;mine:boolean;sharing:boolean; signed:number;assisted:number;
 outstanding:number;saved:number|null;samples:number;recovered:string|null;
 measured?:number; reviewedMinutes?:number|null; editsMeasured?:number; edited?:number;
 unbilled?:number|null; localRecovery?:string|null;
}
export type PersonalWeek = {
  from: string;
  through: string;
  signed: number;
  assisted: number;
  timed: number;
  reviewMinutes: number | null;
  outstanding: number;
  unbilled: number | null;
};
export interface ClinicOutcomes {
 personalWeeks?: PersonalWeek[];
 clinic:{id:string;name:string;role:string;country?:string;subdivision?:string|null}|null;
 alerts?:ClinicAlert[];
 metrics?:ClinicMetric[];
 huddle?:{lateCalls?:number|null;completed?:number;missed?:number;cancelled?:number;day:string;sharing:boolean;clinicians:number;visits:number;overlaps:number;overdue:number;bookings:number;unconfirmed:number;unsigned:number};
}
export type ReferralOutcome = 'no_answer' | 'waiting' | 'information_requested' | 'escalated';
export interface ReferralQueue {
  today: string;
  latest: string;
  total: number;
  offset: number;
  overdue: number;
  items: Array<{
    patientId: string;
    id: string;
    name: string;
    specialist: string;
    specialty: string | null;
    urgency: string;
    created: string;
    sent: string | null;
    receipt: string | null;
    booked: string | null;
    received: string | null;
    document: string | null;
    deadline: string;
    due: string;
    next: string | null;
    exception: string | null;
    stage: 'review' | 'exception' | 'report' | 'booked' | 'booking' | 'receipt' | 'send';
    revision: number;
    history: Array<{ revision: number; outcome: ReferralOutcome; next: string; at: string }>;
    snapshot: string;
  }>;
}

export interface ReferralDocuments {
  offset: number;
  more: boolean;
  items: Array<{ id: string; label: string; day: string }>;
}
export interface ReferralReport {
  patient: { first_name: string; last_name: string; date_of_birth: string | null };
  title: string;
  content: string;
  uploaded: string;
  linked: boolean;
  canAcknowledge: boolean;
  proof: string;
}

export type ResultCheckStage = 'changed' | 'untracked' | 'received' | 'reviewed' | 'communicated' | 'follow_up';
export interface ResultCheckPage {
  today: string;
  checked: string;
  offset: number;
  counts: Partial<Record<ResultCheckStage, number>>;
  items: Array<{
    id: string;
    patientId: string;
    name: string;
    dob: string | null;
    title: string;
    kind: 'lab' | 'document';
    day: string;
    stamp: string | null;
    flagged: boolean;
    stage: ResultCheckStage;
    lastAction: string | null;
    due: string | null;
    overdue: boolean;
  }>;
}
export interface LabComparison {
  day: string;
  value: string | null;
  unit: string | null;
  range: string | null;
  previous: string | null;
  previousValue: string | null;
  previousRange: string | null;
  previousFlagged: boolean | null;
  delta: string | null;
  ambiguous: boolean;
}

export interface MeasurementWindow {
  day: string;
  start: string;
  through: string;
  label: string;
  partial: boolean;
  moreEvents: boolean;
  events: Array<{ id: string; day: string; kind: 'prescription' | 'note' | 'expected'; label: string }>;
  series: Array<{
    name: string;
    unit: string | null;
    delta: string | null;
    points: Array<{
      id: string;
      day: string;
      offset: number;
      value: string;
      flagged: boolean | null;
      tracked?: boolean;
      range: string | null;
    }>;
  }>;
}

export type ServiceDecision = 'included' | 'unsupported' | 'inapplicable';
export interface ServiceEvidence {
  patient: string;
  day: string;
  source: string;
  matches: Array<{
    code: string;
    description: string;
    quote: string;
    unitCents: number | null;
    requirements: string[];
    decision: ServiceDecision | null;
    revision: number;
  }>;
}

export interface ContinuityTimeline {
  identity?:string;
  brief?:{anchor:{id:string;at:string}|null;partial:boolean;items:Array<{
    kind:string;id:string;label:string;at:string;due:string|null;pending:boolean;noteId:string|null;stamp:string;
  }>};
  patient: { first_name:string;last_name:string;date_of_birth:string|null };
  history: { id:string;label:string;kind:string;day:string }[];
  labs: {id:string;name:string;value:string;unit:string|null;day:string;prior:string|null;priorDay:string|null;flagged:boolean;range:string|null}[];
  watches: {generation:string;name:string;linked:boolean;state:string}[];
  limited: boolean;
}
export type FhirFilingStatus =
  | { enabled: false }
  | {
      enabled: true;
      name: string;
      records: {
        id: string;
        remoteId: string | null;
        verifiedAt: string | null;
        matchesCurrent: boolean;
      }[];
    };

export interface FhirFilingPreview {
  reviewHash: string;
  earlierCopy?: boolean;
  patient: string;
  birthDate: string;
  day: string;
  destination: string;
  text: string;
}

export interface LicensedArticle {
  id: string;
  title: string;
  citation: string;
  url: string;
  version: string;
  publisher: string;
  licensedThrough: string;
  body: string;
}

export interface LicensedReview {
  collections: string[];
  results: {
    question: string;
    articles: (Omit<LicensedArticle, 'body'> & { passage: string; modelAllowed: boolean })[];
  }[];
}

export interface CommunityTemplate {
  id: string;
  name: string;
  version: number;
  headings: string[];
  instructions: string[];
  specialty: string;
  region: import('../workspaceRegion').ResourceRegion;
  state: 'pending' | 'published' | 'withdrawn' | 'declined';
}

export interface LearningClaim {
  id: string;
  state: 'requested' | 'issued' | 'revoked';
  packet: {
    partner: string;
    program: string;
    creditSystem: string;
    packetHash: string;
    directSubmission?: boolean;
  };
  certificate: string | null;
  certificateUrl?: string | null;
  issuedOn?: string;
  credits: number | null;
  signedReceipt: string | null;
}

export type PaperworkKind = 'gp_letter' | 'patient_take_home' | 'work_note';
export interface PaperworkPreview {
  noteId:string; patientId:string; patientName:string; visitType:string; sourceHash:string; defaultsVersion:number;
  selected:PaperworkKind[]; hasAddenda:boolean; addenda:{at:string;body:string}[]; signedText:string;
  items:{kind:PaperworkKind;title:string;content:string;existing:boolean;stale:boolean}[];
}
export interface PreparedPaperwork {noteId:string; patientId:string; created:PaperworkKind[]; kept:PaperworkKind[]}
export interface MorningFact {kind:'document'|'booking'|'expected'|'prescription'|'lab'|'task'|'referral';id:string;label:string;state:string;date:string;bookedFor:string|null;hash:string}
export interface MorningVisit {appointmentId:string;patientId:string|null;name:string;scheduledAt:string;comparison:string|null;status:'unlinked'|'withheld'|'no-prior'|'available';facts:MorningFact[]}
export interface MorningCursor {day:string;at:string;id:string}
export interface MorningPage {day:string;checkedAt:string;items:MorningVisit[];next:MorningCursor|null}
export type BookingProgress = 'requested' | 'booked' | 'rebook' | 'withdrawn';
export interface ExpectedNoteContext {patient:{id:string;first_name:string;last_name:string;date_of_birth:string|null;identityHash:string};items:{id:string;title:string;expectedOn:string;state:string}[]}
export interface SavedScribePhrase {id:string;shortcut:string;body:string;version:number;spokenTrigger?:string|null}
export type BookingCallOutcome='no_answer'|'voicemail'|'callback_requested'|'declined';
export interface BookingCallback {sequence:number;bookingRevision:number;actorName:string;calledAt:string;recordedAt:string;outcome:BookingCallOutcome;nextDay:string|null;ownerName:string|null}
export type RoutineWindow='next_week'|'next_seven'|'overdue';
export type RoutineFilter='no_next'|'due_calls'|'outstanding'|'declined';
export interface ClinicBookingRoutine {id:string;name:string;window:RoutineWindow;filter:RoutineFilter;version:number;canEdit:boolean;lastRun:string|null}
export interface BookingRoutineResult {runId:string;first:boolean;left:number;items:{id:string;noteId:string;patientName:string;due:string;owner:string|null;ownerId:string|null;nextDay:string|null;outcome:BookingCallOutcome|null;change:'new'|'changed'|'same'}[]}
export interface BookingIssueReview {sequence:number;addressed:boolean;recordedAt:string}
export interface PromiseCandidate {noteId:string;patientId:string;patientName:string;version:number;key:string;quote:string}
export type PromiseDisposition='create'|'link'|'elsewhere'|'dismiss';
export type ClinicDialAttempt={requestedAt:string;state:'reserved'|'desk_requested'|'bridge_requested'|'unknown'|'failed'};
export type ResultDialScope={patientId:string;id:string;sourceHash:string};
export type ClinicDialPreview={enabled:false}|{enabled:true;name:string;birthDate:string;number:string;from:string;contactHash:string};
export interface ClinicProtocolSource {id:string;name:string;version:number;body:string;revision:string;url:string;published:string;reviewBy:string;province:string;owner:string}
export interface VisitBookingStatus { id:string; fromDay:string; throughDay:string; state:BookingProgress; scheduledAt:string|null; appointmentStatus:string|null;revision:number;lastCallback:BookingCallback|null;issueReview:BookingIssueReview|null }
export interface DeskBookingRequest { id:string; patientId:string; patientName:string; fromDay:string; throughDay:string; revision:number; state:'requested'|'rebook';lastCallback:BookingCallback|null }
export interface CoverageWorksheetSnapshot {
  fields:import('../coveragePaperwork').CoverageFields; effective:string; productKey:string; sources:{id:string;hash:string}[]; preview:string|null; previousPreview:string|null;
}
export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

// Read projections returned by the research workflow. The private watch tables
// deliberately do not belong to Database.public.Tables or the generic /data API.
export type ResearchWatchStatus = {generation:string;query:string;start_day:string;checked_through:string|null;state:'active'|'retrying'|'too_broad'}
// Private workflow tables are not exposed by the generic /data API.
export type GuidanceTopicTally = {topic:string;total:number;mine:boolean}
export type ClinicEditorialBoard={canStart:boolean;items:{topic:string;prioritized:boolean;due:string|null}[]}
export type EapFollowup = {din:string;product:string;status:'preparing'|'submitted'|'information'|'approved'|'not-approved';nextAction:string;recordedOn:string|null;externalRef:string;letterId:string|null;quote:string;expiresOn:string|null;renewOn:string|null}
export type ProtocolSourceSnapshot = {hash:string;title:string;date:string;journal:string;notices:string[];types:string[];authorsHash:string;abstractHash:string}
export type TrackedProtocol = {id:string;name:string;version:number;hash:string;current:boolean}
export type ProtocolSourceLink = {id:string;pmid:string;baseline:ProtocolSourceSnapshot;latest:ProtocolSourceSnapshot;checked_at:string;retrying:boolean}
export type ProtocolReviewTask = {id:string;protocol_id:string;name:string;version:number;protocol_hash:string;owner_id:string;revision:number;created_at:string;updated_at:string;reviewed_at:string|null;changes:Record<string,{cited:ProtocolSourceSnapshot;from:ProtocolSourceSnapshot;to:ProtocolSourceSnapshot;intermediate?:ProtocolSourceSnapshot}>}
export type ResearchWatchUpdate = {generation?:string;id:string;pmid:string;kind:'new'|'notice';title:string;notices:string[];detected_at:string;read_at:string|null;question_name:string;query:string}

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      ai_outputs: {
        Row: {
          accepted: boolean | null
          completion_tokens: number | null
          created_at: string
          error_message: string | null
          function_name: string
          id: string
          input_hash: string | null
          input_summary: string | null
          latency_ms: number | null
          model: string | null
          output: Json | null
          patient_id: string | null
          prompt_tokens: number | null
          reviewed_at: string | null
          status: string
          total_tokens: number | null
          user_id: string
        }
        Insert: {
          accepted?: boolean | null
          completion_tokens?: number | null
          created_at?: string
          error_message?: string | null
          function_name: string
          id?: string
          input_hash?: string | null
          input_summary?: string | null
          latency_ms?: number | null
          model?: string | null
          output?: Json | null
          patient_id?: string | null
          prompt_tokens?: number | null
          reviewed_at?: string | null
          status?: string
          total_tokens?: number | null
          user_id: string
        }
        Update: {
          accepted?: boolean | null
          completion_tokens?: number | null
          created_at?: string
          error_message?: string | null
          function_name?: string
          id?: string
          input_hash?: string | null
          input_summary?: string | null
          latency_ms?: number | null
          model?: string | null
          output?: Json | null
          patient_id?: string | null
          prompt_tokens?: number | null
          reviewed_at?: string | null
          status?: string
          total_tokens?: number | null
          user_id?: string
        }
        Relationships: []
      }
      appointment_events: {
        Row: {
          appointment_id: string
          created_at: string
          event_type: string
          from_scheduled_at: string | null
          from_status: string | null
          id: string
          physician_id: string
          reason: string | null
          to_scheduled_at: string | null
          to_status: string | null
        }
        Insert: {
          appointment_id: string
          created_at?: string
          event_type: string
          from_scheduled_at?: string | null
          from_status?: string | null
          id?: string
          physician_id: string
          reason?: string | null
          to_scheduled_at?: string | null
          to_status?: string | null
        }
        Update: {
          appointment_id?: string
          created_at?: string
          event_type?: string
          from_scheduled_at?: string | null
          from_status?: string | null
          id?: string
          physician_id?: string
          reason?: string | null
          to_scheduled_at?: string | null
          to_status?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "appointment_events_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
        ]
      }
      appointment_reminders: {
        Row: {
          appointment_id: string | null
          channel: string
          created_at: string
          error_message: string | null
          id: string
          patient_email: string | null
          patient_id: string | null
          patient_name: string
          patient_phone: string | null
          physician_id: string
          scheduled_for: string
          sent_at: string | null
          status: string
        }
        Insert: {
          appointment_id?: string | null
          channel?: string
          created_at?: string
          error_message?: string | null
          id?: string
          patient_email?: string | null
          patient_id?: string | null
          patient_name: string
          patient_phone?: string | null
          physician_id: string
          scheduled_for: string
          sent_at?: string | null
          status?: string
        }
        Update: {
          appointment_id?: string | null
          channel?: string
          created_at?: string
          error_message?: string | null
          id?: string
          patient_email?: string | null
          patient_id?: string | null
          patient_name?: string
          patient_phone?: string | null
          physician_id?: string
          scheduled_for?: string
          sent_at?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "appointment_reminders_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
        ]
      }
      appointment_waitlist: {
        Row: {
          appointment_type: string | null
          created_at: string | null
          id: string
          notes: string | null
          patient_id: string | null
          patient_name: string
          physician_id: string
          preferred_date_end: string | null
          preferred_date_start: string | null
          preferred_time: string | null
          status: string | null
          updated_at: string | null
        }
        Insert: {
          appointment_type?: string | null
          created_at?: string | null
          id?: string
          notes?: string | null
          patient_id?: string | null
          patient_name: string
          physician_id: string
          preferred_date_end?: string | null
          preferred_date_start?: string | null
          preferred_time?: string | null
          status?: string | null
          updated_at?: string | null
        }
        Update: {
          appointment_type?: string | null
          created_at?: string | null
          id?: string
          notes?: string | null
          patient_id?: string | null
          patient_name?: string
          physician_id?: string
          preferred_date_end?: string | null
          preferred_date_start?: string | null
          preferred_time?: string | null
          status?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "appointment_waitlist_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      appointments: {
        Row: {
          appointment_type: string
          calendar_color: string
          call_link: string | null
          check_in_status: string | null
          checked_in_at: string | null
          created_at: string
          documenting_note_id: string | null
          duration_minutes: number
          id: string
          import_payload: Json | null
          import_source_id: string | null
          is_recurring: boolean | null
          last_event_reason: string | null
          notes: string | null
          overlap_override: boolean
          parent_appointment_id: string | null
          patient_id: string | null
          patient_name: string
          physician_id: string
          recurrence_end_date: string | null
          recurrence_pattern: string | null
          scheduled_at: string
          status: string
          updated_at: string
        }
        Insert: {
          appointment_type?: string
          calendar_color?: string
          call_link?: string | null
          check_in_status?: string | null
          checked_in_at?: string | null
          created_at?: string
          documenting_note_id?: string | null
          duration_minutes?: number
          id?: string
          import_payload?: Json | null
          import_source_id?: string | null
          is_recurring?: boolean | null
          last_event_reason?: string | null
          notes?: string | null
          overlap_override?: boolean
          parent_appointment_id?: string | null
          patient_id?: string | null
          patient_name: string
          physician_id: string
          recurrence_end_date?: string | null
          recurrence_pattern?: string | null
          scheduled_at: string
          status?: string
          updated_at?: string
        }
        Update: {
          appointment_type?: string
          calendar_color?: string
          call_link?: string | null
          check_in_status?: string | null
          checked_in_at?: string | null
          created_at?: string
          documenting_note_id?: string | null
          duration_minutes?: number
          id?: string
          import_payload?: Json | null
          import_source_id?: string | null
          is_recurring?: boolean | null
          last_event_reason?: string | null
          notes?: string | null
          overlap_override?: boolean
          parent_appointment_id?: string | null
          patient_id?: string | null
          patient_name?: string
          physician_id?: string
          recurrence_end_date?: string | null
          recurrence_pattern?: string | null
          scheduled_at?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "appointments_documenting_note_id_fkey"
            columns: ["documenting_note_id"]
            isOneToOne: false
            referencedRelation: "patient_notes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointments_parent_appointment_id_fkey"
            columns: ["parent_appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointments_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_chain_rebaselines: {
        Row: {
          applied_at: string
          broken_links_before: number
          forked_rows_before: number
          id: string
          migration: string
          reason: string
          rows_ordered_by_fallback: number
          rows_rehashed: number
          streams_affected: Json
          streams_rehashed: number
        }
        Insert: {
          applied_at?: string
          broken_links_before: number
          forked_rows_before: number
          id?: string
          migration: string
          reason: string
          rows_ordered_by_fallback?: number
          rows_rehashed: number
          streams_affected?: Json
          streams_rehashed: number
        }
        Update: {
          applied_at?: string
          broken_links_before?: number
          forked_rows_before?: number
          id?: string
          migration?: string
          reason?: string
          rows_ordered_by_fallback?: number
          rows_rehashed?: number
          streams_affected?: Json
          streams_rehashed?: number
        }
        Relationships: []
      }
      audit_log_reviews: {
        Row: {
          audit_log_id: string
          created_at: string
          id: string
          note: string | null
          reviewed_at: string
          reviewer_id: string
          status: string
          updated_at: string
        }
        Insert: {
          audit_log_id: string
          created_at?: string
          id?: string
          note?: string | null
          reviewed_at?: string
          reviewer_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          audit_log_id?: string
          created_at?: string
          id?: string
          note?: string | null
          reviewed_at?: string
          reviewer_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      audit_logs: {
        Row: {
          action: string
          actor_id: string | null
          created_at: string
          id: string
          new_values: Json | null
          old_values: Json | null
          patient_id: string | null
          patient_name: string | null
          physician_id: string
          prev_hash: string | null
          record_id: string | null
          row_hash: string | null
          seq: number
          table_name: string
        }
        Insert: {
          action: string
          actor_id?: string | null
          created_at?: string
          id?: string
          new_values?: Json | null
          old_values?: Json | null
          patient_id?: string | null
          patient_name?: string | null
          physician_id: string
          prev_hash?: string | null
          record_id?: string | null
          row_hash?: string | null
          seq: number
          table_name: string
        }
        Update: {
          action?: string
          actor_id?: string | null
          created_at?: string
          id?: string
          new_values?: Json | null
          old_values?: Json | null
          patient_id?: string | null
          patient_name?: string | null
          physician_id?: string
          prev_hash?: string | null
          record_id?: string | null
          row_hash?: string | null
          seq?: number
          table_name?: string
        }
        Relationships: []
      }
      behavioral_screenings: {
        Row: {
          completed_at: string | null
          completed_by: string | null
          created_at: string | null
          id: string
          notes: string | null
          patient_id: string
          physician_id: string | null
          responses: Json
          screening_type: string
          severity: string
          status: string
          total_score: number
        }
        Insert: {
          completed_at?: string | null
          completed_by?: string | null
          created_at?: string | null
          id?: string
          notes?: string | null
          patient_id: string
          physician_id?: string | null
          responses?: Json
          screening_type: string
          severity?: string
          status?: string
          total_score: number
        }
        Update: {
          completed_at?: string | null
          completed_by?: string | null
          created_at?: string | null
          id?: string
          notes?: string | null
          patient_id?: string
          physician_id?: string | null
          responses?: Json
          screening_type?: string
          severity?: string
          status?: string
          total_score?: number
        }
        Relationships: [
          {
            foreignKeyName: "behavioral_screenings_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "behavioral_screenings_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      bhm_caseload: {
        Row: {
          care_manager_id: string | null
          created_at: string | null
          enrollment_date: string | null
          id: string
          last_contact_date: string | null
          next_contact_due: string | null
          patient_id: string
          physician_id: string | null
          primary_condition: string
          psychiatric_consult_needed: boolean | null
          status: string
          total_contact_minutes: number | null
          updated_at: string | null
        }
        Insert: {
          care_manager_id?: string | null
          created_at?: string | null
          enrollment_date?: string | null
          id?: string
          last_contact_date?: string | null
          next_contact_due?: string | null
          patient_id: string
          physician_id?: string | null
          primary_condition: string
          psychiatric_consult_needed?: boolean | null
          status?: string
          total_contact_minutes?: number | null
          updated_at?: string | null
        }
        Update: {
          care_manager_id?: string | null
          created_at?: string | null
          enrollment_date?: string | null
          id?: string
          last_contact_date?: string | null
          next_contact_due?: string | null
          patient_id?: string
          physician_id?: string | null
          primary_condition?: string
          psychiatric_consult_needed?: boolean | null
          status?: string
          total_contact_minutes?: number | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "bhm_caseload_care_manager_id_fkey"
            columns: ["care_manager_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bhm_caseload_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bhm_caseload_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      break_glass_access: {
        Row: {
          created_at: string
          expires_at: string
          id: string
          patient_id: string
          physician_id: string
          reason: string
        }
        Insert: {
          created_at?: string
          expires_at?: string
          id?: string
          patient_id: string
          physician_id: string
          reason: string
        }
        Update: {
          created_at?: string
          expires_at?: string
          id?: string
          patient_id?: string
          physician_id?: string
          reason?: string
        }
        Relationships: []
      }
      care_gaps: {
        Row: {
          created_at: string
          description: string
          due_date: string | null
          gap_type: string
          id: string
          last_completed: string | null
          patient_id: string | null
          patient_name: string
          physician_id: string
          priority: string
          status: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          description: string
          due_date?: string | null
          gap_type: string
          id?: string
          last_completed?: string | null
          patient_id?: string | null
          patient_name: string
          physician_id: string
          priority?: string
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string
          due_date?: string | null
          gap_type?: string
          id?: string
          last_completed?: string | null
          patient_id?: string | null
          patient_name?: string
          physician_id?: string
          priority?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "care_gaps_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      care_plans: {
        Row: {
          created_at: string
          diagnosis: string | null
          goals: Json
          icd_code: string | null
          id: string
          interventions: Json
          notes: string | null
          patient_id: string | null
          patient_name: string
          physician_id: string
          start_date: string | null
          status: string | null
          target_date: string | null
          title: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          diagnosis?: string | null
          goals?: Json
          icd_code?: string | null
          id?: string
          interventions?: Json
          notes?: string | null
          patient_id?: string | null
          patient_name: string
          physician_id: string
          start_date?: string | null
          status?: string | null
          target_date?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          diagnosis?: string | null
          goals?: Json
          icd_code?: string | null
          id?: string
          interventions?: Json
          notes?: string | null
          patient_id?: string | null
          patient_name?: string
          physician_id?: string
          start_date?: string | null
          status?: string | null
          target_date?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      cds_rule_fires: {
        Row: {
          created_at: string
          dismissed_at: string | null
          dismissed_by: string | null
          dismissed_reason: string | null
          encounter_id: string | null
          fired_at: string
          id: string
          patient_id: string | null
          physician_id: string
          rule_id: string
          rule_title: string | null
          severity: string | null
          status: string
        }
        Insert: {
          created_at?: string
          dismissed_at?: string | null
          dismissed_by?: string | null
          dismissed_reason?: string | null
          encounter_id?: string | null
          fired_at?: string
          id?: string
          patient_id?: string | null
          physician_id: string
          rule_id: string
          rule_title?: string | null
          severity?: string | null
          status?: string
        }
        Update: {
          created_at?: string
          dismissed_at?: string | null
          dismissed_by?: string | null
          dismissed_reason?: string | null
          encounter_id?: string | null
          fired_at?: string
          id?: string
          patient_id?: string | null
          physician_id?: string
          rule_id?: string
          rule_title?: string | null
          severity?: string | null
          status?: string
        }
        Relationships: []
      }
      chat_conversations: {
        Row: {
          created_at: string
          id: string
          physician_id: string
          title: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          physician_id: string
          title?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          physician_id?: string
          title?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "chat_conversations_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      chat_messages: {
        Row: {
          content: string
          conversation_id: string
          created_at: string
          id: string
          role: string
        }
        Insert: {
          content: string
          conversation_id: string
          created_at?: string
          id?: string
          role: string
        }
        Update: {
          content?: string
          conversation_id?: string
          created_at?: string
          id?: string
          role?: string
        }
        Relationships: [
          {
            foreignKeyName: "chat_messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "chat_conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      claim_payments: {
        Row: {
          adjustment_reason: string | null
          amount: number
          check_number: string | null
          claim_id: string
          created_at: string
          eft_number: string | null
          id: string
          notes: string | null
          payment_date: string
          payment_type: string
          physician_id: string
        }
        Insert: {
          adjustment_reason?: string | null
          amount: number
          check_number?: string | null
          claim_id: string
          created_at?: string
          eft_number?: string | null
          id?: string
          notes?: string | null
          payment_date: string
          payment_type: string
          physician_id: string
        }
        Update: {
          adjustment_reason?: string | null
          amount?: number
          check_number?: string | null
          claim_id?: string
          created_at?: string
          eft_number?: string | null
          id?: string
          notes?: string | null
          payment_date?: string
          payment_type?: string
          physician_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "claim_payments_claim_id_fkey"
            columns: ["claim_id"]
            isOneToOne: false
            referencedRelation: "claims"
            referencedColumns: ["id"]
          },
        ]
      }
      claim_scrub_results: {
        Row: {
          claim_id: string
          created_at: string
          id: string
          issues: Json
          passed: boolean
          physician_id: string
          scrubbed_at: string
          severity: string
        }
        Insert: {
          claim_id: string
          created_at?: string
          id?: string
          issues?: Json
          passed: boolean
          physician_id: string
          scrubbed_at?: string
          severity?: string
        }
        Update: {
          claim_id?: string
          created_at?: string
          id?: string
          issues?: Json
          passed?: boolean
          physician_id?: string
          scrubbed_at?: string
          severity?: string
        }
        Relationships: []
      }
      claims: {
        Row: {
          appeal_notes: string | null
          appealed_at: string | null
          claim_data: Json | null
          claim_number: string | null
          created_at: string
          denial_code: string | null
          denial_reason: string | null
          era_data: Json | null
          id: string
          insurance_id: string | null
          notes: string | null
          patient_id: string | null
          patient_name: string
          patient_responsibility: number | null
          payer_name: string | null
          physician_id: string
          scrub_passed: boolean | null
          service_date: string
          status: string
          submitted_at: string | null
          suggested_action: string | null
          superbill_id: string | null
          total_allowed: number | null
          total_billed: number
          total_paid: number | null
          updated_at: string
        }
        Insert: {
          appeal_notes?: string | null
          appealed_at?: string | null
          claim_data?: Json | null
          claim_number?: string | null
          created_at?: string
          denial_code?: string | null
          denial_reason?: string | null
          era_data?: Json | null
          id?: string
          insurance_id?: string | null
          notes?: string | null
          patient_id?: string | null
          patient_name: string
          patient_responsibility?: number | null
          payer_name?: string | null
          physician_id: string
          scrub_passed?: boolean | null
          service_date: string
          status?: string
          submitted_at?: string | null
          suggested_action?: string | null
          superbill_id?: string | null
          total_allowed?: number | null
          total_billed?: number
          total_paid?: number | null
          updated_at?: string
        }
        Update: {
          appeal_notes?: string | null
          appealed_at?: string | null
          claim_data?: Json | null
          claim_number?: string | null
          created_at?: string
          denial_code?: string | null
          denial_reason?: string | null
          era_data?: Json | null
          id?: string
          insurance_id?: string | null
          notes?: string | null
          patient_id?: string | null
          patient_name?: string
          patient_responsibility?: number | null
          payer_name?: string | null
          physician_id?: string
          scrub_passed?: boolean | null
          service_date?: string
          status?: string
          submitted_at?: string | null
          suggested_action?: string | null
          superbill_id?: string | null
          total_allowed?: number | null
          total_billed?: number
          total_paid?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "claims_insurance_id_fkey"
            columns: ["insurance_id"]
            isOneToOne: false
            referencedRelation: "patient_insurance"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "claims_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      clinical_alerts: {
        Row: {
          alert_type: string
          created_at: string
          description: string | null
          dismissed_at: string | null
          id: string
          is_dismissed: boolean | null
          patient_id: string | null
          patient_name: string | null
          physician_id: string
          severity: string
          source_id: string | null
          title: string
        }
        Insert: {
          alert_type: string
          created_at?: string
          description?: string | null
          dismissed_at?: string | null
          id?: string
          is_dismissed?: boolean | null
          patient_id?: string | null
          patient_name?: string | null
          physician_id: string
          severity?: string
          source_id?: string | null
          title: string
        }
        Update: {
          alert_type?: string
          created_at?: string
          description?: string | null
          dismissed_at?: string | null
          id?: string
          is_dismissed?: boolean | null
          patient_id?: string | null
          patient_name?: string | null
          physician_id?: string
          severity?: string
          source_id?: string | null
          title?: string
        }
        Relationships: []
      }
      community_resources: {
        Row: {
          address: string | null
          category: string
          city: string | null
          created_at: string | null
          description: string | null
          eligibility_criteria: string | null
          email: string | null
          id: string
          is_active: boolean | null
          name: string
          phone: string | null
          state: string | null
          updated_at: string | null
          website: string | null
          zip_code: string | null
        }
        Insert: {
          address?: string | null
          category: string
          city?: string | null
          created_at?: string | null
          description?: string | null
          eligibility_criteria?: string | null
          email?: string | null
          id?: string
          is_active?: boolean | null
          name: string
          phone?: string | null
          state?: string | null
          updated_at?: string | null
          website?: string | null
          zip_code?: string | null
        }
        Update: {
          address?: string | null
          category?: string
          city?: string | null
          created_at?: string | null
          description?: string | null
          eligibility_criteria?: string | null
          email?: string | null
          id?: string
          is_active?: boolean | null
          name?: string
          phone?: string | null
          state?: string | null
          updated_at?: string | null
          website?: string | null
          zip_code?: string | null
        }
        Relationships: []
      }
      compliance_records: {
        Row: {
          certificate_url: string | null
          completed_at: string | null
          created_at: string
          description: string | null
          expires_at: string | null
          id: string
          practice_id: string | null
          record_type: string
          staff_id: string
          staff_name: string
          status: string | null
          title: string
          updated_at: string
        }
        Insert: {
          certificate_url?: string | null
          completed_at?: string | null
          created_at?: string
          description?: string | null
          expires_at?: string | null
          id?: string
          practice_id?: string | null
          record_type: string
          staff_id: string
          staff_name: string
          status?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          certificate_url?: string | null
          completed_at?: string | null
          created_at?: string
          description?: string | null
          expires_at?: string | null
          id?: string
          practice_id?: string | null
          record_type?: string
          staff_id?: string
          staff_name?: string
          status?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "compliance_records_practice_id_fkey"
            columns: ["practice_id"]
            isOneToOne: false
            referencedRelation: "practices"
            referencedColumns: ["id"]
          },
        ]
      }
      consent_directives: {
        Row: {
          created_at: string
          directive: string
          effective_on: string
          id: string
          instructed_by: string
          patient_id: string
          physician_id: string
          scope: string
          updated_at: string
          withdrawn_on: string | null
        }
        Insert: {
          created_at?: string
          directive: string
          effective_on?: string
          id?: string
          instructed_by?: string
          patient_id: string
          physician_id: string
          scope: string
          updated_at?: string
          withdrawn_on?: string | null
        }
        Update: {
          created_at?: string
          directive?: string
          effective_on?: string
          id?: string
          instructed_by?: string
          patient_id?: string
          physician_id?: string
          scope?: string
          updated_at?: string
          withdrawn_on?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "consent_directives_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      consent_forms: {
        Row: {
          created_at: string
          expires_at: string | null
          form_content: string
          form_type: string
          form_version: string | null
          id: string
          ip_address: string | null
          patient_id: string
          practice_id: string | null
          signature_data: string | null
          signed_at: string | null
          signed_by_name: string | null
          status: string | null
          witness_name: string | null
        }
        Insert: {
          created_at?: string
          expires_at?: string | null
          form_content: string
          form_type: string
          form_version?: string | null
          id?: string
          ip_address?: string | null
          patient_id: string
          practice_id?: string | null
          signature_data?: string | null
          signed_at?: string | null
          signed_by_name?: string | null
          status?: string | null
          witness_name?: string | null
        }
        Update: {
          created_at?: string
          expires_at?: string | null
          form_content?: string
          form_type?: string
          form_version?: string | null
          id?: string
          ip_address?: string | null
          patient_id?: string
          practice_id?: string | null
          signature_data?: string | null
          signed_at?: string | null
          signed_by_name?: string | null
          status?: string | null
          witness_name?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "consent_forms_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "consent_forms_practice_id_fkey"
            columns: ["practice_id"]
            isOneToOne: false
            referencedRelation: "practices"
            referencedColumns: ["id"]
          },
        ]
      }
      custom_forms: {
        Row: {
          category: string | null
          created_at: string
          description: string | null
          fields: Json
          form_name: string
          id: string
          is_active: boolean | null
          physician_id: string
          updated_at: string
          version: number
        }
        Insert: {
          category?: string | null
          created_at?: string
          description?: string | null
          fields?: Json
          form_name: string
          id?: string
          is_active?: boolean | null
          physician_id: string
          updated_at?: string
          version?: number
        }
        Update: {
          category?: string | null
          created_at?: string
          description?: string | null
          fields?: Json
          form_name?: string
          id?: string
          is_active?: boolean | null
          physician_id?: string
          updated_at?: string
          version?: number
        }
        Relationships: []
      }
      disease_flowsheets: {
        Row: {
          condition_type: string
          created_at: string
          id: string
          metrics: Json
          notes: string | null
          patient_id: string | null
          patient_name: string
          physician_id: string
          recorded_date: string
          updated_at: string
        }
        Insert: {
          condition_type?: string
          created_at?: string
          id?: string
          metrics?: Json
          notes?: string | null
          patient_id?: string | null
          patient_name: string
          physician_id: string
          recorded_date?: string
          updated_at?: string
        }
        Update: {
          condition_type?: string
          created_at?: string
          id?: string
          metrics?: Json
          notes?: string | null
          patient_id?: string | null
          patient_name?: string
          physician_id?: string
          recorded_date?: string
          updated_at?: string
        }
        Relationships: []
      }
      econsult_messages: {
        Row: {
          author_name: string | null
          author_role: string
          body: string
          created_at: string
          econsult_id: string
          id: string
          updated_at: string
        }
        Insert: {
          author_name?: string | null
          author_role: string
          body: string
          created_at?: string
          econsult_id: string
          id?: string
          updated_at?: string
        }
        Update: {
          author_name?: string | null
          author_role?: string
          body?: string
          created_at?: string
          econsult_id?: string
          id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "econsult_messages_econsult_id_fkey"
            columns: ["econsult_id"]
            isOneToOne: false
            referencedRelation: "econsults"
            referencedColumns: ["id"]
          },
        ]
      }
      econsults: {
        Row: {
          billed_at: string | null
          billed_code: string | null
          clinical_question: string
          clinical_summary: string | null
          closed_at: string | null
          created_at: string
          id: string
          patient_id: string
          physician_id: string | null
          specialist_name: string | null
          specialty: string
          status: string
          updated_at: string
          urgency: string
        }
        Insert: {
          billed_at?: string | null
          billed_code?: string | null
          clinical_question: string
          clinical_summary?: string | null
          closed_at?: string | null
          created_at?: string
          id?: string
          patient_id: string
          physician_id?: string | null
          specialist_name?: string | null
          specialty: string
          status?: string
          updated_at?: string
          urgency?: string
        }
        Update: {
          billed_at?: string | null
          billed_code?: string | null
          clinical_question?: string
          clinical_summary?: string | null
          closed_at?: string | null
          created_at?: string
          id?: string
          patient_id?: string
          physician_id?: string | null
          specialist_name?: string | null
          specialty?: string
          status?: string
          updated_at?: string
          urgency?: string
        }
        Relationships: [
          {
            foreignKeyName: "econsults_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "econsults_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      education_assignments: {
        Row: {
          acknowledged_at: string | null
          assigned_at: string
          created_at: string
          handout_code: string | null
          handout_title: string
          id: string
          language: string
          patient_id: string
          physician_id: string | null
          updated_at: string
        }
        Insert: {
          acknowledged_at?: string | null
          assigned_at?: string
          created_at?: string
          handout_code?: string | null
          handout_title: string
          id?: string
          language?: string
          patient_id: string
          physician_id?: string | null
          updated_at?: string
        }
        Update: {
          acknowledged_at?: string | null
          assigned_at?: string
          created_at?: string
          handout_code?: string | null
          handout_title?: string
          id?: string
          language?: string
          patient_id?: string
          physician_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "education_assignments_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "education_assignments_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      emr_handoff_events: {
        Row: {
          created_at: string
          destination: string | null
          document_hash: string | null
          failure_code: string | null
          handoff_id: string
          id: string
          method: string | null
          physician_id: string
          status: string
        }
        Insert: {
          created_at?: string
          destination?: string | null
          document_hash?: string | null
          failure_code?: string | null
          handoff_id: string
          id?: string
          method?: string | null
          physician_id: string
          status: string
        }
        Update: {
          created_at?: string
          destination?: string | null
          document_hash?: string | null
          failure_code?: string | null
          handoff_id?: string
          id?: string
          method?: string | null
          physician_id?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "emr_handoff_events_handoff_id_fkey"
            columns: ["handoff_id"]
            isOneToOne: false
            referencedRelation: "emr_handoffs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "emr_handoff_events_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      emr_handoffs: {
        Row: {
          appointment_id: string | null
          attempted_at: string | null
          attempted_by: string | null
          confirmed_at: string | null
          confirmed_by: string | null
          created_at: string
          destination: string
          document_hash: string | null
          failure_code: string | null
          id: string
          method: string | null
          note_id: string
          patient_id: string | null
          physician_id: string
          retry_count: number
          status: string
          updated_at: string
        }
        Insert: {
          appointment_id?: string | null
          attempted_at?: string | null
          attempted_by?: string | null
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          destination?: string
          document_hash?: string | null
          failure_code?: string | null
          id?: string
          method?: string | null
          note_id: string
          patient_id?: string | null
          physician_id: string
          retry_count?: number
          status: string
          updated_at?: string
        }
        Update: {
          appointment_id?: string | null
          attempted_at?: string | null
          attempted_by?: string | null
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          destination?: string
          document_hash?: string | null
          failure_code?: string | null
          id?: string
          method?: string | null
          note_id?: string
          patient_id?: string | null
          physician_id?: string
          retry_count?: number
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "emr_handoffs_attempted_by_fkey"
            columns: ["attempted_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "emr_handoffs_confirmed_by_fkey"
            columns: ["confirmed_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "emr_handoffs_note_id_fkey"
            columns: ["note_id"]
            isOneToOne: true
            referencedRelation: "patient_notes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "emr_handoffs_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "emr_handoffs_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      encounter_recordings: {
        Row: {
          appointment_id: string | null
          duration_seconds: number
          expiry_acknowledged_at: string | null
          id: string
          patient_id: string | null
          physician_id: string
          segment_keys: string[]
          started_at: string
          status: string
          updated_at: string
        }
        Insert: {
          appointment_id?: string | null
          duration_seconds?: number
          expiry_acknowledged_at?: string | null
          id?: string
          patient_id?: string | null
          physician_id: string
          segment_keys?: string[]
          started_at?: string
          status?: string
          updated_at?: string
        }
        Update: {
          appointment_id?: string | null
          duration_seconds?: number
          expiry_acknowledged_at?: string | null
          id?: string
          patient_id?: string | null
          physician_id?: string
          segment_keys?: string[]
          started_at?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "encounter_recordings_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "encounter_recordings_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "encounter_recordings_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      era_batches: {
        Row: {
          claims_matched: number
          claims_posted: number
          claims_total: number
          created_at: string
          file_name: string | null
          id: string
          payer_name: string | null
          payment_amount: number
          payment_date: string | null
          physician_id: string
          raw_summary: Json | null
          trace_number: string | null
        }
        Insert: {
          claims_matched?: number
          claims_posted?: number
          claims_total?: number
          created_at?: string
          file_name?: string | null
          id?: string
          payer_name?: string | null
          payment_amount?: number
          payment_date?: string | null
          physician_id: string
          raw_summary?: Json | null
          trace_number?: string | null
        }
        Update: {
          claims_matched?: number
          claims_posted?: number
          claims_total?: number
          created_at?: string
          file_name?: string | null
          id?: string
          payer_name?: string | null
          payment_amount?: number
          payment_date?: string | null
          physician_id?: string
          raw_summary?: Json | null
          trace_number?: string | null
        }
        Relationships: []
      }
      evidence_queries: {
        Row: {
          answer: string
          citations: Json
          created_at: string
          filters: Json
          id: string
          patient_id: string | null
          question: string
          user_id: string
        }
        Insert: {
          answer: string
          citations?: Json
          created_at?: string
          filters?: Json
          id?: string
          patient_id?: string | null
          question: string
          user_id: string
        }
        Update: {
          answer?: string
          citations?: Json
          created_at?: string
          filters?: Json
          id?: string
          patient_id?: string | null
          question?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "evidence_queries_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      fax_jobs: {
        Row: {
          body_sha256: string
          created_at: string
          document_kind: string
          failure_detail: string | null
          id: string
          page_estimate: number
          patient_id: string | null
          physician_id: string
          provider_job_id: string | null
          provider_reason_code: string | null
          provider_status_at: string | null
          recipient_fax: string
          recipient_name: string
          referral_id: string | null
          status: string
          subject: string
          updated_at: string
        }
        Insert: {
          body_sha256: string
          created_at?: string
          document_kind: string
          failure_detail?: string | null
          id?: string
          page_estimate?: number
          patient_id?: string | null
          physician_id: string
          provider_job_id?: string | null
          provider_reason_code?: string | null
          provider_status_at?: string | null
          recipient_fax: string
          recipient_name: string
          referral_id?: string | null
          status?: string
          subject: string
          updated_at?: string
        }
        Update: {
          body_sha256?: string
          created_at?: string
          document_kind?: string
          failure_detail?: string | null
          id?: string
          page_estimate?: number
          patient_id?: string | null
          physician_id?: string
          provider_job_id?: string | null
          provider_reason_code?: string | null
          provider_status_at?: string | null
          recipient_fax?: string
          recipient_name?: string
          referral_id?: string | null
          status?: string
          subject?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "fax_jobs_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fax_jobs_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fax_jobs_referral_id_fkey"
            columns: ["referral_id"]
            isOneToOne: false
            referencedRelation: "referrals"
            referencedColumns: ["id"]
          },
        ]
      }
      fee_schedules: {
        Row: {
          contracted_rate: number
          cpt_code: string
          created_at: string
          description: string | null
          effective_date: string | null
          id: string
          payer_id: string | null
          physician_id: string
          service_key: string | null
          termination_date: string | null
          updated_at: string
        }
        Insert: {
          contracted_rate: number
          cpt_code: string
          created_at?: string
          description?: string | null
          effective_date?: string | null
          id?: string
          payer_id?: string | null
          physician_id: string
          service_key?: string | null
          termination_date?: string | null
          updated_at?: string
        }
        Update: {
          contracted_rate?: number
          cpt_code?: string
          created_at?: string
          description?: string | null
          effective_date?: string | null
          id?: string
          payer_id?: string | null
          physician_id?: string
          service_key?: string | null
          termination_date?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "fee_schedules_payer_id_fkey"
            columns: ["payer_id"]
            isOneToOne: false
            referencedRelation: "payers"
            referencedColumns: ["id"]
          },
        ]
      }
      fhir_subscription_deliveries: {
        Row: {
          delivered_at: string
          error_message: string | null
          http_status: number | null
          id: string
          payload_summary: string | null
          physician_id: string
          resource_id: string | null
          resource_type: string
          status: string
          subscription_id: string
        }
        Insert: {
          delivered_at?: string
          error_message?: string | null
          http_status?: number | null
          id?: string
          payload_summary?: string | null
          physician_id: string
          resource_id?: string | null
          resource_type: string
          status: string
          subscription_id: string
        }
        Update: {
          delivered_at?: string
          error_message?: string | null
          http_status?: number | null
          id?: string
          payload_summary?: string | null
          physician_id?: string
          resource_id?: string | null
          resource_type?: string
          status?: string
          subscription_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "fhir_subscription_deliveries_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fhir_subscription_deliveries_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: false
            referencedRelation: "fhir_subscriptions"
            referencedColumns: ["id"]
          },
        ]
      }
      fhir_subscriptions: {
        Row: {
          created_at: string
          criteria: string | null
          endpoint_url: string
          fire_count: number
          id: string
          last_fired_at: string | null
          name: string
          physician_id: string
          resource_type: string
          secret_token: string | null
          status: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          criteria?: string | null
          endpoint_url: string
          fire_count?: number
          id?: string
          last_fired_at?: string | null
          name: string
          physician_id: string
          resource_type: string
          secret_token?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          criteria?: string | null
          endpoint_url?: string
          fire_count?: number
          id?: string
          last_fired_at?: string | null
          name?: string
          physician_id?: string
          resource_type?: string
          secret_token?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "fhir_subscriptions_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      form_draft_exports: {
        Row: {
          answers_snapshot: Json
          draft_id: string
          draft_version: number
          format: string
          generated_at: string
          id: string
          physician_id: string
        }
        Insert: {
          answers_snapshot: Json
          draft_id: string
          draft_version: number
          format: string
          generated_at?: string
          id?: string
          physician_id: string
        }
        Update: {
          answers_snapshot?: Json
          draft_id?: string
          draft_version?: number
          format?: string
          generated_at?: string
          id?: string
          physician_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "form_draft_exports_draft_id_fkey"
            columns: ["draft_id"]
            isOneToOne: false
            referencedRelation: "form_drafts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "form_draft_exports_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      form_drafts: {
        Row: {
          answers: Json
          approved_at: string | null
          approved_by: string | null
          created_at: string
          form_id: string | null
          id: string
          patient_id: string
          physician_id: string
          selected_sources: Json
          status: string
          template_name: string
          template_snapshot: Json
          template_version: number
          updated_at: string
          version: number
        }
        Insert: {
          answers?: Json
          approved_at?: string | null
          approved_by?: string | null
          created_at?: string
          form_id?: string | null
          id?: string
          patient_id: string
          physician_id: string
          selected_sources?: Json
          status?: string
          template_name: string
          template_snapshot: Json
          template_version: number
          updated_at?: string
          version?: number
        }
        Update: {
          answers?: Json
          approved_at?: string | null
          approved_by?: string | null
          created_at?: string
          form_id?: string | null
          id?: string
          patient_id?: string
          physician_id?: string
          selected_sources?: Json
          status?: string
          template_name?: string
          template_snapshot?: Json
          template_version?: number
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "form_drafts_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "form_drafts_form_id_fkey"
            columns: ["form_id"]
            isOneToOne: false
            referencedRelation: "custom_forms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "form_drafts_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "form_drafts_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      group_visit_attendees: {
        Row: {
          attended: boolean
          billed: boolean
          billed_code: string | null
          created_at: string
          group_visit_id: string
          id: string
          notes: string | null
          patient_id: string
          updated_at: string
        }
        Insert: {
          attended?: boolean
          billed?: boolean
          billed_code?: string | null
          created_at?: string
          group_visit_id: string
          id?: string
          notes?: string | null
          patient_id: string
          updated_at?: string
        }
        Update: {
          attended?: boolean
          billed?: boolean
          billed_code?: string | null
          created_at?: string
          group_visit_id?: string
          id?: string
          notes?: string | null
          patient_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_visit_attendees_group_visit_id_fkey"
            columns: ["group_visit_id"]
            isOneToOne: false
            referencedRelation: "group_visits"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_visit_attendees_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      group_visits: {
        Row: {
          billed_code: string | null
          created_at: string
          duration_minutes: number
          id: string
          location: string | null
          physician_id: string
          session_date: string
          shared_note: string | null
          status: string
          title: string
          topic: string | null
          updated_at: string
        }
        Insert: {
          billed_code?: string | null
          created_at?: string
          duration_minutes?: number
          id?: string
          location?: string | null
          physician_id: string
          session_date: string
          shared_note?: string | null
          status?: string
          title: string
          topic?: string | null
          updated_at?: string
        }
        Update: {
          billed_code?: string | null
          created_at?: string
          duration_minutes?: number
          id?: string
          location?: string | null
          physician_id?: string
          session_date?: string
          shared_note?: string | null
          status?: string
          title?: string
          topic?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_visits_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      health_exams: {
        Row: {
          care_gaps_reviewed: boolean
          completed_at: string | null
          created_at: string
          exam_date: string | null
          exam_type: string
          id: string
          immunizations_reviewed: boolean
          notes: string | null
          patient_id: string
          physician_id: string | null
          preventive_items: Json
          screenings_reviewed: boolean
          status: string
          updated_at: string
        }
        Insert: {
          care_gaps_reviewed?: boolean
          completed_at?: string | null
          created_at?: string
          exam_date?: string | null
          exam_type?: string
          id?: string
          immunizations_reviewed?: boolean
          notes?: string | null
          patient_id: string
          physician_id?: string | null
          preventive_items?: Json
          screenings_reviewed?: boolean
          status?: string
          updated_at?: string
        }
        Update: {
          care_gaps_reviewed?: boolean
          completed_at?: string | null
          created_at?: string
          exam_date?: string | null
          exam_type?: string
          id?: string
          immunizations_reviewed?: boolean
          notes?: string | null
          patient_id?: string
          physician_id?: string | null
          preventive_items?: Json
          screenings_reviewed?: boolean
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "health_exams_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "health_exams_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      hl7_message_log: {
        Row: {
          ack_code: string
          ack_message: string | null
          id: string
          message_id: string | null
          message_type: string | null
          physician_id: string
          raw_excerpt: string | null
          received_at: string
          sending_facility: string | null
        }
        Insert: {
          ack_code: string
          ack_message?: string | null
          id?: string
          message_id?: string | null
          message_type?: string | null
          physician_id: string
          raw_excerpt?: string | null
          received_at?: string
          sending_facility?: string | null
        }
        Update: {
          ack_code?: string
          ack_message?: string | null
          id?: string
          message_id?: string | null
          message_type?: string | null
          physician_id?: string
          raw_excerpt?: string | null
          received_at?: string
          sending_facility?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "hl7_message_log_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      immunizations: {
        Row: {
          administered_date: string
          administering_provider: string | null
          created_at: string
          dose_number: number | null
          expiration_date: string | null
          id: string
          lot_number: string | null
          manufacturer: string | null
          next_dose_due: string | null
          notes: string | null
          patient_id: string | null
          patient_name: string
          physician_id: string
          route: string | null
          site: string | null
          updated_at: string
          vaccine_code: string | null
          vaccine_name: string
        }
        Insert: {
          administered_date: string
          administering_provider?: string | null
          created_at?: string
          dose_number?: number | null
          expiration_date?: string | null
          id?: string
          lot_number?: string | null
          manufacturer?: string | null
          next_dose_due?: string | null
          notes?: string | null
          patient_id?: string | null
          patient_name: string
          physician_id: string
          route?: string | null
          site?: string | null
          updated_at?: string
          vaccine_code?: string | null
          vaccine_name: string
        }
        Update: {
          administered_date?: string
          administering_provider?: string | null
          created_at?: string
          dose_number?: number | null
          expiration_date?: string | null
          id?: string
          lot_number?: string | null
          manufacturer?: string | null
          next_dose_due?: string | null
          notes?: string | null
          patient_id?: string | null
          patient_name?: string
          physician_id?: string
          route?: string | null
          site?: string | null
          updated_at?: string
          vaccine_code?: string | null
          vaccine_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "immunizations_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      incident_reports: {
        Row: {
          category: string
          contributing_factors: string | null
          created_at: string
          description: string
          follow_up_actions: string | null
          id: string
          immediate_actions: string | null
          incident_date: string
          location: string | null
          patient_id: string | null
          patient_name: string | null
          physician_id: string
          reported_by: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          root_cause: string | null
          severity: string
          status: string | null
          updated_at: string
        }
        Insert: {
          category?: string
          contributing_factors?: string | null
          created_at?: string
          description: string
          follow_up_actions?: string | null
          id?: string
          immediate_actions?: string | null
          incident_date: string
          location?: string | null
          patient_id?: string | null
          patient_name?: string | null
          physician_id: string
          reported_by?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          root_cause?: string | null
          severity?: string
          status?: string | null
          updated_at?: string
        }
        Update: {
          category?: string
          contributing_factors?: string | null
          created_at?: string
          description?: string
          follow_up_actions?: string | null
          id?: string
          immediate_actions?: string | null
          incident_date?: string
          location?: string | null
          patient_id?: string | null
          patient_name?: string | null
          physician_id?: string
          reported_by?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          root_cause?: string | null
          severity?: string
          status?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      intake_forms: {
        Row: {
          created_at: string
          description: string | null
          form_type: string
          id: string
          is_active: boolean
          physician_id: string | null
          questions: Json
          title: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          description?: string | null
          form_type?: string
          id?: string
          is_active?: boolean
          physician_id?: string | null
          questions?: Json
          title: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          form_type?: string
          id?: string
          is_active?: boolean
          physician_id?: string | null
          questions?: Json
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "intake_forms_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      intake_responses: {
        Row: {
          appointment_id: string | null
          created_at: string
          form_id: string
          id: string
          patient_id: string
          responses: Json
          submitted_at: string | null
          updated_at: string
        }
        Insert: {
          appointment_id?: string | null
          created_at?: string
          form_id: string
          id?: string
          patient_id: string
          responses?: Json
          submitted_at?: string | null
          updated_at?: string
        }
        Update: {
          appointment_id?: string | null
          created_at?: string
          form_id?: string
          id?: string
          patient_id?: string
          responses?: Json
          submitted_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "intake_responses_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "intake_responses_form_id_fkey"
            columns: ["form_id"]
            isOneToOne: false
            referencedRelation: "intake_forms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "intake_responses_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      interop_messages: {
        Row: {
          ack: string | null
          control_id: string
          created_at: string
          direction: string
          error_message: string | null
          id: string
          kind: string
          lab_order_id: string | null
          patient_id: string | null
          payload: string
          physician_id: string
          status: string
        }
        Insert: {
          ack?: string | null
          control_id: string
          created_at?: string
          direction: string
          error_message?: string | null
          id?: string
          kind: string
          lab_order_id?: string | null
          patient_id?: string | null
          payload: string
          physician_id: string
          status?: string
        }
        Update: {
          ack?: string | null
          control_id?: string
          created_at?: string
          direction?: string
          error_message?: string | null
          id?: string
          kind?: string
          lab_order_id?: string | null
          patient_id?: string | null
          payload?: string
          physician_id?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "interop_messages_lab_order_id_fkey"
            columns: ["lab_order_id"]
            isOneToOne: false
            referencedRelation: "lab_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "interop_messages_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_items: {
        Row: {
          category: string
          cost_per_unit: number | null
          created_at: string
          current_quantity: number
          expiration_date: string | null
          id: string
          item_name: string
          location: string | null
          lot_number: string | null
          notes: string | null
          physician_id: string
          reorder_level: number | null
          sku: string | null
          supplier: string | null
          unit: string | null
          updated_at: string
        }
        Insert: {
          category?: string
          cost_per_unit?: number | null
          created_at?: string
          current_quantity?: number
          expiration_date?: string | null
          id?: string
          item_name: string
          location?: string | null
          lot_number?: string | null
          notes?: string | null
          physician_id: string
          reorder_level?: number | null
          sku?: string | null
          supplier?: string | null
          unit?: string | null
          updated_at?: string
        }
        Update: {
          category?: string
          cost_per_unit?: number | null
          created_at?: string
          current_quantity?: number
          expiration_date?: string | null
          id?: string
          item_name?: string
          location?: string | null
          lot_number?: string | null
          notes?: string | null
          physician_id?: string
          reorder_level?: number | null
          sku?: string | null
          supplier?: string | null
          unit?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      inventory_transactions: {
        Row: {
          created_at: string
          id: string
          item_id: string | null
          notes: string | null
          patient_id: string | null
          patient_name: string | null
          physician_id: string
          quantity: number
          transaction_type: string
        }
        Insert: {
          created_at?: string
          id?: string
          item_id?: string | null
          notes?: string | null
          patient_id?: string | null
          patient_name?: string | null
          physician_id: string
          quantity: number
          transaction_type?: string
        }
        Update: {
          created_at?: string
          id?: string
          item_id?: string | null
          notes?: string | null
          patient_id?: string | null
          patient_name?: string | null
          physician_id?: string
          quantity?: number
          transaction_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "inventory_transactions_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["id"]
          },
        ]
      }
      lab_orders: {
        Row: {
          control_id: string | null
          created_at: string
          id: string
          notes: string | null
          order_date: string
          ordering_diagnosis: string | null
          patient_id: string | null
          patient_name: string
          physician_id: string
          priority: string | null
          requisition_letter_id: string | null
          requisition_number: string | null
          result_id: string | null
          status: string | null
          test_code: string | null
          test_name: string
          transmitted_at: string | null
          updated_at: string
        }
        Insert: {
          control_id?: string | null
          created_at?: string
          id?: string
          notes?: string | null
          order_date?: string
          ordering_diagnosis?: string | null
          patient_id?: string | null
          patient_name: string
          physician_id: string
          priority?: string | null
          requisition_letter_id?: string | null
          requisition_number?: string | null
          result_id?: string | null
          status?: string | null
          test_code?: string | null
          test_name: string
          transmitted_at?: string | null
          updated_at?: string
        }
        Update: {
          control_id?: string | null
          created_at?: string
          id?: string
          notes?: string | null
          order_date?: string
          ordering_diagnosis?: string | null
          patient_id?: string | null
          patient_name?: string
          physician_id?: string
          priority?: string | null
          requisition_letter_id?: string | null
          requisition_number?: string | null
          result_id?: string | null
          status?: string | null
          test_code?: string | null
          test_name?: string
          transmitted_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "lab_orders_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lab_orders_requisition_letter_id_fkey"
            columns: ["requisition_letter_id"]
            isOneToOne: false
            referencedRelation: "chart_letters"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lab_orders_result_id_fkey"
            columns: ["result_id"]
            isOneToOne: false
            referencedRelation: "lab_results"
            referencedColumns: ["id"]
          },
        ]
      }
      lab_results: {
        Row: {
          created_at: string
          id: string
          is_abnormal: boolean
          notes: string | null
          patient_id: string | null
          patient_name: string
          physician_id: string
          physician_notes: string | null
          reference_range: string | null
          released_at: string | null
          released_to_patient: boolean
          test_category: string | null
          test_date: string
          test_name: string
          unit: string | null
          value: number | null
        }
        Insert: {
          created_at?: string
          id?: string
          is_abnormal?: boolean
          notes?: string | null
          patient_id?: string | null
          patient_name: string
          physician_id: string
          physician_notes?: string | null
          reference_range?: string | null
          released_at?: string | null
          released_to_patient?: boolean
          test_category?: string | null
          test_date: string
          test_name: string
          unit?: string | null
          value?: number | null
        }
        Update: {
          created_at?: string
          id?: string
          is_abnormal?: boolean
          notes?: string | null
          patient_id?: string | null
          patient_name?: string
          physician_id?: string
          physician_notes?: string | null
          reference_range?: string | null
          released_at?: string | null
          released_to_patient?: boolean
          test_category?: string | null
          test_date?: string
          test_name?: string
          unit?: string | null
          value?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "lab_results_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      letter_templates: {
        Row: {
          archived_at: string | null
          body: string
          created_at: string
          id: string
          kind: string
          name: string
          physician_id: string
          subject: string
          updated_at: string
          version: number
        }
        Insert: {
          archived_at?: string | null
          body?: string
          created_at?: string
          id?: string
          kind?: string
          name: string
          physician_id: string
          subject?: string
          updated_at?: string
          version?: number
        }
        Update: {
          archived_at?: string | null
          body?: string
          created_at?: string
          id?: string
          kind?: string
          name?: string
          physician_id?: string
          subject?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "letter_templates_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      login_history: {
        Row: {
          created_at: string | null
          event_type: string
          id: string
          ip_address: string | null
          location: string | null
          user_agent: string | null
          user_id: string
        }
        Insert: {
          created_at?: string | null
          event_type: string
          id?: string
          ip_address?: string | null
          location?: string | null
          user_agent?: string | null
          user_id: string
        }
        Update: {
          created_at?: string | null
          event_type?: string
          id?: string
          ip_address?: string | null
          location?: string | null
          user_agent?: string | null
          user_id?: string
        }
        Relationships: []
      }
      medication_favorites: {
        Row: {
          created_at: string
          default_dosage: string
          default_duration: string | null
          default_frequency: string
          default_instructions: string | null
          default_quantity: number | null
          default_refills: number | null
          id: string
          medication_name: string
          physician_id: string
          updated_at: string
          use_count: number | null
          warnings: string[] | null
        }
        Insert: {
          created_at?: string
          default_dosage: string
          default_duration?: string | null
          default_frequency: string
          default_instructions?: string | null
          default_quantity?: number | null
          default_refills?: number | null
          id?: string
          medication_name: string
          physician_id: string
          updated_at?: string
          use_count?: number | null
          warnings?: string[] | null
        }
        Update: {
          created_at?: string
          default_dosage?: string
          default_duration?: string | null
          default_frequency?: string
          default_instructions?: string | null
          default_quantity?: number | null
          default_refills?: number | null
          id?: string
          medication_name?: string
          physician_id?: string
          updated_at?: string
          use_count?: number | null
          warnings?: string[] | null
        }
        Relationships: []
      }
      medication_reconciliations: {
        Row: {
          created_at: string
          encounter_id: string | null
          id: string
          notes: string | null
          patient_id: string
          physician_id: string
          reconciled_at: string
          reconciled_by: string
          snapshot: Json
        }
        Insert: {
          created_at?: string
          encounter_id?: string | null
          id?: string
          notes?: string | null
          patient_id: string
          physician_id: string
          reconciled_at?: string
          reconciled_by: string
          snapshot?: Json
        }
        Update: {
          created_at?: string
          encounter_id?: string | null
          id?: string
          notes?: string | null
          patient_id?: string
          physician_id?: string
          reconciled_at?: string
          reconciled_by?: string
          snapshot?: Json
        }
        Relationships: []
      }
      message_templates: {
        Row: {
          category: string
          content: string
          created_at: string
          id: string
          is_default: boolean
          name: string
          physician_id: string
          subject: string
          updated_at: string
          use_count: number | null
        }
        Insert: {
          category?: string
          content: string
          created_at?: string
          id?: string
          is_default?: boolean
          name: string
          physician_id: string
          subject: string
          updated_at?: string
          use_count?: number | null
        }
        Update: {
          category?: string
          content?: string
          created_at?: string
          id?: string
          is_default?: boolean
          name?: string
          physician_id?: string
          subject?: string
          updated_at?: string
          use_count?: number | null
        }
        Relationships: []
      }
      new_note_drafts: {
        Row: {
          appointment_id: string | null
          chief_complaint: string
          id: string
          notes: string
          patient_id: string | null
          physician_id: string
          transcript: string
          updated_at: string
        }
        Insert: {
          appointment_id?: string | null
          chief_complaint?: string
          id?: string
          notes?: string
          patient_id?: string | null
          physician_id: string
          transcript?: string
          updated_at?: string
        }
        Update: {
          appointment_id?: string | null
          chief_complaint?: string
          id?: string
          notes?: string
          patient_id?: string | null
          physician_id?: string
          transcript?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "new_note_drafts_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "new_note_drafts_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "new_note_drafts_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      note_addenda: {
        Row: {
          body: string
          created_at: string
          id: string
          note_id: string
          physician_id: string
          reason: string
        }
        Insert: {
          body: string
          created_at?: string
          id?: string
          note_id: string
          physician_id: string
          reason: string
        }
        Update: {
          body?: string
          created_at?: string
          id?: string
          note_id?: string
          physician_id?: string
          reason?: string
        }
        Relationships: [
          {
            foreignKeyName: "note_addenda_note_id_fkey"
            columns: ["note_id"]
            isOneToOne: false
            referencedRelation: "patient_notes"
            referencedColumns: ["id"]
          },
        ]
      }
      note_cosignatures: {
        Row: {
          attested_by: string
          id: string
          note_id: string
          physician_id: string
          signed_at: string
        }
        Insert: {
          attested_by: string
          id?: string
          note_id: string
          physician_id: string
          signed_at?: string
        }
        Update: {
          attested_by?: string
          id?: string
          note_id?: string
          physician_id?: string
          signed_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "note_cosignatures_note_id_fkey"
            columns: ["note_id"]
            isOneToOne: false
            referencedRelation: "patient_notes"
            referencedColumns: ["id"]
          },
        ]
      }
      note_drafts: {
        Row: {
          base_version: number | null
          chief_complaint: string | null
          note_id: string
          notes: string | null
          physician_id: string
          transcript: string | null
          updated_at: string
        }
        Insert: {
          base_version?: number | null
          chief_complaint?: string | null
          note_id: string
          notes?: string | null
          physician_id: string
          transcript?: string | null
          updated_at?: string
        }
        Update: {
          base_version?: number | null
          chief_complaint?: string | null
          note_id?: string
          notes?: string | null
          physician_id?: string
          transcript?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "note_drafts_note_id_fkey"
            columns: ["note_id"]
            isOneToOne: true
            referencedRelation: "patient_notes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "note_drafts_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      note_review_sessions: {
        Row: {
          active_ms: number
          close_reason: string | null
          closed_at: string | null
          created_at: string
          device_id: string
          id: string
          last_heartbeat_at: string
          note_id: string
          opened_at: string
          physician_id: string
        }
        Insert: {
          active_ms?: number
          close_reason?: string | null
          closed_at?: string | null
          created_at?: string
          device_id: string
          id: string
          last_heartbeat_at?: string
          note_id: string
          opened_at?: string
          physician_id: string
        }
        Update: {
          active_ms?: number
          close_reason?: string | null
          closed_at?: string | null
          created_at?: string
          device_id?: string
          id?: string
          last_heartbeat_at?: string
          note_id?: string
          opened_at?: string
          physician_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "note_review_sessions_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      note_revisions: {
        Row: {
          action: string
          created_at: string
          id: string
          note_id: string
          physician_id: string
          snapshot: Json
          version: number
        }
        Insert: {
          action: string
          created_at?: string
          id?: string
          note_id: string
          physician_id: string
          snapshot: Json
          version: number
        }
        Update: {
          action?: string
          created_at?: string
          id?: string
          note_id?: string
          physician_id?: string
          snapshot?: Json
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "note_revisions_note_id_fkey"
            columns: ["note_id"]
            isOneToOne: false
            referencedRelation: "patient_notes"
            referencedColumns: ["id"]
          },
        ]
      }
      note_supplements: {
        Row: {
          applied_at: string | null
          body: string
          created_at: string
          id: string
          kind: string
          note_id: string
          patient_id: string
          physician_id: string
          target_section: string | null
        }
        Insert: {
          applied_at?: string | null
          body: string
          created_at?: string
          id?: string
          kind: string
          note_id: string
          patient_id: string
          physician_id: string
          target_section?: string | null
        }
        Update: {
          applied_at?: string | null
          body?: string
          created_at?: string
          id?: string
          kind?: string
          note_id?: string
          patient_id?: string
          physician_id?: string
          target_section?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "note_supplements_note_id_fkey"
            columns: ["note_id"]
            isOneToOne: false
            referencedRelation: "patient_notes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "note_supplements_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "note_supplements_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      note_templates: {
        Row: {
          archived_at: string | null
          assessment: string | null
          created_at: string
          id: string
          is_default: boolean
          name: string
          objective: string | null
          physician_id: string
          plan: string | null
          sections: Json | null
          subjective: string | null
          template_type: string
          updated_at: string
        }
        Insert: {
          archived_at?: string | null
          assessment?: string | null
          created_at?: string
          id?: string
          is_default?: boolean
          name: string
          objective?: string | null
          physician_id: string
          plan?: string | null
          sections?: Json | null
          subjective?: string | null
          template_type?: string
          updated_at?: string
        }
        Update: {
          archived_at?: string | null
          assessment?: string | null
          created_at?: string
          id?: string
          is_default?: boolean
          name?: string
          objective?: string | null
          physician_id?: string
          plan?: string | null
          sections?: Json | null
          subjective?: string | null
          template_type?: string
          updated_at?: string
        }
        Relationships: []
      }
      ohip_claim_batches: {
        Row: {
          batch_date: string
          batch_sequence: number
          claim_count: number
          created_at: string
          file_name: string
          file_sha256: string
          group_number: string
          id: string
          moh_office_code: string
          physician_id: string
          provider_number: string
          specialty_code: string
          status: string
          submitted_at: string | null
          total_fee_cents: number
        }
        Insert: {
          batch_date?: string
          batch_sequence: number
          claim_count: number
          created_at?: string
          file_name: string
          file_sha256: string
          group_number: string
          id?: string
          moh_office_code?: string
          physician_id: string
          provider_number: string
          specialty_code: string
          status?: string
          submitted_at?: string | null
          total_fee_cents: number
        }
        Update: {
          batch_date?: string
          batch_sequence?: number
          claim_count?: number
          created_at?: string
          file_name?: string
          file_sha256?: string
          group_number?: string
          id?: string
          moh_office_code?: string
          physician_id?: string
          provider_number?: string
          specialty_code?: string
          status?: string
          submitted_at?: string | null
          total_fee_cents?: number
        }
        Relationships: [
          {
            foreignKeyName: "ohip_claim_batches_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      ohip_claims: {
        Row: {
          admission_date: string | null
          batch_id: string | null
          created_at: string
          disposition: string | null
          facility_number: string
          health_number: string
          id: string
          items: Json
          note_id: string | null
          patient_dob: string
          patient_id: string
          payee: string
          payment_program: string
          physician_id: string
          referring_provider_number: string
          service_location: string
          status: string
          updated_at: string
          version_code: string
        }
        Insert: {
          admission_date?: string | null
          batch_id?: string | null
          created_at?: string
          disposition?: string | null
          facility_number?: string
          health_number: string
          id?: string
          items?: Json
          note_id?: string | null
          patient_dob: string
          patient_id: string
          payee?: string
          payment_program?: string
          physician_id: string
          referring_provider_number?: string
          service_location?: string
          status?: string
          updated_at?: string
          version_code?: string
        }
        Update: {
          admission_date?: string | null
          batch_id?: string | null
          created_at?: string
          disposition?: string | null
          facility_number?: string
          health_number?: string
          id?: string
          items?: Json
          note_id?: string | null
          patient_dob?: string
          patient_id?: string
          payee?: string
          payment_program?: string
          physician_id?: string
          referring_provider_number?: string
          service_location?: string
          status?: string
          updated_at?: string
          version_code?: string
        }
        Relationships: [
          {
            foreignKeyName: "ohip_claims_batch_fk"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "ohip_claim_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ohip_claims_note_id_fkey"
            columns: ["note_id"]
            isOneToOne: false
            referencedRelation: "patient_notes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ohip_claims_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ohip_claims_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      ohip_remittance_lines: {
        Row: {
          adjustment_cents: number
          claim_id: string | null
          created_at: string
          fee_code: string
          health_number: string
          id: string
          match_status: string
          paid_cents: number
          physician_id: string
          rejection_code: string | null
          rejection_text: string | null
          remittance_id: string
          service_date: string
          source_position: number | null
          submitted_cents: number
        }
        Insert: {
          adjustment_cents?: number
          claim_id?: string | null
          created_at?: string
          fee_code: string
          health_number: string
          id?: string
          match_status: string
          paid_cents?: number
          physician_id: string
          rejection_code?: string | null
          rejection_text?: string | null
          remittance_id: string
          service_date: string
          source_position?: number | null
          submitted_cents?: number
        }
        Update: {
          adjustment_cents?: number
          claim_id?: string | null
          created_at?: string
          fee_code?: string
          health_number?: string
          id?: string
          match_status?: string
          paid_cents?: number
          physician_id?: string
          rejection_code?: string | null
          rejection_text?: string | null
          remittance_id?: string
          service_date?: string
          source_position?: number | null
          submitted_cents?: number
        }
        Relationships: [
          {
            foreignKeyName: "ohip_remittance_lines_claim_id_fkey"
            columns: ["claim_id"]
            isOneToOne: false
            referencedRelation: "ohip_claims"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ohip_remittance_lines_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ohip_remittance_lines_remittance_id_fkey"
            columns: ["remittance_id"]
            isOneToOne: false
            referencedRelation: "ohip_remittances"
            referencedColumns: ["id"]
          },
        ]
      }
      ohip_remittances: {
        Row: {
          ambiguous_count: number
          created_at: string
          file_name: string
          file_sha256: string
          id: string
          imported_by: string
          kind: string
          line_count: number
          matched_count: number
          period: string
          physician_id: string
          received_at: string
          unmatched_count: number
        }
        Insert: {
          ambiguous_count: number
          created_at?: string
          file_name?: string
          file_sha256: string
          id?: string
          imported_by: string
          kind: string
          line_count: number
          matched_count: number
          period: string
          physician_id: string
          received_at?: string
          unmatched_count: number
        }
        Update: {
          ambiguous_count?: number
          created_at?: string
          file_name?: string
          file_sha256?: string
          id?: string
          imported_by?: string
          kind?: string
          line_count?: number
          matched_count?: number
          period?: string
          physician_id?: string
          received_at?: string
          unmatched_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "ohip_remittances_imported_by_fkey"
            columns: ["imported_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ohip_remittances_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      onboarding_progress: {
        Row: {
          completed: Json
          created_at: string
          dismissed: boolean
          seeded_patient_id: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          completed?: Json
          created_at?: string
          dismissed?: boolean
          seeded_patient_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          completed?: Json
          created_at?: string
          dismissed?: boolean
          seeded_patient_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "onboarding_progress_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      order_set_fires: {
        Row: {
          applied_items: Json
          created_at: string
          id: string
          order_set_id: string
          patient_id: string | null
          patient_name: string
          physician_id: string
          problem_id: string | null
          resolved_at: string | null
          status: string
          trigger_reason: string | null
        }
        Insert: {
          applied_items?: Json
          created_at?: string
          id?: string
          order_set_id: string
          patient_id?: string | null
          patient_name: string
          physician_id: string
          problem_id?: string | null
          resolved_at?: string | null
          status?: string
          trigger_reason?: string | null
        }
        Update: {
          applied_items?: Json
          created_at?: string
          id?: string
          order_set_id?: string
          patient_id?: string | null
          patient_name?: string
          physician_id?: string
          problem_id?: string | null
          resolved_at?: string | null
          status?: string
          trigger_reason?: string | null
        }
        Relationships: []
      }
      order_sets: {
        Row: {
          auto_fire: boolean
          created_at: string
          description: string | null
          diagnosis: string | null
          icd_code: string | null
          id: string
          is_active: boolean | null
          name: string
          orders: Json
          physician_id: string
          trigger_icd_codes: string[]
          trigger_keywords: string[]
          updated_at: string
        }
        Insert: {
          auto_fire?: boolean
          created_at?: string
          description?: string | null
          diagnosis?: string | null
          icd_code?: string | null
          id?: string
          is_active?: boolean | null
          name: string
          orders?: Json
          physician_id: string
          trigger_icd_codes?: string[]
          trigger_keywords?: string[]
          updated_at?: string
        }
        Update: {
          auto_fire?: boolean
          created_at?: string
          description?: string | null
          diagnosis?: string | null
          icd_code?: string | null
          id?: string
          is_active?: boolean | null
          name?: string
          orders?: Json
          physician_id?: string
          trigger_icd_codes?: string[]
          trigger_keywords?: string[]
          updated_at?: string
        }
        Relationships: []
      }
      oscar_integration_settings: {
        Row: {
          base_url: string
          created_at: string
          oscar_provider_reference: string | null
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          base_url: string
          created_at?: string
          oscar_provider_reference?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          base_url?: string
          created_at?: string
          oscar_provider_reference?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "oscar_integration_settings_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_data_requests: {
        Row: {
          created_at: string
          details: string | null
          exported_on: string | null
          id: string
          kind: string
          patient_id: string
          physician_id: string
          province: string | null
          received_on: string
          requested_by: string
          responded_on: string | null
          response_note: string | null
          status: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          details?: string | null
          exported_on?: string | null
          id?: string
          kind: string
          patient_id: string
          physician_id: string
          province?: string | null
          received_on?: string
          requested_by?: string
          responded_on?: string | null
          response_note?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          details?: string | null
          exported_on?: string | null
          id?: string
          kind?: string
          patient_id?: string
          physician_id?: string
          province?: string | null
          received_on?: string
          requested_by?: string
          responded_on?: string | null
          response_note?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_data_requests_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_documents: {
        Row: {
          category: string | null
          description: string | null
          file_name: string
          file_path: string
          file_size: number
          file_type: string
          id: string
          patient_id: string | null
          patient_name: string
          physician_id: string
          uploaded_at: string
          withdrawn_at: string | null
        }
        Insert: {
          category?: string | null
          description?: string | null
          file_name: string
          file_path: string
          file_size: number
          file_type: string
          id?: string
          patient_id?: string | null
          patient_name: string
          physician_id: string
          uploaded_at?: string
          withdrawn_at?: string | null
        }
        Update: {
          category?: string | null
          description?: string | null
          file_name?: string
          file_path?: string
          file_size?: number
          file_type?: string
          id?: string
          patient_id?: string | null
          patient_name?: string
          physician_id?: string
          uploaded_at?: string
          withdrawn_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "patient_documents_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_feedback: {
        Row: {
          appointment_id: string | null
          comments: string | null
          created_at: string
          facility_rating: number | null
          id: string
          nps_score: number | null
          overall_rating: number | null
          patient_id: string | null
          practice_id: string | null
          provider_rating: number | null
          responded_at: string | null
          responded_by: string | null
          response_text: string | null
          staff_rating: number | null
          wait_time_rating: number | null
          would_recommend: boolean | null
        }
        Insert: {
          appointment_id?: string | null
          comments?: string | null
          created_at?: string
          facility_rating?: number | null
          id?: string
          nps_score?: number | null
          overall_rating?: number | null
          patient_id?: string | null
          practice_id?: string | null
          provider_rating?: number | null
          responded_at?: string | null
          responded_by?: string | null
          response_text?: string | null
          staff_rating?: number | null
          wait_time_rating?: number | null
          would_recommend?: boolean | null
        }
        Update: {
          appointment_id?: string | null
          comments?: string | null
          created_at?: string
          facility_rating?: number | null
          id?: string
          nps_score?: number | null
          overall_rating?: number | null
          patient_id?: string | null
          practice_id?: string | null
          provider_rating?: number | null
          responded_at?: string | null
          responded_by?: string | null
          response_text?: string | null
          staff_rating?: number | null
          wait_time_rating?: number | null
          would_recommend?: boolean | null
        }
        Relationships: [
          {
            foreignKeyName: "patient_feedback_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_feedback_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_feedback_practice_id_fkey"
            columns: ["practice_id"]
            isOneToOne: false
            referencedRelation: "practices"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_instructions: {
        Row: {
          content_version: number
          created_at: string
          error: string | null
          id: string
          language: string
          note_id: string | null
          patient_id: string
          physician_id: string | null
          released_at: string | null
          released_to_patient: boolean
          source_text: string
          status: string
          title: string
          translated_text: string | null
          updated_at: string
        }
        Insert: {
          content_version?: number
          created_at?: string
          error?: string | null
          id?: string
          language: string
          note_id?: string | null
          patient_id: string
          physician_id?: string | null
          released_at?: string | null
          released_to_patient?: boolean
          source_text: string
          status?: string
          title: string
          translated_text?: string | null
          updated_at?: string
        }
        Update: {
          content_version?: number
          created_at?: string
          error?: string | null
          id?: string
          language?: string
          note_id?: string | null
          patient_id?: string
          physician_id?: string | null
          released_at?: string | null
          released_to_patient?: boolean
          source_text?: string
          status?: string
          title?: string
          translated_text?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_instructions_note_id_fkey"
            columns: ["note_id"]
            isOneToOne: false
            referencedRelation: "patient_notes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_instructions_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_instructions_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_insurance: {
        Row: {
          copay_amount: number | null
          created_at: string
          deductible_amount: number | null
          effective_date: string | null
          group_number: string | null
          id: string
          insurance_phone: string | null
          is_primary: boolean
          member_id: string
          notes: string | null
          patient_id: string
          payer_id: string | null
          payer_name: string
          physician_id: string
          plan_type: string | null
          relationship_to_patient: string | null
          subscriber_dob: string | null
          subscriber_name: string | null
          termination_date: string | null
          updated_at: string
        }
        Insert: {
          copay_amount?: number | null
          created_at?: string
          deductible_amount?: number | null
          effective_date?: string | null
          group_number?: string | null
          id?: string
          insurance_phone?: string | null
          is_primary?: boolean
          member_id: string
          notes?: string | null
          patient_id: string
          payer_id?: string | null
          payer_name: string
          physician_id: string
          plan_type?: string | null
          relationship_to_patient?: string | null
          subscriber_dob?: string | null
          subscriber_name?: string | null
          termination_date?: string | null
          updated_at?: string
        }
        Update: {
          copay_amount?: number | null
          created_at?: string
          deductible_amount?: number | null
          effective_date?: string | null
          group_number?: string | null
          id?: string
          insurance_phone?: string | null
          is_primary?: boolean
          member_id?: string
          notes?: string | null
          patient_id?: string
          payer_id?: string | null
          payer_name?: string
          physician_id?: string
          plan_type?: string | null
          relationship_to_patient?: string | null
          subscriber_dob?: string | null
          subscriber_name?: string | null
          termination_date?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_insurance_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_notes: {
        Row: {
          ai_draft: string | null
          appointment_id: string | null
          audio_duration_seconds: number | null
          audio_path: string | null
          chief_complaint: string | null
          content_hash: string | null
          created_at: string
          diagnosis: string | null
          encounter_language: string | null
          follow_up_date: string | null
          id: string
          intake_context: Json | null
          note_language: string | null
          notes: string | null
          patient_id: string | null
          patient_name: string
          physician_id: string
          regenerated_at: string | null
          rejection_reason: string | null
          sections: Json | null
          signed_at: string | null
          signed_by: string | null
          status: string
          template_name: string | null
          transcript: string | null
          transcript_turns: Json | null
          treatment_plan: string | null
          updated_at: string
          version: number
        }
        Insert: {
          ai_draft?: string | null
          appointment_id?: string | null
          audio_duration_seconds?: number | null
          audio_path?: string | null
          chief_complaint?: string | null
          content_hash?: string | null
          created_at?: string
          diagnosis?: string | null
          encounter_language?: string | null
          follow_up_date?: string | null
          id?: string
          intake_context?: Json | null
          note_language?: string | null
          notes?: string | null
          patient_id?: string | null
          patient_name: string
          physician_id: string
          regenerated_at?: string | null
          rejection_reason?: string | null
          sections?: Json | null
          signed_at?: string | null
          signed_by?: string | null
          status?: string
          template_name?: string | null
          transcript?: string | null
          transcript_turns?: Json | null
          treatment_plan?: string | null
          updated_at?: string
          version?: number
        }
        Update: {
          ai_draft?: string | null
          appointment_id?: string | null
          audio_duration_seconds?: number | null
          audio_path?: string | null
          chief_complaint?: string | null
          content_hash?: string | null
          created_at?: string
          diagnosis?: string | null
          encounter_language?: string | null
          follow_up_date?: string | null
          id?: string
          intake_context?: Json | null
          note_language?: string | null
          notes?: string | null
          patient_id?: string | null
          patient_name?: string
          physician_id?: string
          regenerated_at?: string | null
          rejection_reason?: string | null
          sections?: Json | null
          signed_at?: string | null
          signed_by?: string | null
          status?: string
          template_name?: string | null
          transcript?: string | null
          transcript_turns?: Json | null
          treatment_plan?: string | null
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "patient_notes_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_notes_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_notes_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_notes_signed_by_fkey"
            columns: ["signed_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_payments: {
        Row: {
          amount: number
          card_last_four: string | null
          claim_id: string | null
          created_at: string
          id: string
          notes: string | null
          patient_id: string
          payment_method: string
          reference_number: string | null
          status: string
        }
        Insert: {
          amount: number
          card_last_four?: string | null
          claim_id?: string | null
          created_at?: string
          id?: string
          notes?: string | null
          patient_id: string
          payment_method?: string
          reference_number?: string | null
          status?: string
        }
        Update: {
          amount?: number
          card_last_four?: string | null
          claim_id?: string | null
          created_at?: string
          id?: string
          notes?: string | null
          patient_id?: string
          payment_method?: string
          reference_number?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_payments_claim_id_fkey"
            columns: ["claim_id"]
            isOneToOne: false
            referencedRelation: "claims"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_payments_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_portal_accounts: {
        Row: {
          created_at: string
          email: string
          id: string
          is_active: boolean
          last_login_at: string | null
          patient_id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          email: string
          id?: string
          is_active?: boolean
          last_login_at?: string | null
          patient_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          email?: string
          id?: string
          is_active?: boolean
          last_login_at?: string | null
          patient_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_portal_accounts_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_problems: {
        Row: {
          created_at: string
          icd_code: string | null
          id: string
          notes: string | null
          onset_date: string | null
          patient_id: string | null
          patient_name: string
          physician_id: string
          problem_name: string
          resolution_date: string | null
          severity: string | null
          status: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          icd_code?: string | null
          id?: string
          notes?: string | null
          onset_date?: string | null
          patient_id?: string | null
          patient_name: string
          physician_id: string
          problem_name: string
          resolution_date?: string | null
          severity?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          icd_code?: string | null
          id?: string
          notes?: string | null
          onset_date?: string | null
          patient_id?: string | null
          patient_name?: string
          physician_id?: string
          problem_name?: string
          resolution_date?: string | null
          severity?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_problems_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_risk_scores: {
        Row: {
          calculated_at: string | null
          created_at: string | null
          factors: Json | null
          id: string
          patient_id: string | null
          patient_name: string
          physician_id: string
          risk_level: string
          score_type: string
          score_value: number | null
          updated_at: string | null
        }
        Insert: {
          calculated_at?: string | null
          created_at?: string | null
          factors?: Json | null
          id?: string
          patient_id?: string | null
          patient_name: string
          physician_id: string
          risk_level?: string
          score_type: string
          score_value?: number | null
          updated_at?: string | null
        }
        Update: {
          calculated_at?: string | null
          created_at?: string | null
          factors?: Json | null
          id?: string
          patient_id?: string | null
          patient_name?: string
          physician_id?: string
          risk_level?: string
          score_type?: string
          score_value?: number | null
          updated_at?: string | null
        }
        Relationships: []
      }
      patients: {
        Row: {
          address: string | null
          ai_processing_consent_kind: string | null
          ai_processing_consented_at: string | null
          allergies: string[] | null
          archive_reason: string | null
          archived_at: string | null
          archived_by: string | null
          contact_time_preference: string | null
          created_at: string
          current_medications: string[] | null
          date_of_birth: string | null
          email: string | null
          emergency_contact_name: string | null
          emergency_contact_phone: string | null
          external_reference: string | null
          first_name: string
          gender: string | null
          health_card_number: string | null
          health_card_province: string | null
          id: string
          language_preference: string | null
          last_name: string
          legal_hold: boolean
          marketing_opt_out: boolean | null
          medical_history: string[] | null
          phone: string | null
          photo_url: string | null
          physician_id: string
          preferred_contact_method: string | null
          retention_until: string | null
          updated_at: string
          us_state: string | null
          us_zip: string | null
        }
        Insert: {
          address?: string | null
          ai_processing_consent_kind?: string | null
          ai_processing_consented_at?: string | null
          allergies?: string[] | null
          archive_reason?: string | null
          archived_at?: string | null
          archived_by?: string | null
          contact_time_preference?: string | null
          created_at?: string
          current_medications?: string[] | null
          date_of_birth?: string | null
          email?: string | null
          emergency_contact_name?: string | null
          emergency_contact_phone?: string | null
          external_reference?: string | null
          first_name: string
          gender?: string | null
          health_card_number?: string | null
          health_card_province?: string | null
          id?: string
          language_preference?: string | null
          last_name: string
          legal_hold?: boolean
          marketing_opt_out?: boolean | null
          medical_history?: string[] | null
          phone?: string | null
          photo_url?: string | null
          physician_id: string
          preferred_contact_method?: string | null
          retention_until?: string | null
          updated_at?: string
          us_state?: string | null
          us_zip?: string | null
        }
        Update: {
          address?: string | null
          ai_processing_consent_kind?: string | null
          ai_processing_consented_at?: string | null
          allergies?: string[] | null
          archive_reason?: string | null
          archived_at?: string | null
          archived_by?: string | null
          contact_time_preference?: string | null
          created_at?: string
          current_medications?: string[] | null
          date_of_birth?: string | null
          email?: string | null
          emergency_contact_name?: string | null
          emergency_contact_phone?: string | null
          external_reference?: string | null
          first_name?: string
          gender?: string | null
          health_card_number?: string | null
          health_card_province?: string | null
          id?: string
          language_preference?: string | null
          last_name?: string
          legal_hold?: boolean
          marketing_opt_out?: boolean | null
          medical_history?: string[] | null
          phone?: string | null
          photo_url?: string | null
          physician_id?: string
          preferred_contact_method?: string | null
          retention_until?: string | null
          updated_at?: string
          us_state?: string | null
          us_zip?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "patients_archived_by_fkey"
            columns: ["archived_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patients_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      payers: {
        Row: {
          address: string | null
          created_at: string
          electronic_payer_id: string | null
          email: string | null
          fax: string | null
          id: string
          is_active: boolean
          name: string
          notes: string | null
          payer_id: string | null
          phone: string | null
          physician_id: string
          updated_at: string
          website: string | null
        }
        Insert: {
          address?: string | null
          created_at?: string
          electronic_payer_id?: string | null
          email?: string | null
          fax?: string | null
          id?: string
          is_active?: boolean
          name: string
          notes?: string | null
          payer_id?: string | null
          phone?: string | null
          physician_id: string
          updated_at?: string
          website?: string | null
        }
        Update: {
          address?: string | null
          created_at?: string
          electronic_payer_id?: string | null
          email?: string | null
          fax?: string | null
          id?: string
          is_active?: boolean
          name?: string
          notes?: string | null
          payer_id?: string | null
          phone?: string | null
          physician_id?: string
          updated_at?: string
          website?: string | null
        }
        Relationships: []
      }
      payment_plans: {
        Row: {
          created_at: string
          id: string
          installments_paid: number | null
          monthly_amount: number
          next_payment_date: string | null
          notes: string | null
          num_installments: number
          patient_id: string | null
          patient_name: string
          physician_id: string
          remaining_balance: number
          start_date: string
          status: string | null
          total_amount: number
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          installments_paid?: number | null
          monthly_amount: number
          next_payment_date?: string | null
          notes?: string | null
          num_installments: number
          patient_id?: string | null
          patient_name: string
          physician_id: string
          remaining_balance: number
          start_date: string
          status?: string | null
          total_amount: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          installments_paid?: number | null
          monthly_amount?: number
          next_payment_date?: string | null
          notes?: string | null
          num_installments?: number
          patient_id?: string | null
          patient_name?: string
          physician_id?: string
          remaining_balance?: number
          start_date?: string
          status?: string | null
          total_amount?: number
          updated_at?: string
        }
        Relationships: []
      }
      pgx_panels: {
        Row: {
          created_at: string
          id: string
          lab: string | null
          notes: string | null
          patient_id: string
          physician_id: string | null
          reported_at: string | null
          results: Json
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          lab?: string | null
          notes?: string | null
          patient_id: string
          physician_id?: string | null
          reported_at?: string | null
          results?: Json
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          lab?: string | null
          notes?: string | null
          patient_id?: string
          physician_id?: string | null
          reported_at?: string | null
          results?: Json
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pgx_panels_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pgx_panels_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      pilot_metric_events: {
        Row: {
          chars: number | null
          created_at: string
          duration_ms: number | null
          duration_sessions: number | null
          edited_sections: number | null
          error_code: string | null
          event: string
          format_change: string | null
          id: string
          length_change: string | null
          note_id: string | null
          physician_id: string
          problem_kind: string | null
          problem_screen: string | null
          retained_ratio: number | null
          session_id: string | null
        }
        Insert: {
          chars?: number | null
          created_at?: string
          duration_ms?: number | null
          duration_sessions?: number | null
          edited_sections?: number | null
          error_code?: string | null
          event: string
          format_change?: string | null
          id?: string
          length_change?: string | null
          note_id?: string | null
          physician_id: string
          problem_kind?: string | null
          problem_screen?: string | null
          retained_ratio?: number | null
          session_id?: string | null
        }
        Update: {
          chars?: number | null
          created_at?: string
          duration_ms?: number | null
          duration_sessions?: number | null
          edited_sections?: number | null
          error_code?: string | null
          event?: string
          format_change?: string | null
          id?: string
          length_change?: string | null
          note_id?: string | null
          physician_id?: string
          problem_kind?: string | null
          problem_screen?: string | null
          retained_ratio?: number | null
          session_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "pilot_metric_events_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      pinned_patients: {
        Row: {
          id: string
          patient_id: string
          physician_id: string
          pinned_at: string
        }
        Insert: {
          id?: string
          patient_id: string
          physician_id: string
          pinned_at?: string
        }
        Update: {
          id?: string
          patient_id?: string
          physician_id?: string
          pinned_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pinned_patients_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      portal_messages: {
        Row: {
          category: string | null
          content: string
          created_at: string
          id: string
          is_read: boolean
          patient_id: string
          physician_id: string
          read_at: string | null
          reply_to_message_id: string | null
          sender_type: string
          subject: string
          suggested_reply: string | null
          thread_root_id: string
          triaged_at: string | null
          urgency: string | null
        }
        Insert: {
          category?: string | null
          content: string
          created_at?: string
          id?: string
          is_read?: boolean
          patient_id: string
          physician_id: string
          read_at?: string | null
          reply_to_message_id?: string | null
          sender_type: string
          subject: string
          suggested_reply?: string | null
          thread_root_id: string
          triaged_at?: string | null
          urgency?: string | null
        }
        Update: {
          category?: string | null
          content?: string
          created_at?: string
          id?: string
          is_read?: boolean
          patient_id?: string
          physician_id?: string
          read_at?: string | null
          reply_to_message_id?: string | null
          sender_type?: string
          subject?: string
          suggested_reply?: string | null
          thread_root_id?: string
          triaged_at?: string | null
          urgency?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "portal_messages_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "portal_messages_reply_to_message_id_fkey"
            columns: ["reply_to_message_id"]
            isOneToOne: false
            referencedRelation: "portal_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "portal_messages_thread_root_id_fkey"
            columns: ["thread_root_id"]
            isOneToOne: false
            referencedRelation: "portal_messages"
            referencedColumns: ["id"]
          },
        ]
      }
      practice_locations: {
        Row: {
          address: string | null
          created_at: string
          email: string | null
          fax: string | null
          id: string
          is_primary: boolean | null
          name: string
          operating_hours: Json | null
          phone: string | null
          practice_id: string | null
          timezone: string | null
          updated_at: string
        }
        Insert: {
          address?: string | null
          created_at?: string
          email?: string | null
          fax?: string | null
          id?: string
          is_primary?: boolean | null
          name: string
          operating_hours?: Json | null
          phone?: string | null
          practice_id?: string | null
          timezone?: string | null
          updated_at?: string
        }
        Update: {
          address?: string | null
          created_at?: string
          email?: string | null
          fax?: string | null
          id?: string
          is_primary?: boolean | null
          name?: string
          operating_hours?: Json | null
          phone?: string | null
          practice_id?: string | null
          timezone?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "practice_locations_practice_id_fkey"
            columns: ["practice_id"]
            isOneToOne: false
            referencedRelation: "practices"
            referencedColumns: ["id"]
          },
        ]
      }
      practice_members: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          joined_at: string
          practice_id: string
          role: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          joined_at?: string
          practice_id: string
          role?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          joined_at?: string
          practice_id?: string
          role?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "practice_members_practice_id_fkey"
            columns: ["practice_id"]
            isOneToOne: false
            referencedRelation: "practices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "practice_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      practices: {
        Row: {
          address: string | null
          country: string
          created_at: string
          created_by: string | null
          currency: string
          diagnosis_system: string
          email: string | null
          fee_schedule: string | null
          id: string
          name: string
          npi: string | null
          phone: string | null
          procedure_system: string
          subdivision: string | null
          tax_id: string | null
          taxonomy_code: string | null
          updated_at: string
          website: string | null
        }
        Insert: {
          address?: string | null
          country?: string
          created_at?: string
          created_by?: string | null
          currency?: string
          diagnosis_system?: string
          email?: string | null
          fee_schedule?: string | null
          id?: string
          name: string
          npi?: string | null
          phone?: string | null
          procedure_system?: string
          subdivision?: string | null
          tax_id?: string | null
          taxonomy_code?: string | null
          updated_at?: string
          website?: string | null
        }
        Update: {
          address?: string | null
          country?: string
          created_at?: string
          created_by?: string | null
          currency?: string
          diagnosis_system?: string
          email?: string | null
          fee_schedule?: string | null
          id?: string
          name?: string
          npi?: string | null
          phone?: string | null
          procedure_system?: string
          subdivision?: string | null
          tax_id?: string | null
          taxonomy_code?: string | null
          updated_at?: string
          website?: string | null
        }
        Relationships: []
      }
      prescriptions: {
        Row: {
          created_at: string
          dosage: string
          duration: string | null
          expiration_date: string | null
          frequency: string
          id: string
          instructions: string | null
          last_refill_date: string | null
          medication_name: string
          patient_id: string | null
          patient_name: string
          physician_id: string
          quantity: number | null
          refills: number | null
          refills_remaining: number | null
          status: string | null
          warnings: string[] | null
        }
        Insert: {
          created_at?: string
          dosage: string
          duration?: string | null
          expiration_date?: string | null
          frequency: string
          id?: string
          instructions?: string | null
          last_refill_date?: string | null
          medication_name: string
          patient_id?: string | null
          patient_name: string
          physician_id: string
          quantity?: number | null
          refills?: number | null
          refills_remaining?: number | null
          status?: string | null
          warnings?: string[] | null
        }
        Update: {
          created_at?: string
          dosage?: string
          duration?: string | null
          expiration_date?: string | null
          frequency?: string
          id?: string
          instructions?: string | null
          last_refill_date?: string | null
          medication_name?: string
          patient_id?: string | null
          patient_name?: string
          physician_id?: string
          quantity?: number | null
          refills?: number | null
          refills_remaining?: number | null
          status?: string | null
          warnings?: string[] | null
        }
        Relationships: [
          {
            foreignKeyName: "prescriptions_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prescriptions_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      prior_authorizations: {
        Row: {
          appeal_notes: string | null
          created_at: string | null
          denial_reason: string | null
          id: string
          medication_name: string
          notes: string | null
          patient_id: string | null
          patient_name: string
          physician_id: string
          prescription_id: string | null
          response_at: string | null
          status: string
          submitted_at: string | null
          updated_at: string | null
        }
        Insert: {
          appeal_notes?: string | null
          created_at?: string | null
          denial_reason?: string | null
          id?: string
          medication_name: string
          notes?: string | null
          patient_id?: string | null
          patient_name: string
          physician_id: string
          prescription_id?: string | null
          response_at?: string | null
          status?: string
          submitted_at?: string | null
          updated_at?: string | null
        }
        Update: {
          appeal_notes?: string | null
          created_at?: string | null
          denial_reason?: string | null
          id?: string
          medication_name?: string
          notes?: string | null
          patient_id?: string | null
          patient_name?: string
          physician_id?: string
          prescription_id?: string | null
          response_at?: string | null
          status?: string
          submitted_at?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      privacy_breaches: {
        Row: {
          closed_on: string | null
          containment: string | null
          created_at: string
          discovered_on: string
          harm_rationale: string | null
          id: string
          information_involved: string | null
          ipc_criteria_met: boolean | null
          kind: string
          occurred_on: string | null
          patients_notified_on: string | null
          people_affected: number | null
          physician_id: string
          province: string | null
          regulator_notified_on: string | null
          regulator_reference: string | null
          significant_harm: string
          summary: string
          updated_at: string
        }
        Insert: {
          closed_on?: string | null
          containment?: string | null
          created_at?: string
          discovered_on: string
          harm_rationale?: string | null
          id?: string
          information_involved?: string | null
          ipc_criteria_met?: boolean | null
          kind: string
          occurred_on?: string | null
          patients_notified_on?: string | null
          people_affected?: number | null
          physician_id: string
          province?: string | null
          regulator_notified_on?: string | null
          regulator_reference?: string | null
          significant_harm?: string
          summary: string
          updated_at?: string
        }
        Update: {
          closed_on?: string | null
          containment?: string | null
          created_at?: string
          discovered_on?: string
          harm_rationale?: string | null
          id?: string
          information_involved?: string | null
          ipc_criteria_met?: boolean | null
          kind?: string
          occurred_on?: string | null
          patients_notified_on?: string | null
          people_affected?: number | null
          physician_id?: string
          province?: string | null
          regulator_notified_on?: string | null
          regulator_reference?: string | null
          significant_harm?: string
          summary?: string
          updated_at?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          backup_codes: string[] | null
          country: string | null
          created_at: string
          default_pdf_template: string
          encounter_audio_retention_days: number | null
          favorite_pdf_templates: string[]
          featured_region: string
          full_name: string | null
          id: string
          identity_verified: boolean
          identity_verified_at: string | null
          individual_npi: string | null
          license_number: string | null
          licensing_college: string | null
          note_section_order: string[]
          note_style_format: string
          note_style_length: string
          note_style_organization: string
          province: string | null
          session_timeout_minutes: number | null
          specialty: string | null
          two_factor_enabled: boolean | null
          two_factor_last_step: number | null
          two_factor_secret: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          backup_codes?: string[] | null
          country?: string | null
          created_at?: string
          default_pdf_template?: string
          encounter_audio_retention_days?: number | null
          favorite_pdf_templates?: string[]
          featured_region?: string
          full_name?: string | null
          id?: string
          identity_verified?: boolean
          identity_verified_at?: string | null
          individual_npi?: string | null
          license_number?: string | null
          licensing_college?: string | null
          note_section_order?: string[]
          note_style_format?: string
          note_style_length?: string
          note_style_organization?: string
          province?: string | null
          session_timeout_minutes?: number | null
          specialty?: string | null
          two_factor_enabled?: boolean | null
          two_factor_last_step?: number | null
          two_factor_secret?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          backup_codes?: string[] | null
          country?: string | null
          created_at?: string
          default_pdf_template?: string
          encounter_audio_retention_days?: number | null
          favorite_pdf_templates?: string[]
          featured_region?: string
          full_name?: string | null
          id?: string
          identity_verified?: boolean
          identity_verified_at?: string | null
          individual_npi?: string | null
          license_number?: string | null
          licensing_college?: string | null
          note_section_order?: string[]
          note_style_format?: string
          note_style_length?: string
          note_style_organization?: string
          province?: string | null
          session_timeout_minutes?: number | null
          specialty?: string | null
          two_factor_enabled?: boolean | null
          two_factor_last_step?: number | null
          two_factor_secret?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "profiles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      provider_credentials: {
        Row: {
          created_at: string
          credential_name: string
          credential_number: string | null
          credential_type: string
          document_url: string | null
          expiration_date: string | null
          id: string
          issue_date: string | null
          issuing_body: string | null
          notes: string | null
          physician_id: string
          reminder_days: number | null
          status: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          credential_name: string
          credential_number?: string | null
          credential_type: string
          document_url?: string | null
          expiration_date?: string | null
          id?: string
          issue_date?: string | null
          issuing_body?: string | null
          notes?: string | null
          physician_id: string
          reminder_days?: number | null
          status?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          credential_name?: string
          credential_number?: string | null
          credential_type?: string
          document_url?: string | null
          expiration_date?: string | null
          id?: string
          issue_date?: string | null
          issuing_body?: string | null
          notes?: string | null
          physician_id?: string
          reminder_days?: number | null
          status?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      provider_messages: {
        Row: {
          content: string
          created_at: string
          id: string
          is_read: boolean | null
          parent_message_id: string | null
          patient_id: string | null
          practice_id: string | null
          priority: string | null
          read_at: string | null
          recipient_id: string
          sender_id: string
          subject: string
        }
        Insert: {
          content: string
          created_at?: string
          id?: string
          is_read?: boolean | null
          parent_message_id?: string | null
          patient_id?: string | null
          practice_id?: string | null
          priority?: string | null
          read_at?: string | null
          recipient_id: string
          sender_id: string
          subject: string
        }
        Update: {
          content?: string
          created_at?: string
          id?: string
          is_read?: boolean | null
          parent_message_id?: string | null
          patient_id?: string | null
          practice_id?: string | null
          priority?: string | null
          read_at?: string | null
          recipient_id?: string
          sender_id?: string
          subject?: string
        }
        Relationships: [
          {
            foreignKeyName: "provider_messages_parent_message_id_fkey"
            columns: ["parent_message_id"]
            isOneToOne: false
            referencedRelation: "provider_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "provider_messages_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "provider_messages_practice_id_fkey"
            columns: ["practice_id"]
            isOneToOne: false
            referencedRelation: "practices"
            referencedColumns: ["id"]
          },
        ]
      }
      provider_productivity: {
        Row: {
          appointment_id: string | null
          charge_amount: number | null
          cpt_code: string | null
          created_at: string
          id: string
          patient_id: string | null
          patient_name: string | null
          physician_id: string
          rvu_malpractice: number | null
          rvu_practice: number | null
          rvu_total: number | null
          rvu_work: number | null
          visit_date: string
          visit_duration_minutes: number | null
        }
        Insert: {
          appointment_id?: string | null
          charge_amount?: number | null
          cpt_code?: string | null
          created_at?: string
          id?: string
          patient_id?: string | null
          patient_name?: string | null
          physician_id: string
          rvu_malpractice?: number | null
          rvu_practice?: number | null
          rvu_total?: number | null
          rvu_work?: number | null
          visit_date: string
          visit_duration_minutes?: number | null
        }
        Update: {
          appointment_id?: string | null
          charge_amount?: number | null
          cpt_code?: string | null
          created_at?: string
          id?: string
          patient_id?: string | null
          patient_name?: string | null
          physician_id?: string
          rvu_malpractice?: number | null
          rvu_practice?: number | null
          rvu_total?: number | null
          rvu_work?: number | null
          visit_date?: string
          visit_duration_minutes?: number | null
        }
        Relationships: []
      }
      psych_consult_reviews: {
        Row: {
          caseload_id: string | null
          consultant_id: string | null
          created_at: string | null
          follow_up_plan: string | null
          id: string
          medication_adjustment: string | null
          patient_id: string
          physician_id: string | null
          recommendation: string | null
          review_date: string | null
          status: string
          updated_at: string | null
        }
        Insert: {
          caseload_id?: string | null
          consultant_id?: string | null
          created_at?: string | null
          follow_up_plan?: string | null
          id?: string
          medication_adjustment?: string | null
          patient_id: string
          physician_id?: string | null
          recommendation?: string | null
          review_date?: string | null
          status?: string
          updated_at?: string | null
        }
        Update: {
          caseload_id?: string | null
          consultant_id?: string | null
          created_at?: string | null
          follow_up_plan?: string | null
          id?: string
          medication_adjustment?: string | null
          patient_id?: string
          physician_id?: string | null
          recommendation?: string | null
          review_date?: string | null
          status?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "psych_consult_reviews_caseload_id_fkey"
            columns: ["caseload_id"]
            isOneToOne: false
            referencedRelation: "bhm_caseload"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "psych_consult_reviews_consultant_id_fkey"
            columns: ["consultant_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "psych_consult_reviews_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "psych_consult_reviews_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      recall_list: {
        Row: {
          attempts: number | null
          contact_method: string | null
          created_at: string
          due_date: string
          id: string
          last_contact_date: string | null
          last_visit_date: string | null
          notes: string | null
          patient_id: string | null
          patient_name: string
          physician_id: string
          recall_type: string
          status: string | null
          updated_at: string
        }
        Insert: {
          attempts?: number | null
          contact_method?: string | null
          created_at?: string
          due_date: string
          id?: string
          last_contact_date?: string | null
          last_visit_date?: string | null
          notes?: string | null
          patient_id?: string | null
          patient_name: string
          physician_id: string
          recall_type?: string
          status?: string | null
          updated_at?: string
        }
        Update: {
          attempts?: number | null
          contact_method?: string | null
          created_at?: string
          due_date?: string
          id?: string
          last_contact_date?: string | null
          last_visit_date?: string | null
          notes?: string | null
          patient_id?: string | null
          patient_name?: string
          physician_id?: string
          recall_type?: string
          status?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      referrals: {
        Row: {
          acknowledged_at: string | null
          chart_letter_id: string | null
          contact_id: string | null
          created_at: string
          icd_code: string | null
          id: string
          idempotency_key: string | null
          notes: string | null
          outcome: string | null
          patient_id: string | null
          patient_name: string
          physician_id: string
          provider_confirmed_at: string | null
          reason: string
          recipient_confirmed_at: string | null
          referring_provider: string | null
          report_document_id: string | null
          report_received_at: string | null
          report_summary: string | null
          scheduled_date: string | null
          sent_at: string | null
          specialist_name: string
          specialty: string
          status: string | null
          updated_at: string
          urgency: string | null
        }
        Insert: {
          acknowledged_at?: string | null
          chart_letter_id?: string | null
          contact_id?: string | null
          created_at?: string
          icd_code?: string | null
          id?: string
          idempotency_key?: string | null
          notes?: string | null
          outcome?: string | null
          patient_id?: string | null
          patient_name: string
          physician_id: string
          provider_confirmed_at?: string | null
          reason: string
          recipient_confirmed_at?: string | null
          referring_provider?: string | null
          report_document_id?: string | null
          report_received_at?: string | null
          report_summary?: string | null
          scheduled_date?: string | null
          sent_at?: string | null
          specialist_name: string
          specialty: string
          status?: string | null
          updated_at?: string
          urgency?: string | null
        }
        Update: {
          acknowledged_at?: string | null
          chart_letter_id?: string | null
          contact_id?: string | null
          created_at?: string
          icd_code?: string | null
          id?: string
          idempotency_key?: string | null
          notes?: string | null
          outcome?: string | null
          patient_id?: string | null
          patient_name?: string
          physician_id?: string
          provider_confirmed_at?: string | null
          reason?: string
          recipient_confirmed_at?: string | null
          referring_provider?: string | null
          report_document_id?: string | null
          report_received_at?: string | null
          report_summary?: string | null
          scheduled_date?: string | null
          sent_at?: string | null
          specialist_name?: string
          specialty?: string
          status?: string | null
          updated_at?: string
          urgency?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "referrals_chart_letter_id_fkey"
            columns: ["chart_letter_id"]
            isOneToOne: false
            referencedRelation: "chart_letters"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "referrals_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "referral_contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "referrals_report_document_id_fkey"
            columns: ["report_document_id"]
            isOneToOne: false
            referencedRelation: "patient_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      role_permissions: {
        Row: {
          created_at: string
          id: string
          permission: string
          role: string
        }
        Insert: {
          created_at?: string
          id?: string
          permission: string
          role: string
        }
        Update: {
          created_at?: string
          id?: string
          permission?: string
          role?: string
        }
        Relationships: []
      }
      rpm_alerts: {
        Row: {
          acknowledged_at: string | null
          alert_type: string
          created_at: string | null
          enrollment_id: string
          id: string
          message: string
          patient_id: string
          resolved_at: string | null
          severity: string
          status: string
          triggered_at: string | null
        }
        Insert: {
          acknowledged_at?: string | null
          alert_type: string
          created_at?: string | null
          enrollment_id: string
          id?: string
          message: string
          patient_id: string
          resolved_at?: string | null
          severity?: string
          status?: string
          triggered_at?: string | null
        }
        Update: {
          acknowledged_at?: string | null
          alert_type?: string
          created_at?: string | null
          enrollment_id?: string
          id?: string
          message?: string
          patient_id?: string
          resolved_at?: string | null
          severity?: string
          status?: string
          triggered_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "rpm_alerts_enrollment_id_fkey"
            columns: ["enrollment_id"]
            isOneToOne: false
            referencedRelation: "rpm_enrollments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "rpm_alerts_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      rpm_enrollments: {
        Row: {
          billing_code: string | null
          created_at: string | null
          device_name: string | null
          device_type: string
          enrollment_date: string | null
          expected_duration_days: number | null
          id: string
          notes: string | null
          patient_id: string
          physician_id: string | null
          status: string
          target_readings_per_day: number | null
          total_care_minutes: number
          updated_at: string | null
        }
        Insert: {
          billing_code?: string | null
          created_at?: string | null
          device_name?: string | null
          device_type: string
          enrollment_date?: string | null
          expected_duration_days?: number | null
          id?: string
          notes?: string | null
          patient_id: string
          physician_id?: string | null
          status?: string
          target_readings_per_day?: number | null
          total_care_minutes?: number
          updated_at?: string | null
        }
        Update: {
          billing_code?: string | null
          created_at?: string | null
          device_name?: string | null
          device_type?: string
          enrollment_date?: string | null
          expected_duration_days?: number | null
          id?: string
          notes?: string | null
          patient_id?: string
          physician_id?: string | null
          status?: string
          target_readings_per_day?: number | null
          total_care_minutes?: number
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "rpm_enrollments_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "rpm_enrollments_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      rpm_readings: {
        Row: {
          blood_glucose: number | null
          created_at: string | null
          diastolic: number | null
          enrollment_id: string
          heart_rate: number | null
          id: string
          is_manual_entry: boolean | null
          notes: string | null
          oxygen_saturation: number | null
          patient_id: string
          recorded_at: string | null
          systolic: number | null
          temperature: number | null
          weight: number | null
        }
        Insert: {
          blood_glucose?: number | null
          created_at?: string | null
          diastolic?: number | null
          enrollment_id: string
          heart_rate?: number | null
          id?: string
          is_manual_entry?: boolean | null
          notes?: string | null
          oxygen_saturation?: number | null
          patient_id: string
          recorded_at?: string | null
          systolic?: number | null
          temperature?: number | null
          weight?: number | null
        }
        Update: {
          blood_glucose?: number | null
          created_at?: string | null
          diastolic?: number | null
          enrollment_id?: string
          heart_rate?: number | null
          id?: string
          is_manual_entry?: boolean | null
          notes?: string | null
          oxygen_saturation?: number | null
          patient_id?: string
          recorded_at?: string | null
          systolic?: number | null
          temperature?: number | null
          weight?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "rpm_readings_enrollment_id_fkey"
            columns: ["enrollment_id"]
            isOneToOne: false
            referencedRelation: "rpm_enrollments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "rpm_readings_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      saved_searches: {
        Row: {
          created_at: string
          id: string
          last_used_at: string
          physician_id: string
          query: string
          updated_at: string
          use_count: number
        }
        Insert: {
          created_at?: string
          id?: string
          last_used_at?: string
          physician_id: string
          query: string
          updated_at?: string
          use_count?: number
        }
        Update: {
          created_at?: string
          id?: string
          last_used_at?: string
          physician_id?: string
          query?: string
          updated_at?: string
          use_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "saved_searches_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      sdoh_factors: {
        Row: {
          created_at: string | null
          description: string | null
          factor_type: string
          first_identified_at: string | null
          id: string
          patient_id: string
          resolved_at: string | null
          severity: string
          status: string
          updated_at: string | null
          z_code: string | null
        }
        Insert: {
          created_at?: string | null
          description?: string | null
          factor_type: string
          first_identified_at?: string | null
          id?: string
          patient_id: string
          resolved_at?: string | null
          severity?: string
          status?: string
          updated_at?: string | null
          z_code?: string | null
        }
        Update: {
          created_at?: string | null
          description?: string | null
          factor_type?: string
          first_identified_at?: string | null
          id?: string
          patient_id?: string
          resolved_at?: string | null
          severity?: string
          status?: string
          updated_at?: string | null
          z_code?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sdoh_factors_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      sdoh_referrals: {
        Row: {
          contact_date: string | null
          created_at: string | null
          factor_type: string
          id: string
          notes: string | null
          outcome: string | null
          patient_id: string
          referred_by: string | null
          resource_id: string | null
          status: string
          updated_at: string | null
        }
        Insert: {
          contact_date?: string | null
          created_at?: string | null
          factor_type: string
          id?: string
          notes?: string | null
          outcome?: string | null
          patient_id: string
          referred_by?: string | null
          resource_id?: string | null
          status?: string
          updated_at?: string | null
        }
        Update: {
          contact_date?: string | null
          created_at?: string | null
          factor_type?: string
          id?: string
          notes?: string | null
          outcome?: string | null
          patient_id?: string
          referred_by?: string | null
          resource_id?: string | null
          status?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sdoh_referrals_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sdoh_referrals_referred_by_fkey"
            columns: ["referred_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sdoh_referrals_resource_id_fkey"
            columns: ["resource_id"]
            isOneToOne: false
            referencedRelation: "community_resources"
            referencedColumns: ["id"]
          },
        ]
      }
      sdoh_screenings: {
        Row: {
          completed_at: string | null
          completed_by: string | null
          created_at: string | null
          id: string
          notes: string | null
          patient_id: string
          physician_id: string | null
          responses: Json
          risk_level: string | null
          screening_type: string
          total_score: number | null
        }
        Insert: {
          completed_at?: string | null
          completed_by?: string | null
          created_at?: string | null
          id?: string
          notes?: string | null
          patient_id: string
          physician_id?: string | null
          responses?: Json
          risk_level?: string | null
          screening_type?: string
          total_score?: number | null
        }
        Update: {
          completed_at?: string | null
          completed_by?: string | null
          created_at?: string | null
          id?: string
          notes?: string | null
          patient_id?: string
          physician_id?: string | null
          responses?: Json
          risk_level?: string | null
          screening_type?: string
          total_score?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "sdoh_screenings_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sdoh_screenings_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      smart_phrases: {
        Row: {
          created_at: string
          expansion: string
          id: string
          physician_id: string
          trigger: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          expansion: string
          id?: string
          physician_id: string
          trigger: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          expansion?: string
          id?: string
          physician_id?: string
          trigger?: string
          updated_at?: string
        }
        Relationships: []
      }
      staff_schedules: {
        Row: {
          created_at: string
          day_of_week: number
          end_time: string
          id: string
          is_available: boolean | null
          location_id: string | null
          notes: string | null
          practice_id: string | null
          staff_id: string
          staff_name: string
          start_time: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          day_of_week: number
          end_time: string
          id?: string
          is_available?: boolean | null
          location_id?: string | null
          notes?: string | null
          practice_id?: string | null
          staff_id: string
          staff_name: string
          start_time: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          day_of_week?: number
          end_time?: string
          id?: string
          is_available?: boolean | null
          location_id?: string | null
          notes?: string | null
          practice_id?: string | null
          staff_id?: string
          staff_name?: string
          start_time?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_schedules_practice_id_fkey"
            columns: ["practice_id"]
            isOneToOne: false
            referencedRelation: "practices"
            referencedColumns: ["id"]
          },
        ]
      }
      superbills: {
        Row: {
          appointment_id: string | null
          created_at: string
          diagnosis_codes: Json | null
          id: string
          notes: string | null
          patient_id: string | null
          patient_name: string
          physician_id: string
          procedure_codes: Json | null
          service_date: string
          status: string
          total_charges: number | null
          updated_at: string
        }
        Insert: {
          appointment_id?: string | null
          created_at?: string
          diagnosis_codes?: Json | null
          id?: string
          notes?: string | null
          patient_id?: string | null
          patient_name: string
          physician_id: string
          procedure_codes?: Json | null
          service_date: string
          status?: string
          total_charges?: number | null
          updated_at?: string
        }
        Update: {
          appointment_id?: string | null
          created_at?: string
          diagnosis_codes?: Json | null
          id?: string
          notes?: string | null
          patient_id?: string | null
          patient_name?: string
          physician_id?: string
          procedure_codes?: Json | null
          service_date?: string
          status?: string
          total_charges?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "superbills_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "superbills_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      tasks: {
        Row: {
          closure_note: string | null
          closure_outcome: string | null
          completed_at: string | null
          created_at: string
          description: string | null
          due_date: string | null
          id: string
          origin: string
          patient_id: string | null
          patient_name: string | null
          physician_id: string
          priority: string
          proposal_fingerprint: string | null
          reminder_acknowledged_on: string | null
          reminder_snoozed_until: string | null
          source_appointment_id: string | null
          source_note_id: string | null
          source_note_version: number | null
          source_quote: string | null
          source_reconciled_at: string | null
          status: string
          task_type: string
          title: string
          updated_at: string
        }
        Insert: {
          closure_note?: string | null
          closure_outcome?: string | null
          completed_at?: string | null
          created_at?: string
          description?: string | null
          due_date?: string | null
          id?: string
          origin?: string
          patient_id?: string | null
          patient_name?: string | null
          physician_id: string
          priority?: string
          proposal_fingerprint?: string | null
          reminder_acknowledged_on?: string | null
          reminder_snoozed_until?: string | null
          source_appointment_id?: string | null
          source_note_id?: string | null
          source_note_version?: number | null
          source_quote?: string | null
          source_reconciled_at?: string | null
          status?: string
          task_type?: string
          title: string
          updated_at?: string
        }
        Update: {
          closure_note?: string | null
          closure_outcome?: string | null
          completed_at?: string | null
          created_at?: string
          description?: string | null
          due_date?: string | null
          id?: string
          origin?: string
          patient_id?: string | null
          patient_name?: string | null
          physician_id?: string
          priority?: string
          proposal_fingerprint?: string | null
          reminder_acknowledged_on?: string | null
          reminder_snoozed_until?: string | null
          source_appointment_id?: string | null
          source_note_id?: string | null
          source_note_version?: number | null
          source_quote?: string | null
          source_reconciled_at?: string | null
          status?: string
          task_type?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tasks_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_source_appointment_id_fkey"
            columns: ["source_appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_source_note_id_fkey"
            columns: ["source_note_id"]
            isOneToOne: false
            referencedRelation: "patient_notes"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          role: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      vaccine_lots: {
        Row: {
          created_at: string
          expiry_date: string
          id: string
          initial_quantity: number
          location_id: string | null
          lot_number: string
          manufacturer: string | null
          physician_id: string
          practice_id: string | null
          quantity_on_hand: number
          updated_at: string
          vaccine: string
        }
        Insert: {
          created_at?: string
          expiry_date: string
          id?: string
          initial_quantity?: number
          location_id?: string | null
          lot_number: string
          manufacturer?: string | null
          physician_id: string
          practice_id?: string | null
          quantity_on_hand?: number
          updated_at?: string
          vaccine: string
        }
        Update: {
          created_at?: string
          expiry_date?: string
          id?: string
          initial_quantity?: number
          location_id?: string | null
          lot_number?: string
          manufacturer?: string | null
          physician_id?: string
          practice_id?: string | null
          quantity_on_hand?: number
          updated_at?: string
          vaccine?: string
        }
        Relationships: [
          {
            foreignKeyName: "vaccine_lots_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "practice_locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vaccine_lots_physician_id_fkey"
            columns: ["physician_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vaccine_lots_practice_id_fkey"
            columns: ["practice_id"]
            isOneToOne: false
            referencedRelation: "practices"
            referencedColumns: ["id"]
          },
        ]
      }
      vitals: {
        Row: {
          blood_pressure_diastolic: number | null
          blood_pressure_systolic: number | null
          correction_reason: string | null
          created_at: string | null
          critical_warning_acknowledged: boolean
          heart_rate: number | null
          height: number | null
          id: string
          measurement_source: string
          notes: string | null
          oxygen_saturation: number | null
          patient_id: string | null
          patient_name: string
          physician_id: string
          recorded_at: string
          respiratory_rate: number | null
          supersedes_id: string | null
          temperature: number | null
          updated_at: string | null
          weight: number | null
        }
        Insert: {
          blood_pressure_diastolic?: number | null
          blood_pressure_systolic?: number | null
          correction_reason?: string | null
          created_at?: string | null
          critical_warning_acknowledged?: boolean
          heart_rate?: number | null
          height?: number | null
          id?: string
          measurement_source?: string
          notes?: string | null
          oxygen_saturation?: number | null
          patient_id?: string | null
          patient_name: string
          physician_id: string
          recorded_at?: string
          respiratory_rate?: number | null
          supersedes_id?: string | null
          temperature?: number | null
          updated_at?: string | null
          weight?: number | null
        }
        Update: {
          blood_pressure_diastolic?: number | null
          blood_pressure_systolic?: number | null
          correction_reason?: string | null
          created_at?: string | null
          critical_warning_acknowledged?: boolean
          heart_rate?: number | null
          height?: number | null
          id?: string
          measurement_source?: string
          notes?: string | null
          oxygen_saturation?: number | null
          patient_id?: string | null
          patient_name?: string
          physician_id?: string
          recorded_at?: string
          respiratory_rate?: number | null
          supersedes_id?: string | null
          temperature?: number | null
          updated_at?: string | null
          weight?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "vitals_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vitals_supersedes_id_fkey"
            columns: ["supersedes_id"]
            isOneToOne: false
            referencedRelation: "vitals"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      [_ in never]: never
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const

// API projection only. Reception never receives waitlist notes or any clinical fields.
export type CancellationOffer = {id:string;entryId:string;name:string;phone:string;expiresAt:string};
export type CancellationBoard = {entries?:string[];sequence?:string;reply?:string|null;available:boolean; candidates:{entryId:string;name:string}[]; mine:CancellationOffer|null; booked:boolean};

/** Ontario workflow projections. Private billing tables are reachable only via the API. */
export type OntarioItem = { feeCode: string; services: number; feeCents: number; diagnosticCode: string };
export type OntarioFields = {
  payee: 'P' | 'S';
  referringProviderNumber: string;
  facilityNumber: string;
  admissionDate: string | null;
  serviceLocation: string;
  items: OntarioItem[];
};
export type OntarioAdvice = {
  feeCode: string;
  status: 'paid' | 'adjusted' | 'rejected';
  paidCents: number;
  reason: string;
};
export type OntarioFollowupStage = 'planned' | 'sent' | 'closed';
export interface OntarioPaymentRow {
  noteId: string;
  batchId: string;
  position: number;
  file: string;
  patient: string;
  day: string;
  submitted: string;
  age: number;
  report: string | null;
  pending: boolean;
  billed: number;
  paid: number | null;
  rejected: number;
  short: number;
  excess: number;
  stage: OntarioFollowupStage | null;
  nextDay: string | null;
  changed: boolean;
  closed: boolean;
}
export interface OntarioPlanPreview {
  approval: string;
  nextDay: string;
  items: Array<Pick<OntarioPaymentRow, 'noteId' | 'batchId' | 'patient' | 'day' | 'position' | 'file' | 'short' | 'excess'> & {
    awaiting: number;
  }>;
}
export interface OntarioRecovery {
  today: string;
  followUps: { unplanned: number; due: number; upcoming: number };
  aging: Array<{
    minAge: number;
    count: number;
    awaiting: number;
    short: number;
    excess: number;
  }>;
  week: { from: string; first: number; increase: number; decrease: number };
  patterns: Array<{ feeCode: string; reason: string; claims: number; latest: string }>;
  imports: { unmatched: number; ambiguous: number; resolved: number };
}
export type OntarioReviewStage = 'checking' | 'resolved' | 'reopened';
export interface OntarioImportLine {
  lineId: string;
  serviceDate: string;
  feeCode: string;
  match: 'unmatched' | 'ambiguous';
  submittedCents: number;
  paidCents: number;
  kind: 'ra' | 'batch_edit';
  period: string;
  receivedAt: string;
  position: number | null;
  stage: 'new' | OntarioReviewStage;
  version: number;
  history: Array<{ stage: OntarioReviewStage; at: string }>;
}
export interface OntarioRemittanceLines {
  count: number;
  items: OntarioImportLine[];
}
export interface OntarioPayments {
  today: string;
  reminders: number;
  count: number;
  awaiting: number;
  short: number;
  excess: number;
  items: OntarioPaymentRow[];
}
export interface OntarioPayment {
  stamp: string;
  today: string;
  patient: string;
  file: string;
  day: string;
  upload: string;
  items: Array<Pick<OntarioItem, 'feeCode' | 'feeCents' | 'services'>>;
  advice: Array<{ day: string; reference: string; lines: OntarioAdvice[] }>;
  history: Array<{
    stage: OntarioFollowupStage;
    nextDay: string | null;
    reference: string | null;
    recorded: string;
    report: string | null;
  }>;
}
export interface OntarioFeeCoverage {
  source: string;
  fees: number;
  configured: number;
  shared: number;
  missingRate: number;
}
export type FeeImpactKind = 'added' | 'removed' | 'changed' | 'recheck';
interface FeeImpactVisit {
  noteId: string;
  patientId: string;
  day: string;
  snapshot: string;
}
export interface OntarioFeeImpact {
  checked: number;
  omitted: number;
  capped: number;
  uncovered: number;
  items: Array<FeeImpactVisit & { changes: Array<{ code: string; kind: FeeImpactKind }> }>;
}
export interface FeeImpactMatch {
  code: string;
  description: string;
  quote: string;
  requirements: string[];
  unitCents: number | null;
}
export interface OntarioImpactEvidence extends FeeImpactVisit {
  current: string | null;
  proposed: string | null;
  changes: Array<{
    code: string;
    kind: FeeImpactKind;
    current: FeeImpactMatch | null;
    proposed: FeeImpactMatch | null;
  }>;
}
export interface OntarioFeeProbe {
  current: OntarioFeeCoverage | null;
  proposed: OntarioFeeCoverage | null;
  comparing: boolean;
  rule: null | {
    code: string;
    description: string;
    phrases: string[];
    phrase: number;
    bases: string[];
    base: string | null;
    cases: Array<{
      kind: 'performed' | 'negative' | 'planned' | 'alreadySelected' | 'elsewhere' | 'withoutBase';
      current: string[];
      proposed: string[];
    }>;
  };
}

export interface OntarioBook {
  version: string | null;
  periods: Array<{ source: string; from: string; through: string; fees: number; diagnoses: number }>;
}
export type OntarioBookHistory = {
  versions: Array<{ version: string; installed: string; periods: number; source: string }>;
  older: boolean;
};
export interface OntarioCorrections {
  today: string;
  total: number;
  counts: Record<'open' | 'waiting' | 'resolved' | 'filing', number>;
  calendar: { date: string; count: number; amount: number }[];
  missing: number;
  items: {
    noteId: string;
    day: string;
    patient: string;
    local: string | null;
    localRevision: string | null;
    amount: number;
    paid: number;
    due: string | null;
    history: { day: string; fee: string; reason: string; amount: number; file: string; current: boolean }[];
  }[];
}
export type OntarioProgram = 'capitation' | 'shadow' | 'premium' | 'incentive';
export interface OntarioSummary {
  month: string;
  bank: {
    first: number;
    adjustments: number;
    unmatched: number;
    openReports: number;
    deposits: number;
    allocated: number;
    variances: number;
    reversed: number;
  };
  programs: { program: OntarioProgram; expected: number; actual: number }[];
  services: { billed: number; paid: number; pending: number; corrections: number; visits: number };
}
export interface OntarioPeriod {
  summary: OntarioSummary;
  today: string;
  approval: string;
  current: boolean;
  history: { version: number; reviewedAt: string; snapshot: OntarioSummary }[];
  statements: {
    id: string;
    paidOn: string;
    program: OntarioProgram;
    reference: string;
    expected: number;
    actual: number;
  }[];
  forecast: {
    from: number;
    balance: number;
    samples: number;
    estimate: number | null;
    range: number[] | null;
  }[];
  visits: {
    category: string;
    visits: number;
    minutes: number;
    billed: number;
    paid: number;
    pending: number;
    corrections: number;
    reviewed: number;
    reviewMs: number;
  }[];
}
export type OntarioBookPreview = OntarioBook & {
  estimate?: { changed: number; unknown: number; delta: number };
  hash: string;
  checksum: string;
  differences: Array<{
    from: string;
    through: string | null;
    previousThrough: string | null;
    rulesChanged: boolean;
    changes: Array<{
      code: string;
      kind: 'added' | 'removed' | 'changed';
      previous: number | null;
      next: number | null;
    }>;
  }>;
};
export type OntarioMovement = { day: string; reference: string; amount: number; count: number };
export type OntarioDeposits = {
  statement?: {
    scope: string;
    posted: Array<{reference: string; day: string; actual: number}>;
    truncated: boolean;
  };
  today: string;
  totals: { actual: number; expected: number; differences: number };
  more: boolean;
  reports: Array<OntarioMovement & { key: string }>;
  older: boolean;
  history: Array<{
    id: string;
    day: string;
    reference: string;
    actual: number;
    expected: number;
    reason: string | null;
    reversed: string | null;
    reversal: string | null;
    reports: OntarioMovement[];
  }>;
};
export type OntarioProvider = {
  providerNumber: string;
  groupNumber: string;
  specialtyCode: string;
  mohOfficeCode: string;
};
export type OntarioBatch = OntarioProvider & {
  remaining: number;
  id: string;
  name: string;
  sha: string;
  day: string;
  count: number;
  total: number;
};
export interface OntarioFeeMatch {
  code: string;
  description: string;
  quote: string;
  unitCents: number | null;
  requirements: string[];
}
export interface OntarioVisit {
  eligibility: {
    method: 'partner' | 'external';
    result: 'eligible' | 'ineligible' | 'recheck';
    reference: string | null;
    recorded: string;
  } | null;
  stamp: string;
  day: string;
  today: string;
  patient: string;
  dob: string | null;
  lastFour: string;
  versionCode: string;
  chartReady: boolean;
  restricted: boolean;
  note: string;
  fields: OntarioFields;
  status: string | null;
  changed: boolean;
  correction: boolean;
  settled: string[];
  hasBook: boolean;
  schedule: null | {
    source: string;
    from: string;
    through: string;
    codes: Array<{
      code: string;
      description: string;
      unitCents?: number;
      maxUnits?: number;
      review?: { phrases: string[]; withAny: string[] };
      requirements: string[];
      requires: string[];
    }>;
    diagnoses: Array<{ code: string; description: string }>;
    rejections: Record<string, string>;
  };
  history: Array<{
    id: string;
    name: string;
    generated: string;
    submitted: string | null;
    decision: 'submitted' | 'cancelled' | null;
    reference: string | null;
    review: { source: string | null; checklist: string[] };
    items: OntarioItem[];
    advice: Array<{ day: string; reference: string; lines: OntarioAdvice[] }>;
  }>;
}

export type PartnerStage = 'new' | 'meeting' | 'sandbox' | 'pilot' | 'won' | 'lost';
export interface PartnerOperations {
  leads: {
    lead: string;
    stage: PartnerStage;
    nextContact: string | null;
    overdue: boolean | null;
    version: number;
  }[];
  periods: {
    month: string;
    currency: string;
    invoices: number;
    commission: string;
    subscriptions: number;
    renewals: number;
    unclassified: number;
    gross: string;
  }[];
  settlements: {
    month: string;
    currency: string;
    invoices: number;
    commission: string;
    version: number;
    deductions: string;
    received: string;
    reference: string;
  }[];
}

export interface AuditRecoveryCase {
  id: string;
  visit: string;
  member: string;
  date: string;
  line: number;
  code: string;
  units: number;
  model: 'FFS' | 'FHO' | 'FHN';
  outcome: 'adjusted' | 'rejected' | 'paid' | 'void';
  remit: string;
  baseline: number;
  billed_cents: number;
  paid_cents: number;
  revision: number;
  assignee: string | null;
  due: string;
  seen: string | null;
  closed: string | null;
  version: number;
}
export interface AuditRecoveryBoard {
  items: AuditRecoveryCase[];
  more: boolean;
  offset: number;
  totals: { open: number; overdue: number; recovered: number };
}

export interface ClinicFinance {
  month: string;
  rows: Array<{
    name: string;
    mine: boolean;
    sharing: boolean;
    claims: number;
    drafts: number;
    outstanding: number;
    rejected: number;
    conflicts: number;
    billed: number;
    paid: number;
    balance: number;
    cases: number;
    additional: number;
    submitted: number;
    samples: number;
    pending: number;
    rate: number | null;
    forecast: number | null;
  }>;
}

export type SafetyKind =
  | 'delivery'
  | 'questionnaire'
  | 'abnormal'
  | 'result'
  | 'expected'
  | 'referral'
  | 'report'
  | 'task'
  | 'correction'
  | 'evidence';
export interface ClinicalSafetyPage {
  day: string;
  checked: string;
  offset: number;
  counts: Partial<Record<SafetyKind, number>>;
  items: Array<{
    id: string;
    patientId: string;
    name: string;
    kind: SafetyKind;
    label: string;
    day: string;
    due: string | null;
    overdue: boolean;
  }>;
}

export type AutomatedReminders = {
  open: boolean;
  more: boolean;
  items: {
    id: string;
    at: string;
    patient: string;
    dob: string;
    phone: string;
    hash: string;
    state: 'requested' | 'reserved' | 'unknown' | 'acknowledged' | 'callback' | 'changed' | null;
  }[];
};

export type ClinicTexts = {
  open: boolean;
  more: boolean;
  items: Array<{
    id: string;
    phone: string;
    name: string;
    dob: string;
    kind: 'visit' | 'opening' | 'followup';
    preview: string;
    at: string;
    expires: string;
    snapshot: string;
    state:
      | 'reserved'
      | 'unknown'
      | 'changed'
      | 'accepted'
      | 'acknowledged'
      | 'change'
      | 'callback'
      | 'interested'
      | 'declined'
      | 'complete'
      | 'stopped'
      | null;
  }>;
};

export type PreVisitData = {
  appointmentId: string;
  patientId: string;
  checked: string;
  chart: {
    medications: string[] | null;
    allergies: string[] | null;
    signedAt: string | null;
    plan: string | null;
    followUp: string | null;
    notes: string | null;
    addenda: { at: string; reason: string; body: string }[] | null;
  };
  changes: {
    partial: boolean;
    items: {
      kind: string;
      id: string;
      label: string;
      detail: string;
      at: string;
      due: string | null;
      pending: boolean;
    }[];
  };
};

export interface DrugReference {
  din: string;
  name: string;
  source: string;
  publisher: string;
  edition: string;
  effective: string;
  expires: string;
  contraindications: string[];
  renal: { metric: 'CrCl' | 'eGFR'; lower: number; upper: number | null; text: string }[];
}

export type LocationReport={id:string;name:string;staff:number|null;clinicians:number;visits:number;cancellations:number;missed:number;late:number;paid:string|null;cancellations_by_hour:{weekday:number;hour:number;visits:number;cancelled:number}[];patterns:{weekday:number;hour:number;gaps:number;minutes:number}[]};
export type PartnerMonth={month:string;claims:number;rejected:number;corrected:number;paid:string;gain:string;due:number};

// Connected clinical reports expose projections only. Sharing grants, the
// partner rehearsal and note ratings stay in the API's private schema.
export type CentrePractice = {id:string; name:string; country:string; subdivision:string|null; role:string};
export type ReportScope = 'weekly'|'capacity';
export type CentreOverview = {clinic:CentrePractice;ontario:boolean;manager:boolean;shared:ReportScope[]};
export type RecoveryWeek = {
 start:string;finish:string;visits:number;unsigned:number;missing:number;conflicts:number;rejected:number;
 outstanding:number;recovered:number;submissions:number;clinicians:number;
};
export type ClinicCapacity = {
 counts:{mine:boolean;name:string;open:number;late:number;waiting:number;flagged:number;aging:number;followups:number;incoming:number}[];
 tasks:{id:string;title:string;due:string|null;handoffId:string|null;state:string|null;age:number}[];
 limited:boolean;
};
export type ReadinessChecks = {
 backupConfigured:boolean;backup:boolean;backupAt:string|null;restore:boolean;restoreAt:string|null;
 scheduler:boolean;storageRegion:boolean;routing:boolean|null;timeZone:string;jurisdiction:boolean;ontario:boolean;oscar:number;live:number;
};
export type HypeRehearsal = {
 version:number; mapping:Record<'requestId'|'day'|'code'|'diagnosis'|'units'|'amount',string>;
 checklist:Record<'transport'|'privacy'|'receipt'|'corrections',boolean>;
 example:Record<string,string|number>[];configured:boolean;probe:boolean;checkedAt:string|null;
 result:null|{cases:{exercise:string;decisions:number;firstPaidCents:number;currentPaidCents:number}[];connection:'unconfigured'|'reachable'|'failed'};
 stages:{stage:string;count:number;billed:number;paid:number}[];protocol:boolean;receipts:boolean;liveFilingEnabled:false;
};
export type ImpactNotice = {pmid:string;protocol:string;detected:string};
export type HandoutImpact = ImpactNotice & {instructionId:string;patientId:string;patient:string;title:string;released:boolean;notice:string};
export type EvidenceImpact = {
 protocols:(ImpactNotice & {id:string;version:number})[];
 templates:(ImpactNotice & {id:string;name:string;notice:string})[];
 handouts:HandoutImpact[];limited:boolean;
};
export type DocumentationSample = {id:string;signed:string;original:string;final:string;version:number;stamp:string;omission:boolean|null;directions:boolean|null};
export type DocumentationReport = {
 limited:boolean; groups:{
   template:string;edited:number;median:number|null;timed:number;sectionSamples:number;sections:number[];
   fields:Record<string,number>; reviewed:number;omissions:number;directions:number;flagged:number;
   samples:{id:string;signed:string;reviewed:boolean;omission:boolean;directions:boolean;flagged:boolean}[];
 }[];
};
export type ChartCourse = {
 patientId:string;at:string;partial:boolean;
 visits:{id:string;at:string;label:string|null;diagnosis:string|null;plan:string|null;due:string|null}[];
 problems:{id:string;label:string;status:string|null;onset:string|null}[];
 treatments:{id:string;state:string;due:string|null;course:null|{
   change:string;start:string|null;conclusion:string;missing:string;
   observations:{id:string;on:string;label:string;value:string;unit:string;reporter:string;interpretation:string}[];
 }}[];
 handouts:HandoutImpact[];
 items:{id:string;kind:string;label:string;detail:string;pending:boolean;due:string|null;at:string;noteId:string|null}[];
};
