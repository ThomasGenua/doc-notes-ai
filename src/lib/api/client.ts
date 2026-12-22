import type { AiProcessingConsentKind } from './database.types';
/**
 * Compatibility layer replacing supabase-js.
 *
 * It reproduces the slice of the supabase-js surface this app actually uses —
 * measured, not guessed: 228 `.from()` calls, 15 `.auth.*` calls, 36
 * `functions.invoke`, 5 storage calls, 4 `.upsert()`, 4 realtime channels.
 * Keeping the shape means all 82 files that import the client keep compiling,
 * and call sites can move to a typed API client gradually instead of in one
 * change.
 *
 * The important inherited behaviour: these methods resolve to `{ data, error }`
 * and never reject. Existing code checks `error` rather than catching, so a
 * thrown rejection here would surface as an unhandled promise rejection in
 * dozens of components.
 */

import type { Database } from '@/integrations/supabase/types';
import { recordRequestFailure, resetSupportSession, recordDiagnostic, type ConnectionResult } from '@/lib/supportDiagnostics';
import { announcePlanRefused, announcePlanUsageChanged, planRefusalCode, type PlanAccess } from '@/lib/planAccess';

import { API_URL } from './origin';
export { API_URL } from './origin';
const WS_URL = API_URL.replace(/^http/, 'ws');

type Tables = Database['public']['Tables'];
type TableName = keyof Tables;

// Generated types occasionally lag behind the schema. Keep strict typing for
// tables that are known, but allow any string table and any extra columns so
// migrations and new features can compile without waiting for type regen.
type LooseRow<T> = T & Record<string, any>;


/**
 * The API server's own edge-function-equivalent routes, for the handful of
 * functions.invoke() calls that are not AI prompts (two-factor-auth,
 * delete-account, send-reminder, risk-calculator, verify-eligibility,
 * pre-chart-brief, triage-message — see server/src/app.ts for what backs
 * each). Anything not listed here is assumed to be an AI registry entry and
 * routes to /ai/:name.
 */
const FUNCTION_ROUTES: Record<string, string> = {
  'two-factor-auth': '/auth/2fa',
  'delete-account': '/account/delete',
  'send-reminder': '/clinical/send-reminder',
  'risk-calculator': '/clinical/risk-calculator',
  'verify-eligibility': '/clinical/verify-eligibility',
  'pre-chart-brief': '/clinical/pre-chart-brief',
  'form-draft-answers': '/forms/draft-answers',
  'triage-message': '/clinical/triage-messages',
  'verify-citations': '/clinical/verify-citations',
};

export interface ApiError {
  message: string;
  code?: string;
  status?: number;
  retryAfterSeconds?: number;
}

export interface Result<T> {
  data: T | null;
  error: ApiError | null;
  /**
   * Total matching rows, present only when the caller asked for it with
   * `.select(cols, { count: 'exact' })`. Null otherwise, matching supabase-js.
   */
  count?: number | null;
}

// --- session -----------------------------------------------------------------

export interface SessionUser {
  id: string;
  email: string;
  /**
   * The server hands back the users.user_metadata jsonb column as it is, so the
   * contents are genuinely open-ended. `full_name` and `country` are named
   * because the app itself writes them at sign-up (useAuth's signUp passes them
   * as `options.data`) and four views read `full_name` straight into JSX;
   * typing those two as strings keeps those reads checked. Everything else
   * stays `unknown` and has to be narrowed where it is used, which is honest —
   * nothing validates what else ends up in that column.
   */
  user_metadata: { full_name?: string; country?: string; [key: string]: unknown };
  /**
   * Only /auth/me returns these (see fetchAccount()); /auth/login and
   * /auth/refresh send id, email and userMetadata. Optional, then, rather than
   * supabase-js's promise that both were always there.
   */
  created_at?: string;
  last_sign_in_at?: string | null;
  /** Present after login/refresh when the account is a platform Superadmin. */
  platformRole?: 'doctor' | 'superadmin';
}

export interface Session {
  access_token: string;
  user: SessionUser;
}

export interface BillingPlan {
  key: 'pro_monthly' | 'pro_yearly';
  name: string;
  amount: number;
  currency: string;
  interval: 'month' | 'year' | null;
  monthlyNoteLimit: number | null;
  monthlyAudioMinutes: number | null;
  features: string[];
}

export interface BillingStatus extends PlanAccess {
  plans: BillingPlan[];
  subscription: {
    plan_key: BillingPlan['key'] | null;
    status: string;
    current_period_start: string | null;
    current_period_end: string | null;
    cancel_at_period_end: boolean;
  };
  usage: { notesUsed: number; audioSecondsUsed: number };
  checkoutAvailable: boolean;
  portalAvailable: boolean;
  /** Absent from a server older than the clinic plan. */
  clinic?: ClinicBilling;
  /** The practices this account works in as office staff. Absent from a server older than staff seats. */
  frontDesk?: { staffOf: StaffSeat[] };
}

/** Where an office staff member's seat stands (server/src/frontdesk/seat-rule.ts). */
export type StaffSeatState = 'covered' | 'payment_due' | 'over_seats' | 'no_plan' | 'ended';

export interface StaffSeat {
  practiceId: string;
  practiceName: string;
  state: StaffSeatState;
  covered: boolean;
}

/** A clinic's clinician, as its owner and admins see them. */
export interface ClinicClinician {
  userId: string;
  name: string;
  email: string;
  role: 'owner' | 'admin' | 'provider';
  /** False once they have left the clinic. */
  active: boolean;
  joinedAt: string;
  /** Whether the clinic plan's seats reach them. Null when no plan is running, and for somebody who has left. */
  covered: boolean | null;
  /** Whether the person asking may remove or restore them. */
  changeable: boolean;
}

/** What an account proves itself with before something that cannot be undone (server/src/account/reauth.ts). */
export interface AccountProof {
  password?: string;
  code?: string;
}

/** What deleting this account does besides its records. */
export interface AccountClosing {
  /** Something is being paid for, and stops. */
  paying: boolean;
  /** The clinics it owns. One with other clinicians has to be handed over first; the others close with the account. */
  clinics: Array<{ id: string; name: string; clinicians: number; staff: number }>;
}

/** A practice's office staff member, as its owner and admins see them. */
export interface FrontDeskStaffMember {
  userId: string;
  name: string;
  email: string;
  /** False once they have left the clinic's front desk. */
  active: boolean;
  joinedAt: string;
  /** Whether the seats cover them, in the order they joined. Null for former staff. */
  seat: { state: StaffSeatState; covered: boolean } | null;
  /** Two-factor authentication is on for their account. Absent from an older server. */
  twoFactor?: boolean;
}

/** A practice's office staff, and whether the clinic requires two-factor at its front desk. */
export interface FrontDeskStaffRoster {
  staff: FrontDeskStaffMember[];
  /** Absent from an older server, which had no such rule. */
  requireTwoFactor?: boolean;
}

/** An office staff invitation waiting for this account, answered at the front desk. */
export interface FrontDeskInvitation {
  id: string;
  practiceName: string;
  senderEmail: string;
  expiresAt: string;
}

/** Where this account starts (the front desk for office staff), and the staff invitations waiting for it. */
export interface FrontDeskAccount {
  arrival: 'front-desk' | 'workspace';
  invitations: FrontDeskInvitation[];
}

export interface FrontDeskOverview {
  practices: Array<{ id: string; name: string; state: StaffSeatState; covered: boolean; twoFactorNeeded?: boolean }>;
  /** `twoFactorNeeded`: the clinic requires two-factor at its front desk and this account has not turned it on. */
  practice: { id: string; country?: 'US'; name: string; state: StaffSeatState; covered: boolean; twoFactorNeeded?: boolean };
  /** The clinicians who opened their schedule to the front desk. Empty when the seat is not covered, or two-factor is needed. */
  clinicians: Array<{ id: string; name: string }>;
  timeZone: string;
}

export interface FrontDeskVisit {
  id: string;
  clinicianId: string;
  patientId: string | null;
  patientName: string;
  scheduledAt: string;
  durationMinutes: number;
  appointmentType: string;
  status: string;
}

/** One day at the front desk, as one answer. */
export interface FrontDeskDay {
  date: string;
  timeZone: string;
  visits: FrontDeskVisit[];
  /** Names exactly what was answered, so a desk left open can ask whether anything is new. Absent from an older server. */
  version?: string;
  /** Nothing has changed since the `known` version asked about. `visits` is then empty, and is not the day. */
  unchanged?: boolean;
  /** The day has more visits than one answer carries. */
  more?: boolean;
  /** Whose schedules are open to the desk now, which may have changed since the page was opened. Absent from an older server, and from an unchanged answer. */
  clinicians?: FrontDeskOverview['clinicians'];
}

export interface FrontDeskPatient {
  id: string;
  clinicianId: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  healthCardNumber: string | null;
  healthCardProvince: string | null;
}

export interface FrontDeskContact {
  phone?: string;
  email?: string;
  address?: string;
  healthCardNumber?: string;
  healthCardProvince?: string;
}

/** A practice this account is a clinician in, and whether its front desk may run their schedule. */
export interface FrontDeskClinicianPractice {
  id: string;
  name: string;
  role: 'owner' | 'admin' | 'provider';
  allowed: boolean;
  /** Office staff seats the practice pays for now. */
  staffSeats: number;
}

export interface ClinicPracticeBilling {
  plan?: ClinicBilling['plan'];
  staffPlan?: ClinicBilling['staffPlan'];
  id: string;
  name: string;
  role: 'owner' | 'admin';
  /** Active members who are not staff: the seats the practice needs now. */
  seatsUsed: number;
  subscription: {
    status: string;
    seats: number;
    current_period_end: string | null;
    cancel_at_period_end: boolean;
  } | null;
  portalAvailable: boolean;
  /** Office staff seats: active staff members, and the subscription for them. Absent from an older server. */
  staff?: {
    seatsUsed: number;
    subscription: {
      status: string;
      seats: number;
      current_period_end: string | null;
      cancel_at_period_end: boolean;
    } | null;
  };
}

export interface ClinicBilling {
  /** Per seat (clinician). Null when the clinic plan is not on sale. */
  plan: { amount: number; currency: string; interval: 'month' | 'year' | null; features: string[] } | null;
  checkoutAvailable: boolean;
  /** The clinic whose plan covers this account, when one does. */
  coveredBy: string | null;
  /** The account is in a clinic, in any role. False: it can make its own. Absent from an older server, which cannot make one here. */
  inClinic?: boolean;
  /** Practices this account owns or administers. */
  practices: ClinicPracticeBilling[];
  /** Per office staff member. Null (or absent, from an older server) when staff seats are not on sale. */
  staffPlan?: { amount: number; currency: string; interval: 'month' | 'year' | null; features: string[] } | null;
  staffCheckoutAvailable?: boolean;
}

/**
 * Says so when a response was refused for the account's plan, and hands the
 * code back so the caller's own error carries it too.
 *
 * Announced from here because almost every caller discards the error it is
 * given: a refused save would otherwise look like a save that did nothing.
 */
function notePlanRefusal(status: number, body: unknown, method = 'GET'): string | undefined {
  const code = (body as { code?: unknown } | null)?.code;
  const refusal = planRefusalCode(status, code);
  if (refusal) announcePlanRefused({ code: refusal, acted: method !== 'GET' && method !== 'HEAD' });
  return typeof code === 'string' ? code : undefined;
}

export interface OscarIntegrationSummary {
  id: string;
  practice_id: string;
  organization_name: string;
  display_name: string;
  base_url: string;
  time_zone: string;
  mode: 'live' | 'test';
  adapter_profile: 'unverified' | 'oscar_rest_v1' | 'mock_test';
  status: string;
  capabilities: Record<string, 'unverified' | 'supported' | 'unsupported' | 'requires_reauth' | 'test_supported'>;
  api_version?: string | null;
  connection_status?: string | null;
  provider_display_name?: string | null;
  connected_at?: string | null;
  last_success_at?: string | null;
  last_failure_at?: string | null;
  last_failure_category?: string | null;
  last_connection_test_at?: string | null;
  last_connection_test_status?: 'passed' | 'failed' | null;
  last_connection_test_error_category?: string | null;
}

export interface OscarAppointmentSummary {
  reference: string;
  demographicReference: string | null;
  patientLabel: string;
  startsAt: string;
  status: string | null;
  reason: string | null;
  timeZone: string;
  selectionToken: string | null;
  source: 'OSCAR Pro' | 'Mock/Test OSCAR';
}

export interface AdminDashboardData {
  metrics: {
    total_users: number;
    active_users: number;
    active_subscriptions: number;
    signups_last_7_days: number;
    /** Doctor accounts that have never held a paid plan: on free notes, or with none left. */
    never_subscribed: number;
    past_due_subscriptions: number;
    ended_subscriptions: number;
    /** Doctor accounts waiting, with a licence number to check. */
    pending_verifications: number;
    /** Doctor accounts waiting that gave no number: nothing to check yet. */
    no_licence_number: number;
    verified_doctors: number;
    rejected_doctors: number;
    suspended_doctors: number;
    monthly_subscriptions?: number;
    annual_subscriptions?: number;
    /** Clinics paying for a clinic plan or office staff seats, and the seats they pay for. Absent from an older server. */
    paying_clinics?: number;
    clinician_seats?: number;
    staff_seats?: number;
    past_due_clinic_plans?: number;
  };
  recentSystemIssues: Array<{ source: string; category: string; reason?: string | null; occurred_at: string }>;
  formulary?: {state:'current'|'refresh'|'unavailable'; effective:string|null; lastUsable:string|null};
}

export interface AdminUserDetailResponse {
  user: AdminUserSummary & {
    professional_verification_notes?: string | null;
    current_period_end?: string | null;
    cancel_at_period_end?: boolean | null;
    stripe_customer_id?: string | null;
    stripe_subscription_id?: string | null;
  };
  recentSignIns: Array<{
    created_at: string;
    succeeded: boolean;
    failure_reason: string | null;
    ip_address: string | null;
  }>;
}

/**
 * What the account may do, decided by the same rule that answers its requests
 * (server/src/billing/access-rule.ts) and sent with every account row.
 */
export interface AdminAccountAccess {
  access_level: 'full' | 'finishing' | 'read_only' | 'none';
  access_reason: 'superadmin' | 'subscription' | 'clinic' | 'trial' | 'trial_ended' | 'lapsed' | 'no_plan';
  trial_note_limit: number | null;
  trial_notes_used: number | null;
  trial_finish_until: string | null;
  payment_due_by: string | null;
}

export interface AdminUserSummary extends AdminAccountAccess {
  id: string;
  email: string;
  name: string | null;
  is_active: boolean;
  platform_role: 'doctor' | 'superadmin';
  professional_verification_status: string;
  professional_verification_deadline: string;
  professional_verified_at: string | null;
  email_confirmed_at?: string | null;
  specialty: string | null;
  country: string | null;
  province: string | null;
  licensing_college: string | null;
  license_number: string | null;
  /** The number an administrator last verified, when there was one. */
  last_verified_license_number: string | null;
  created_at: string;
  last_sign_in_at: string | null;
  plan_key: string;
  subscription_status: string;
  /** A clinic's office staff and nothing else: no licence to check, and no plan of their own to sell. Absent from an older server. */
  office_staff?: boolean;
  /** The clinics the account is in, by name. */
  organizations?: string[];
}

/** A clinic, and what it pays for. Null statuses are plans it never bought. */
export interface AdminClinic {
  id: string;
  name: string;
  country: string | null;
  created_at: string;
  owner_email: string | null;
  owner_name: string | null;
  /** Active members who are not staff, and those who are. */
  clinicians: number;
  office_staff: number;
  clinic_status: string | null;
  clinic_seats: number | null;
  clinic_period_end: string | null;
  clinic_cancels: boolean | null;
  staff_status: string | null;
  staff_seats: number | null;
  staff_period_end: string | null;
  staff_cancels: boolean | null;
  stripe_customer_id: string | null;
}

/** A row of the licence queue: the same account, with its status under the queue's name. */
export type AdminVerificationRow = Omit<AdminUserSummary, 'professional_verification_status' | 'platform_role' | 'last_sign_in_at'> & {
  verification_status: string;
  professional_verification_notes: string | null;
};

export interface AdminSubscriptionSummary extends AdminAccountAccess {
  user_id: string;
  email: string;
  name: string | null;
  plan_key: string;
  status: string;
  current_period_start: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean | null;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  office_staff?: boolean;
}

export interface AdminSystemData {
  database: 'reachable';
  jobs: Array<{ job: string; started_at: string; finished_at: string | null; outcome: string; has_error: boolean }>;
  jobsTotal: number;
  /** `reason`: the code a failed event was recorded with (docs/subscription-and-trial.md). Absent from an older server. */
  stripeWebhooks: Array<{ event_id: string; event_type: string; status: string; received_at: string; processed_at: string | null; has_error: boolean; reason?: string | null }>;
  stripeWebhooksTotal: number;
}

export interface AdminAuditEvent {
  id: string;
  event_type: string;
  target_type: string;
  target_id: string | null;
  practice_id: string | null;
  outcome: 'success' | 'failure';
  detail: Record<string, string | number | boolean | null>;
  created_at: string;
  actor_email: string | null;
  /** The account it was done to, when it was done to one. */
  target_email: string | null;
}

export interface OscarPatientSummary {
  demographicReference: string;
  displayName: string;
  birthDate: string | null;
  source: 'OSCAR Pro' | 'Mock/Test OSCAR';
}

export interface OscarNoteSyncSummary {
  linked: boolean;
  consultationId?: string;
  integrationName?: string;
  mode?: 'live' | 'test';
  sync: null | {
    id?: string;
    resolution?: string | null;
    reconciled_at?: string | null;
    status: 'NOT_SENT' | 'SENDING' | 'SENT' | 'FAILED' | 'UNKNOWN';
    attempt_count: number;
    last_attempt_at?: string | null;
    sent_at?: string | null;
    error_category?: string | null;
    error_detail?: string | null;
  };
}


type AuthEvent = 'SIGNED_IN' | 'SIGNED_OUT' | 'TOKEN_REFRESHED' | 'PASSWORD_RECOVERY';
type AuthListener = (event: AuthEvent, session: Session | null) => void;

/**
 * The access token is held in memory only. supabase-js persisted the whole
 * session to localStorage; the refresh token now lives in an httpOnly cookie
 * instead, so script cannot read the long-lived credential. Losing the access
 * token on reload is fine — `restore()` exchanges the cookie for a new one.
 */
let session: Session | null = null;
let sessionVersion = 0;
const listeners = new Set<AuthListener>();

function emit(event: AuthEvent): void {
  for (const listener of listeners) listener(event, session);
}

/**
 * Normalises the user object the server returns into the shape the app reads.
 *
 * The server sends `userMetadata`; every call site here reads `user_metadata`,
 * which is both the column's real name and what supabase-js exposed. Without
 * this the field was simply `undefined` after sign-in, so the physician's own
 * name — written at registration and read straight into JSX in the profile and
 * the sidebar — rendered as nothing. It type-checked perfectly, because the
 * declared type said the key was there.
 */
function toSessionUser(raw: any): SessionUser {
  return {
    ...raw,
    user_metadata: raw?.user_metadata ?? raw?.userMetadata ?? {},
  };
}

function setSessionState(next: Session | null, event: AuthEvent): void {
  if (session?.user.id !== next?.user.id || event === 'SIGNED_OUT') { diagnosticsEpoch++; resetSupportSession(); dropSocket(); }
  sessionVersion += 1;
  session = next;
  emit(event);
}

/** Deduplicates concurrent refreshes so a burst of 401s triggers one exchange. */
let refreshInFlight: Promise<boolean> | null = null;

const AUTH_LOCK = 'gptdoc-refresh';
const AUTH_CHANNEL = 'gptdoc-auth';

let authChannel: BroadcastChannel | null = null;

function authBus(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  authChannel ??= new BroadcastChannel(AUTH_CHANNEL);
  return authChannel;
}

function bindAuthBus(): void {
  const bus = authBus();
  if (!bus || (bus as BroadcastChannel & { __gptdocBound?: boolean }).__gptdocBound) return;
  (bus as BroadcastChannel & { __gptdocBound?: boolean }).__gptdocBound = true;
  bus.addEventListener('message', (event: MessageEvent) => {
    const data = event.data as
      | { type: 'signed_out' }
      | { type: 'session'; accessToken: string; user: SessionUser }
      | undefined;
    if (!data) return;
    if (data.type === 'signed_out') {
      if (session) setSessionState(null, 'SIGNED_OUT');
      return;
    }
    if (data.type === 'session' && data.accessToken && data.user) {
      setSessionState(
        { access_token: data.accessToken, user: toSessionUser(data.user) },
        session ? 'TOKEN_REFRESHED' : 'SIGNED_IN',
      );
    }
  });
}

bindAuthBus();

async function withRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!locks?.request) return fn();
  return locks.request(AUTH_LOCK, fn);
}

async function refreshSession(): Promise<boolean> {
  // In-tab single-flight plus a Web Lock so two tabs of the same profile
  // do not POST the same cookie at once. The server also has a short reuse
  // grace; this is the client half of that defect.
  refreshInFlight ??= withRefreshLock(async () => {
    const startedAtVersion = sessionVersion;
    try {
      const response = await fetch(`${API_URL}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
      });
      // A login, logout or another tab may have changed the session while this
      // request was in flight. Never overwrite it with the older response.
      if (sessionVersion !== startedAtVersion) return session !== null;
      if (!response.ok) {
        if (response.status === 401) {
          setSessionState(null, 'SIGNED_OUT');
          authBus()?.postMessage({ type: 'signed_out' });
        }
        return false;
      }
      const body = await response.json();
      if (sessionVersion !== startedAtVersion) return session !== null;
      const next = { access_token: body.accessToken, user: toSessionUser(body.user) };
      setSessionState(next, session ? 'TOKEN_REFRESHED' : 'SIGNED_IN');
      authBus()?.postMessage({
        type: 'session',
        accessToken: next.access_token,
        user: next.user,
      });
      return true;
    } catch {
      return false;
    } finally {
      refreshInFlight = null;
    }
  });

  return refreshInFlight;
}

/** Called once on boot to turn the refresh cookie into a live session. */
export async function restoreSession(): Promise<Session | null> {
  await refreshSession();
  return session;
}

// --- transport ---------------------------------------------------------------

/**
 * Fires whenever the server refuses a request for rate limiting.
 *
 * This exists because of how a 429 fails on this app rather than because of the
 * status code itself. Almost every call site destructures `{ data }` and
 * ignores `error` — `const { count } = await supabase.from('patients')...` —
 * so a refused request renders as an empty list, a zero tile, a chart with no
 * medications on it. Nothing on screen says the data is missing rather than
 * absent, which in a clinical record is the difference between "this patient
 * has no allergies" and "we could not ask".
 *
 * Fixing every call site is not the answer: there are hundreds, and the next
 * one written would have the same hole. One signal, surfaced once, prominently.
 */
type RateLimitListener = (info: { retryAfterSeconds: number; path: string }) => void;
const rateLimitListeners = new Set<RateLimitListener>();

/** Returns an unsubscribe function, so a React effect can clean up. */
export function onRateLimited(listener: RateLimitListener): () => void {
  rateLimitListeners.add(listener);
  return () => rateLimitListeners.delete(listener);
}

function announceRateLimit(response: Response, body: unknown, path: string): number {
  // The header is authoritative; the body duplicates it because a browser can
  // only read Retry-After when the server exposes it via CORS, and a
  // misconfigured deployment should still be able to say *something*.
  const header = Number(response.headers.get('Retry-After'));
  const fromBody = Number((body as { retryAfterSeconds?: number } | null)?.retryAfterSeconds);
  const retryAfterSeconds =
    Number.isFinite(header) && header > 0
      ? header
      : Number.isFinite(fromBody) && fromBody > 0
        ? fromBody
        : 60;

  for (const listener of rateLimitListeners) {
    try {
      listener({ retryAfterSeconds, path });
    } catch {
      // A broken listener must not turn a rate limit into an unhandled
      // rejection inside whatever request happened to trip it.
    }
  }
  return retryAfterSeconds;
}

/**
 * Codes an access-token failure may carry. The server's authenticate
 * middleware sends none today — a bare `{ error }` — so a 401 with no code is
 * read as one too. Every other 401 the server sends names what was wrong with
 * the request itself (invalid_credentials, invalid_2fa_code, bad_password…),
 * and a new token would not change that answer.
 */
const ACCESS_TOKEN_CODES = new Set(['invalid_access_token', 'missing_access_token']);

function isAccessTokenRejection(body: unknown): boolean {
  const code = (body as { code?: unknown } | null)?.code;
  return typeof code !== 'string' || ACCESS_TOKEN_CODES.has(code);
}

/**
 * A 429 that means the server is shedding requests, as opposed to one account
 * having given too many wrong answers. A 429 with no code at all is most
 * likely a proxy in front of the server doing the same thing.
 */
function isRequestLimit(body: unknown): boolean {
  const code = (body as { code?: unknown } | null)?.code;
  return code === undefined || code === 'rate_limited';
}

let diagnosticsEpoch = 0;
async function request<T>(
  path: string,
  init: RequestInit = {},
  retryOn401 = true,
  responseFormat: 'json' | 'image' = 'json',
): Promise<Result<T>> {
  const observedEpoch = diagnosticsEpoch;
  try {
    const headers = new Headers(init.headers);
    if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    if (session) headers.set('Authorization', `Bearer ${session.access_token}`);

    const response = await fetch(`${API_URL}${path}`, {
      ...init,
      headers,
      credentials: 'include',
    });

    // A 401 usually means the short-lived access token expired mid-session.
    // Refresh once and replay; if that fails the user is genuinely signed out.
    // Only then, though: a 401 that answers the credentials in the body — a
    // wrong password at sign-in, a wrong code, account deletion's password
    // check — was replayed as well, so every mistake counted twice toward the
    // lockout it was being measured against.
    if (response.status === 401 && retryOn401) {
      const rejected = await response.clone().json().catch(() => null);
      if (isAccessTokenRejection(rejected) && (await refreshSession())) {
        return request<T>(path, init, false, responseFormat);
      }
    }

    // PostgREST's Content-Range carries the total when a count was requested:
    // "0-24/1234". The server mirrors that format so there is one shape to
    // parse rather than a bespoke envelope, which would have meant changing
    // every response body to add a field one caller in twenty uses.
    const range = response.headers.get('Content-Range');
    const total = range?.includes('/') ? Number(range.split('/')[1]) : NaN;
    const count = Number.isFinite(total) ? total : null;

    if (response.status === 204) return { data: null, error: null, count };

    if (response.ok && responseFormat === 'image') {
      const contentType = response.headers.get('Content-Type')?.split(';')[0]?.trim();
      if (contentType !== 'image/png' && contentType !== 'image/jpeg') {
        return { data: null, error: { message: 'The original page preview was not an image.', status: 502 } };
      }
      const image = await response.blob();
      if (!image.size || image.size > 10 * 1024 * 1024) {
        return { data: null, error: { message: 'The original page preview exceeded its limit.', status: 502 } };
      }
      return { data: image as T, error: null, count };
    }

    const body = await response.json().catch(() => null);

    if (!response.ok) {
      if (observedEpoch === diagnosticsEpoch) recordRequestFailure(path, response.status, init.method ?? 'GET');
      // Announced before returning, so the notice appears even though the
      // caller is about to discard this error — which almost all of them do.
      // Not for a sign-in or two-factor lockout ('too_many_attempts'): that is
      // one account's wrong answers, the screen that asked already says so,
      // and "some information on screen may be missing" is not true of it.
      const retryAfterSeconds = response.status === 429 && isRequestLimit(body)
        ? announceRateLimit(response, body, path) : undefined;
      notePlanRefusal(response.status, body, init.method);

      return {
        data: null,
        error: {
          message: body?.error ?? `Request failed (${response.status})`,
          code: body?.code,
          status: response.status,
          ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
        },
      };
    }

    // A saved note is what a trial counts, so the notes left have changed.
    if (init.method === 'POST' && path.startsWith('/data/patient_notes')) announcePlanUsageChanged();

    return { data: body as T, error: null, count };
  } catch (err) {
    if (observedEpoch === diagnosticsEpoch && !init.signal?.aborted) recordRequestFailure(path, undefined, init.method ?? 'GET');
    return {
      data: null,
      error: { message: err instanceof Error ? err.message : 'Network error' },
    };
  }
}

/**
 * Opens a streaming AI call and hands back the raw Response for the caller to
 * read token by token.
 *
 * `functions.invoke` above cannot do this: it goes through `request`, which
 * awaits the whole body. That is why the medical chat hook had its own fetch —
 * and why it was still pointed at `${VITE_SUPABASE_URL}/functions/v1/
 * medical-chat`, authenticated with the anon publishable key rather than the
 * clinician's session, long after everything else had moved. Sending a
 * clinical question to a third-party model under a shared anonymous key means
 * the server-side disclosure record cannot name who asked, which is the one
 * thing that record exists to say.
 *
 * Returns the Response rather than parsed deltas so the caller keeps its own
 * SSE handling; the server passes the gateway's `data:` frames through
 * unchanged, so that parsing did not have to change.
 */
export async function streamAi(
  name: string,
  body: unknown,
  retryOn401 = true,
): Promise<{ response: Response | null; error: ApiError | null }> {
  try {
    const headers = new Headers({ 'Content-Type': 'application/json' });
    if (session) headers.set('Authorization', `Bearer ${session.access_token}`);

    const response = await fetch(`${API_URL}/ai/${name}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body ?? {}),
      credentials: 'include',
    });

    if (response.status === 401 && retryOn401) {
      if (await refreshSession()) return streamAi(name, body, false);
    }

    if (!response.ok) {
      const parsed = await response.json().catch(() => null);
      const code = notePlanRefusal(response.status, parsed, 'POST');
      return {
        response: null,
        error: {
          message: parsed?.error ?? `Request failed (${response.status})`,
          status: response.status,
          ...(code ? { code } : {}),
        },
      };
    }

    return { response, error: null };
  } catch (err) {
    return {
      response: null,
      error: { message: err instanceof Error ? err.message : 'Network error' },
    };
  }
}

/**
 * Sends audio to the server for transcription.
 *
 * This lives here, next to `request`, rather than in the hooks that call it,
 * because the three call sites that needed it had each built the URL by hand —
 * `https://${VITE_SUPABASE_PROJECT_ID}.supabase.co/functions/v1/
 * transcribe-audio` — and so were the only calls in the app that the cutover's
 * single switch did not move. They kept pointing at Supabase after everything
 * else stopped. Routing them through this module puts them back under the one
 * definition of where the backend is.
 *
 * It cannot use `request` itself: that sets Content-Type to application/json,
 * and a multipart body needs the browser to set it so the boundary matches the
 * one it generated. Everything else — the base URL, the bearer token, the
 * refresh-and-replay on 401 — is shared, since a long dictation is one of the
 * likelier places for an access token to expire mid-request.
 */
export type AiBoundary = {
  routingIssues?: string[];
  gatewayHost: string;
  residesInCanada: boolean;
  acknowledged: boolean;
  defaultGateway: boolean;
  consentKind: AiProcessingConsentKind;
  consentNotice: string;
  consentNoticeVersion: string;
  /** False in the pilot: the server refuses the clinical-decision AI functions. */
  clinicalFunctionsEnabled: boolean;
  /** Missing on older servers is treated as disabled. */
  careDraftsEnabled?: boolean;
  discrepancyDraftsEnabled?:boolean;
  workbenchDraftsEnabled?: boolean;
};

/**
 * Where inference actually goes — the scribe uses this to name the transfer.
 *
 * The read is cached and deduplicated here rather than at each call site for a
 * reason the route's own limit made visible. Every visit screen entry mounts
 * several components that ask this question (the consent gate, the draft
 * suggestions, the workbench), and each mount used to issue its own request.
 * A Playwright trace of one visit entry showed 34 calls against a 30/minute
 * budget: the last four were refused, the consent gate could not verify the
 * boundary, and the checkbox that records the patient's AI-processing consent
 * stayed disabled for the rest of the visit.
 *
 * A boundary read is a configuration read with no patient data and no model
 * call, so repeating it buys nothing. One shared answer serves every caller;
 * a 429 is retried once after the server's own hint, because the first refusal
 * is exactly what a burst of mounts produces. Only a successful answer is
 * cached — a failure has to be able to recover on the next mount.
 */
const AI_BOUNDARY_TTL_MS = 60_000;
/** The server's Retry-After is in seconds; never hold a clinician longer than this. */
const AI_BOUNDARY_MAX_RETRY_SECONDS = 10;

let aiBoundaryCache: { at: number; result: Result<AiBoundary> } | null = null;
let aiBoundaryInFlight: Promise<Result<AiBoundary>> | null = null;
/**
 * Bumped whenever a newer read supersedes an older one, so a slow answer from
 * before a forced retry cannot overwrite the fresh one or clear its in-flight
 * entry. `resetAiBoundaryCache` bumps it too, for tests that reset the module.
 */
let aiBoundaryAttempt = 0;

/** Test-only: forget the cached and in-flight boundary so a suite starts clean. */
export function resetAiBoundaryCache(): void {
  aiBoundaryCache = null;
  aiBoundaryInFlight = null;
  aiBoundaryAttempt += 1;
}

function readAiBoundaryOnce(): Promise<Result<AiBoundary>> {
  return request<AiBoundary>('/ai/boundary');
}

/**
 * One boundary read, with the single 429 retry.
 *
 * Keyed to 429 only: a 401 already refreshed and replayed inside `request`, and
 * every other status is an answer that another attempt would not change.
 */
async function readAiBoundary(): Promise<Result<AiBoundary>> {
  const first = await readAiBoundaryOnce();
  if (first.error?.status !== 429) return first;

  const seconds = Math.min(Math.max(0, first.error.retryAfterSeconds ?? 0), AI_BOUNDARY_MAX_RETRY_SECONDS);
  if (seconds > 0) await new Promise<void>((resolve) => setTimeout(resolve, seconds * 1000));
  return readAiBoundaryOnce();
}

/**
 * `force: true` bypasses both the cache and the in-flight promise for one call,
 * so the consent gate's "Retry processing notice" really asks the server again.
 * A forced read becomes the shared in-flight read: concurrent callers during
 * the retry join it rather than issuing more requests.
 */
export function fetchAiBoundary(options: { force?: boolean } = {}): Promise<Result<AiBoundary>> {
  if (!options.force) {
    if (aiBoundaryCache && Date.now() - aiBoundaryCache.at < AI_BOUNDARY_TTL_MS) {
      return Promise.resolve(aiBoundaryCache.result);
    }
    if (aiBoundaryInFlight) return aiBoundaryInFlight;
  }

  const attempt = ++aiBoundaryAttempt;
  const pending = readAiBoundary().then((result) => {
    if (attempt === aiBoundaryAttempt && !result.error && result.data) {
      aiBoundaryCache = { at: Date.now(), result };
    }
    return result;
  });

  aiBoundaryInFlight = pending;
  const clear = () => {
    if (attempt === aiBoundaryAttempt && aiBoundaryInFlight === pending) aiBoundaryInFlight = null;
  };
  // `readAiBoundary` returns rather than rejects, but a forgotten in-flight
  // entry is cheap insurance against a caller that later changes that.
  void pending.then(clear, clear);
  return pending;
}

export type PatientAiConsentEvent = {
  id: string;
  patient_id: string;
  recorded_by: string | null;
  action: 'granted' | 'withdrawn';
  consent_kind: AiProcessingConsentKind | null;
  notice_version: string;
  notice_text: string;
  gateway_host: string | null;
  boundary_acknowledged: boolean;
  source: 'clinician-attestation' | 'legacy-patient-column';
  occurred_at: string;
};

export type PatientAiConsentStatus = {
  active: boolean;
  requiredKind: AiProcessingConsentKind;
  latest: PatientAiConsentEvent | null;
  history: PatientAiConsentEvent[];
};

export function fetchPatientAiConsent(
  patientId: string,
): Promise<Result<PatientAiConsentStatus>> {
  return request<PatientAiConsentStatus>(`/patients/${encodeURIComponent(patientId)}/ai-consent`);
}

export function recordPatientAiConsent(
  patientId: string,
  action: 'granted' | 'withdrawn',
  currentNotice?: Pick<AiBoundary, 'consentKind' | 'consentNoticeVersion'>,
  recordingVisitId?: string,
): Promise<Result<PatientAiConsentEvent>> {
  return request<PatientAiConsentEvent>(`/patients/${encodeURIComponent(patientId)}/ai-consent`, {
    method: 'POST',
    body: JSON.stringify({
      action,
      expectedKind: currentNotice?.consentKind,
      expectedNoticeVersion: currentNotice?.consentNoticeVersion,
      ...(recordingVisitId ? {recordingVisitId} : {}),
    }),
  });
}

export interface TranscribeAudioResponse {
  text: string;
  segments?: Array<{ start: number; end: number; text: string; speakerId?: string }>;
  diarized?: boolean;
}

export async function transcribeAudio(
  file: Blob,
  filename: string,
  patientId?: string | null,
  language?: string | null,
  aiConsent = false,
  retryOn401 = true,
): Promise<Result<TranscribeAudioResponse>> {
  const observedEpoch = diagnosticsEpoch;
  try {
    const form = new FormData();
    form.append('file', file, filename);
    if (aiConsent) form.append('aiConsent', 'true');
    // Lets the disclosure record name the patient whose voice is leaving the
    // system, instead of logging every transcription against nobody.
    if (patientId) form.append('patientId', patientId);
    // Omitted means "detect it", which stays the default. Sending a language
    // the clinician did not choose is worse than sending none: the model then
    // transcribes confidently into the wrong one instead of working it out.
    if (language) form.append('language', language);

    const headers = new Headers();
    if (session) headers.set('Authorization', `Bearer ${session.access_token}`);

    const response = await fetch(`${API_URL}/transcribe-audio`, {
      method: 'POST',
      headers,
      body: form,
      credentials: 'include',
    });

    if (response.status === 401 && retryOn401) {
      if (await refreshSession()) return transcribeAudio(file, filename, patientId, language, aiConsent, false);
    }

    const body = await response.json().catch(() => null);
    if (!response.ok) {
      if (observedEpoch === diagnosticsEpoch) recordRequestFailure('/transcribe-audio', response.status);
      const code = notePlanRefusal(response.status, body, 'POST');
      return {
        data: null,
        error: {
          message: body?.error ?? `Transcription failed (${response.status})`,
          status: response.status,
          ...(code ? { code } : {}),
        },
      };
    }

    return { data: body as TranscribeAudioResponse, error: null };
  } catch (err) {
    if (observedEpoch === diagnosticsEpoch) recordRequestFailure('/transcribe-audio');
    return {
      data: null,
      error: { message: err instanceof Error ? err.message : 'Network error' },
    };
  }
}

/**
 * Records that a video visit is transmitting PHI to a third-party bridge.
 *
 * Separate from `request()` because the caller needs to distinguish "recorded"
 * from "not recorded" and act on it, rather than getting a Result it will
 * ignore. The visit is not blocked on this — see the comment on the server
 * route for why refusing here would stop the clinician without stopping the
 * data flow — but the clinician has to be told, so the failure cannot be
 * swallowed.
 */
export async function recordTelehealthDisclosure(
  patientId: string,
  room: string,
  bridge: string,
): Promise<{ recorded: boolean; reason?: string }> {
  try {
    const headers = new Headers({ 'Content-Type': 'application/json' });
    if (session) headers.set('Authorization', `Bearer ${session.access_token}`);

    const response = await fetch(`${API_URL}/clinical/telehealth-disclosure`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ patientId, room, bridge }),
      credentials: 'include',
    });

    if (response.ok) return { recorded: true };
    const body = await response.json().catch(() => null);
    return { recorded: false, reason: body?.error ?? `HTTP ${response.status}` };
  } catch (err) {
    return { recorded: false, reason: err instanceof Error ? err.message : 'network error' };
  }
}

/** A clinician's token for one room on the configured private Jitsi (docs/video-bridge.md). */
export function requestTelehealthRoomToken(
  room: string,
): Promise<Result<{ domain: string; room: string; token: string; expiresAt: string }>> {
  return request('/clinical/telehealth-room', { method: 'POST', body: JSON.stringify({ room }) });
}

/**
 * Authenticated POST to one of the server's non-PostgREST routes (billing,
 * fax). Same session, refresh-and-replay and error shape as every table
 * query, so callers keep the `{ data, error }` habit instead of growing a
 * private fetch with its own auth handling — the drift streamAi's comment
 * above documents the cost of.
 */
export function apiGet<T>(path: string): Promise<Result<T>> {
  return request<T>(path, { method: 'GET' });
}

export function apiDelete<T = null>(path: string): Promise<Result<T>> {
  return request<T>(path, { method: 'DELETE' });
}

export function apiPost<T>(path: string, body: unknown, signal?: AbortSignal): Promise<Result<T>> {
  return request<T>(path, { method: 'POST', body: JSON.stringify(body), signal });
}

export function apiPut<T>(path: string, body: unknown): Promise<Result<T>> {
  return request<T>(path, { method: 'PUT', body: JSON.stringify(body) });
}

/**
 * A raw-text POST, for a file body the server parses itself. Same session,
 * refresh-and-replay and error shape as `apiPost`; the only difference is the
 * Content-Type, which `request` otherwise pins to application/json.
 */
export function apiPostText<T>(path: string, text: string): Promise<Result<T>> {
  return request<T>(path, {
    method: 'POST',
    body: text,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

/** A separate, bounded handshake; never subscribes to patient events or disturbs
 * the application's live socket. No URLs or tokens enter diagnostics. */
export function checkRealtimeConnection(signal: AbortSignal): Promise<ConnectionResult> {
  if (!session) return Promise.resolve('auth_required');
  if (signal.aborted) return Promise.resolve('unavailable');
  const observedEpoch = diagnosticsEpoch;
  return new Promise(resolve => {
    let socket: WebSocket | undefined;
    let done = false;
    const finish = (result: ConnectionResult) => {
      if (done) return;
      done = true; clearTimeout(timer); signal.removeEventListener('abort', cancel);
      if (socket) { socket.onopen = null; socket.onerror = null; socket.onclose = null; try { socket.close(); } catch { /* Already closed. */ } }
      if (!signal.aborted && observedEpoch === diagnosticsEpoch) recordDiagnostic('realtime', result === 'connected' ? 'connected' : result === 'timeout' ? 'timeout' : 'unavailable');
      resolve(result);
    };
    const cancel = () => finish('unavailable');
    const timer = setTimeout(() => finish('timeout'), 5000);
    signal.addEventListener('abort', cancel, { once: true });
    try {
      socket = new WebSocket(`${WS_URL}/realtime?token=${encodeURIComponent(session!.access_token)}`);
      socket.onopen = () => finish('connected');
      socket.onerror = () => finish('unavailable');
      socket.onclose = () => finish('unavailable');
    } catch { finish('unavailable'); }
  });
}

/** Same authentication, refresh and rate-limit handling; only safe raster bytes. */
export function apiPostImage(path: string, body: unknown, signal?: AbortSignal): Promise<Result<Blob>> {
  return request<Blob>(path, { method: 'POST', body: JSON.stringify(body), signal }, true, 'image');
}

/**
 * Like `apiPost`, plus a caller-supplied `RequestInit` override — the one
 * caller that needs this is a `pagehide` handler that must set `keepalive:
 * true` so the request survives the page being torn down before the promise
 * it returns would ever resolve (src/lib/reviewSession.ts).
 */
export function apiPatch<T>(path: string, body: unknown, init?: Partial<RequestInit>): Promise<Result<T>> {
  return request<T>(path, { method: 'PATCH', body: JSON.stringify(body), ...init });
}

// --- query builder -----------------------------------------------------------

type Row = Record<string, any>;

class QueryBuilder<T = Row[]> implements PromiseLike<Result<T>> {
  private readonly params = new URLSearchParams();
  private method: 'GET' | 'POST' | 'PATCH' | 'DELETE' = 'GET';
  private payload: unknown;
  private singleMode: 'one' | 'maybe' | null = null;
  private preferHeader: string | null = null;

  constructor(private readonly table: string) {}

  /**
   * `options` mirrors supabase-js. `count` asks the server for the total number
   * of matching rows regardless of any limit, and `head` says the caller wants
   * only that total and no rows at all.
   *
   * These were previously accepted and dropped, because the exported client is
   * cast to supabase-js's type and the compiler checked call sites against that
   * rather than against this class. AnalyticsView, DashboardView and
   * ReportsView all pass them, so every stat tile they render was reading an
   * undefined count off a full page of rows.
   */
  select(columns = '*', options?: { count?: 'exact' | 'planned' | 'estimated'; head?: boolean }): this {
    this.params.set('select', columns);
    if (options?.count) this.params.set('count', options.count);
    if (options?.head) this.params.set('head', 'true');
    return this;
  }

  insert(values: Row | Row[]): this {
    this.method = 'POST';
    this.payload = values;
    return this;
  }

  update(values: Row): this {
    this.method = 'PATCH';
    this.payload = values;
    return this;
  }

  /**
   * Mirrors PostgREST's own upsert convention — on_conflict query param plus
   * a Prefer: resolution=merge-duplicates header — which is what
   * server/src/data/routes.ts's insertOne() looks for. Genuinely upserts
   * server-side rather than degrading to a plain insert.
   */
  upsert(values: Row | Row[], options?: { onConflict?: string }): this {
    this.method = 'POST';
    this.payload = values;
    this.preferHeader = 'resolution=merge-duplicates';
    if (options?.onConflict) this.params.set('on_conflict', options.onConflict);
    return this;
  }

  delete(): this {
    this.method = 'DELETE';
    return this;
  }

  eq(column: string, value: unknown): this  { return this.filter(column, 'eq', value); }
  neq(column: string, value: unknown): this { return this.filter(column, 'neq', value); }
  gt(column: string, value: unknown): this  { return this.filter(column, 'gt', value); }
  gte(column: string, value: unknown): this { return this.filter(column, 'gte', value); }
  lt(column: string, value: unknown): this  { return this.filter(column, 'lt', value); }
  lte(column: string, value: unknown): this { return this.filter(column, 'lte', value); }
  like(column: string, value: string): this { return this.filter(column, 'like', value); }
  ilike(column: string, value: string): this { return this.filter(column, 'ilike', value); }

  is(column: string, value: null | boolean): this {
    this.params.append(column, `is.${value === null ? 'null' : String(value)}`);
    return this;
  }

  in(column: string, values: readonly unknown[]): this {
    this.params.append(column, `in.(${values.map((v) => String(v)).join(',')})`);
    return this;
  }

  not(column: string, operator: string, value: unknown): this {
    this.params.append(column, `not.${operator}.${String(value)}`);
    return this;
  }

  or(expression: string): this {
    this.params.append('or', `(${expression})`);
    return this;
  }

  match(criteria: Row): this {
    for (const [column, value] of Object.entries(criteria)) this.eq(column, value);
    return this;
  }

  order(column: string, options?: { ascending?: boolean; nullsFirst?: boolean }): this {
    const direction = options?.ascending === false ? 'desc' : 'asc';
    const nulls =
      options?.nullsFirst === undefined ? '' : options.nullsFirst ? '.nullsfirst' : '.nullslast';
    // Repeated .order() calls compose left-to-right, as in PostgREST.
    const existing = this.params.get('order');
    const term = `${column}.${direction}${nulls}`;
    this.params.set('order', existing ? `${existing},${term}` : term);
    return this;
  }

  limit(count: number): this {
    this.params.set('limit', String(count));
    return this;
  }

  range(from: number, to: number): this {
    this.params.set('offset', String(from));
    this.params.set('limit', String(to - from + 1));
    return this;
  }

  single(): QueryBuilder<Row> {
    this.singleMode = 'one';
    return this as unknown as QueryBuilder<Row>;
  }

  maybeSingle(): QueryBuilder<Row | null> {
    this.singleMode = 'maybe';
    return this as unknown as QueryBuilder<Row | null>;
  }

  private filter(column: string, operator: string, value: unknown): this {
    this.params.append(column, `${operator}.${String(value)}`);
    return this;
  }

  then<R1 = Result<T>, R2 = never>(
    onfulfilled?: ((value: Result<T>) => R1 | PromiseLike<R1>) | null,
    onrejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null,
  ): PromiseLike<R1 | R2> {
    return this.execute().then(onfulfilled, onrejected);
  }

  private async execute(): Promise<Result<T>> {
    const query = this.params.toString();
    const path = `/data/${this.table}${query ? `?${query}` : ''}`;

    const init: RequestInit = { method: this.method };
    if (this.payload !== undefined) init.body = JSON.stringify(this.payload);
    if (this.preferHeader) init.headers = { Prefer: this.preferHeader };

    const result = await request<Row[]>(path, init);
    if (result.error) return { data: null, error: result.error, count: null };

    const count = result.count ?? null;

    const rows = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

    if (this.singleMode === 'one') {
      if (rows.length !== 1) {
        // Mirrors PostgREST's PGRST116, which several call sites check for.
        return {
          data: null,
          error: {
            message: 'JSON object requested, multiple (or no) rows returned',
            code: 'PGRST116',
          },
        };
      }
      return { data: rows[0] as T, error: null, count };
    }

    if (this.singleMode === 'maybe') {
      return { data: (rows[0] ?? null) as T, error: null, count };
    }

    return { data: rows as T, error: null, count };
  }
}

// --- realtime ------------------------------------------------------------
//
// Backs three call sites: two postgres_changes subscriptions (alerts/tasks in
// NotificationCenter, appointments in DailyScheduleView) and one presence
// channel (NotePresenceIndicator). See server/src/realtime for the allowlist
// this talks to — arbitrary tables are not supported, only what these three
// components actually use.

type PostgresChangesCallback = (payload: {
  eventType: 'INSERT' | 'UPDATE' | 'DELETE';
  new: Row | null;
  old: Row | null;
}) => void;
type PresenceCallback = () => void;
type SubscribeStatusCallback = (status: 'SUBSCRIBED' | 'CLOSED' | 'CHANNEL_ERROR') => void;

let socket: WebSocket | null = null;
let socketReady: Promise<WebSocket> | null = null;
/** Counts sessions, so a connection still opening when its session ended is not kept. */
let socketEpoch = 0;
let rejoinTimer: ReturnType<typeof setTimeout> | null = null;
let rejoinAttempts = 0;
const activeChannels = new Set<RealtimeChannel>();

/** The server ended the connection because its token has expired or been ended (server/src/realtime/routes.ts). */
const ACCESS_ENDED_CLOSE_CODE = 4001;
const REJOIN_DELAY_MS = 1_000;
const MAX_REJOIN_DELAY_MS = 60_000;
/** A connection that lasted this long was a good one; the next drop starts from the short delay again. */
const STABLE_CONNECTION_MS = 10_000;

/** Whether an access token has run out, by its own expiry. One that cannot be read is left to the server. */
function tokenExpired(token: string): boolean {
  try {
    const claims = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return typeof claims.exp === 'number' && claims.exp * 1000 <= Date.now();
  } catch {
    return false;
  }
}

/**
 * Closes the live connection with the session it belongs to.
 *
 * It was left open at sign-out, and the next person to sign in on the same
 * page was handed it: a connection still authenticated as the one before.
 */
function dropSocket(): void {
  if (rejoinTimer) clearTimeout(rejoinTimer);
  rejoinTimer = null;
  rejoinAttempts = 0;
  socketEpoch += 1;
  const open = socket;
  socket = null;
  socketReady = null;
  open?.close();
}

/**
 * Brings the live connection back after it drops, and every channel with it.
 *
 * Nothing did. A deploy, a proxy timeout or a laptop closed over lunch ended
 * live updates for as long as the page stayed open, with no sign of it: the
 * day's schedule simply stopped hearing about new bookings.
 *
 * `endedToken` is the token the server has just said is over. The session is
 * renewed before trying again, and if it cannot be, this browser is signed out
 * here — which is what makes "sign out everywhere" reach a device that nobody
 * is touching. Any other drop reuses the token while it lasts, so a clinic
 * whose firewall refuses WebSockets does not renew its sessions all day.
 */
function rejoinLater(endedToken?: string): void {
  if (rejoinTimer || !session || (activeChannels.size === 0 && !endedToken)) return;
  const delay = Math.min(MAX_REJOIN_DELAY_MS, REJOIN_DELAY_MS * 2 ** rejoinAttempts);
  rejoinAttempts += 1;
  rejoinTimer = setTimeout(() => {
    rejoinTimer = null;
    void (async () => {
      if (!session) return;
      // Something else may have renewed it meanwhile; a password change does.
      if (session.access_token === endedToken || tokenExpired(session.access_token)) await refreshSession();
      if (!session || activeChannels.size === 0) return;
      try {
        await getSocket();
      } catch {
        rejoinLater();
        return;
      }
      for (const channel of [...activeChannels]) void channel.join();
    })();
    // Spread out, so a restarted server is not met by every browser at once.
  }, delay / 2 + Math.random() * (delay / 2));
}

async function getSocket(): Promise<WebSocket> {
  if (socket && socket.readyState === WebSocket.OPEN) return socket;

  if (socketReady) return socketReady;
  const attempt = (async () => {
    if (!session) await refreshSession();
    if (!session) throw new Error('Cannot open realtime connection: not signed in');

    const epoch = socketEpoch;
    const token = session.access_token;
    const ws = new WebSocket(`${WS_URL}/realtime?token=${encodeURIComponent(token)}`);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve(), { once: true });
      ws.addEventListener('error', () => reject(new Error('Realtime connection failed')), { once: true });
    });
    if (epoch !== socketEpoch) {
      ws.close();
      throw new Error('Realtime connection abandoned: the session changed while it opened');
    }

    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      for (const channel of activeChannels) channel.handleMessage(msg);
    });

    const openedAt = Date.now();
    ws.addEventListener('close', (event) => {
      // Not the current one: dropSocket() closed it, and nothing is waiting for it.
      if (socket !== ws) return;
      socket = null;
      socketReady = null;
      if (Date.now() - openedAt >= STABLE_CONNECTION_MS) rejoinAttempts = 0;
      rejoinLater(event?.code === ACCESS_ENDED_CLOSE_CODE ? token : undefined);
    });

    socket = ws;
    return ws;
  })();
  // A failed attempt (before sign-in, or a refused connection) must not be the
  // answer every later caller gets: forget it so the next call tries again.
  attempt.catch(() => { if (socketReady === attempt) socketReady = null; });
  socketReady = attempt;
  return attempt;
}

/** `physician_id=eq.<id>`, the one row filter the live connection understands. */
const CLINICIAN_FILTER = /^physician_id=eq\.([0-9a-f-]{36})$/i;

class RealtimeChannel {
  readonly topic: string;
  private pgCallbacks: Array<{ table: string; event: string; physicianId?: string; cb: PostgresChangesCallback }> = [];
  private presenceCallbacks: PresenceCallback[] = [];
  private presenceStore: Record<string, unknown[]> = {};
  private subscribed = false;
  private statusCallback?: SubscribeStatusCallback;

  constructor(name: string, _opts?: { config?: { presence?: { key: string } } }) {
    this.topic = `realtime:${name}`;
    // _opts.config.presence.key is accepted for call-site compatibility but
    // unused: the server keys presence by the connection's authenticated
    // identity (from the access token), not a client-declared key, so there
    // is nothing here that would change server-side behaviour.
  }

  on(
    type: 'postgres_changes',
    filter: { event: string; schema: string; table: string; filter?: string },
    callback: PostgresChangesCallback,
  ): this;
  on(type: 'presence', filter: { event: 'sync' | 'join' | 'leave' }, callback: PresenceCallback): this;
  on(
    type: string,
    filter: { table?: string; event?: string; filter?: string },
    callback: PostgresChangesCallback | PresenceCallback,
  ): this {
    if (type === 'postgres_changes' && filter.table) {
      // '*' (subscribe to everything) is what DailyScheduleView passes; the
      // server takes an explicit events array or, absent one, defaults to
      // every event it allows for that table — the same effect — so '*'
      // is simply not forwarded rather than requiring the server to
      // special-case a wildcard string it would have to parse back out.
      this.pgCallbacks.push({
        table: filter.table,
        event: filter.event ?? '*',
        // Passed on so the server can skip changes that are not this
        // clinician's without looking each one up. What a connection may see
        // is decided there either way.
        physicianId: CLINICIAN_FILTER.exec(filter.filter ?? '')?.[1],
        cb: callback as PostgresChangesCallback,
      });
    } else if (type === 'presence') {
      this.presenceCallbacks.push(callback as PresenceCallback);
    }
    return this;
  }

  /**
   * Synchronous, like the real subscribe(): callers assign its return value
   * directly (`const ch = supabase.channel(...).on(...).subscribe()`) and
   * pass that same reference to removeChannel() later. Returning a Promise
   * here instead would hand callers a Promise where they store — and later
   * try to unsubscribe — a channel, which is exactly the kind of change that
   * compiles today (this file's types would allow it) but breaks at runtime
   * three components over. The actual connection work happens in join();
   * `statusCallback` reports its outcome whenever it resolves, same as
   * upstream — and again each time the connection is restored, which is when a
   * screen should read again whatever changed while it was not listening.
   */
  subscribe(statusCallback?: SubscribeStatusCallback): this {
    this.statusCallback = statusCallback;
    activeChannels.add(this);
    void this.join();
    return this;
  }

  /** Asks the server for this channel's events, on whichever connection is current. */
  async join(): Promise<void> {
    try {
      const ws = await getSocket();
      // Unsubscribed while it was connecting: the server would go on sending
      // to a channel nobody holds.
      if (!activeChannels.has(this)) return;
      // Only the first registered postgres_changes table is sent — this
      // channel type supports one table per channel, matching every actual
      // call site today.
      const first = this.pgCallbacks[0];
      const events = first && first.event !== '*' ? [first.event] : undefined;
      ws.send(
        JSON.stringify({ type: 'subscribe', topic: this.topic, table: first?.table, events, physicianId: first?.physicianId }),
      );
      this.subscribed = true;
      this.statusCallback?.('SUBSCRIBED');
    } catch {
      this.statusCallback?.('CHANNEL_ERROR');
      rejoinLater();
    }
  }

  async track(state: Record<string, unknown>): Promise<void> {
    const ws = await getSocket();
    ws.send(JSON.stringify({ type: 'track', topic: this.topic, state }));
  }

  async untrack(): Promise<void> {
    if (!socket) return;
    socket.send(JSON.stringify({ type: 'untrack', topic: this.topic }));
  }

  presenceState<P = unknown>(): Record<string, P[]> {
    return this.presenceStore as Record<string, P[]>;
  }

  unsubscribe(): void {
    if (socket && this.subscribed) {
      socket.send(JSON.stringify({ type: 'unsubscribe', topic: this.topic }));
    }
    activeChannels.delete(this);
    this.subscribed = false;
  }

  handleMessage(msg: any): void {
    if (msg.topic !== this.topic) return;

    if (msg.type === 'postgres_changes') {
      for (const { table, cb } of this.pgCallbacks) {
        if (table === msg.table) cb({ eventType: msg.eventType, new: msg.new, old: msg.old });
      }
    } else if (msg.type === 'presence' && msg.event === 'sync') {
      this.presenceStore = msg.state;
      for (const cb of this.presenceCallbacks) cb();
    }
  }
}

// --- public client -----------------------------------------------------------

/**
 * How long one object PUT may take: a 30 s floor plus the time the body needs at
 * 32 KB/s (a very poor uplink), never more than ten minutes. A 30-second scribe
 * segment (~1 MB) gets about a minute; an 8-minute piece (~15 MB) about eight.
 */
export function uploadTimeoutMs(bytes: number): number {
  return Math.min(10 * 60_000, 30_000 + Math.ceil(bytes / 32_768) * 1000);
}

export const api = {
  /**
   * Typed against the generated Database types for tables the schema knows
   * about, so most call sites — which use the default `select('*')` shape —
   * get real row types instead of `any`. Precision is lost wherever a call
   * narrows columns (`.select('id,name')`) or embeds a resource
   * (`.select('*, patients(...)')`); supabase-js itself only recovers that
   * with an explicit type argument, which existing call sites don't provide
   * either, so this is not a regression so much as an honest reflection of
   * what was already unchecked.
   *
   * A single generic signature rather than an overload set: overloaded method
   * signatures inside an object literal type-check fine under `tsc`, but
   * esbuild — what Vite actually uses to transpile this file — cannot parse
   * them and fails the production build with a syntax error. `tsc --noEmit`
   * passing did not catch that; only running the real build did. `T extends
   * TableName` alone still gives every real call site (which all pass an
   * actual table name literal) the same inferred row type.
   */
  from<T extends TableName | string>(
    table: T,
  ): T extends TableName ? QueryBuilder<LooseRow<Tables[T]['Row']>[]> : QueryBuilder<Row[]> {
    return new QueryBuilder(table) as any;
  },


  channel(name: string, opts?: { config?: { presence?: { key: string } } }) {
    return new RealtimeChannel(name, opts);
  },

  removeChannel(channel: RealtimeChannel): void {
    channel.unsubscribe();
  },

  getChannels(): RealtimeChannel[] {
    return [...activeChannels];
  },

  /**
   * Calls one of the server's allowlisted database functions.
   *
   * Used where a write is several rows that must all happen or none — creating
   * a practice and its owner membership is the case that forced it, because as
   * two requests there is no transaction across them and a failure between
   * leaves an orphan.
   *
   * The server exposes a fixed list (server/src/data/rpc.ts), not the schema's
   * functions at large, so a name absent from that list is a 404 whether the
   * function exists or not.
   */
  rpc<T = unknown>(name: string, args?: Row): Promise<Result<T>> {
    return request<T>(`/rpc/${name}`, { method: 'POST', body: JSON.stringify(args ?? {}) });
  },

  billing: {
    status(): Promise<Result<BillingStatus>> {
      return request<BillingStatus>('/billing/status');
    },
    checkout(plan: 'pro_monthly' | 'pro_yearly' = 'pro_monthly'): Promise<Result<{ url: string }>> {
      return request<{ url: string }>('/billing/checkout', {
        method: 'POST',
        body: JSON.stringify({ plan }),
      });
    },
    portal(): Promise<Result<{ url: string }>> {
      return request<{ url: string }>('/billing/portal', { method: 'POST' });
    },
    /**
     * On return from checkout: has the server apply the payment now, without waiting for Stripe's own report.
     * `duplicate`: there was an active subscription for the same thing already, and both will be charged.
     */
    confirm(sessionId: string): Promise<Result<{ confirmed: boolean; duplicate?: boolean }>> {
      return request<{ confirmed: boolean; duplicate?: boolean }>('/billing/checkout/confirm', {
        method: 'POST',
        body: JSON.stringify({ sessionId }),
      });
    },
    /** Makes a clinic for an account that is in none, so there is one to buy the clinic plan and staff seats for. */
    createClinic(name: string): Promise<Result<{ id: string; name: string }>> {
      return request<{ id: string; name: string }>('/billing/clinic', { method: 'POST', body: JSON.stringify({ name }) });
    },
    /** Checkout for a practice's clinic plan, one seat per clinician. Owner only. */
    clinicCheckout(practiceId: string, seats: number): Promise<Result<{ url: string }>> {
      return request<{ url: string }>('/billing/clinic/checkout', {
        method: 'POST',
        body: JSON.stringify({ practiceId, seats }),
      });
    },
    clinicPortal(practiceId: string): Promise<Result<{ url: string }>> {
      return request<{ url: string }>('/billing/clinic/portal', {
        method: 'POST',
        body: JSON.stringify({ practiceId }),
      });
    },
    /** A clinic's clinicians, in the order the seats cover them, then those who have left. For its owner and admins. */
    clinicians(practiceId: string): Promise<Result<{ clinicians: ClinicClinician[] }>> {
      return request(`/billing/clinic/clinicians?practiceId=${encodeURIComponent(practiceId)}`);
    },
    /** Takes a clinician out of the clinic, or restores them. Answers with the list as it now is. */
    setClinicianActive(practiceId: string, userId: string, active: boolean): Promise<Result<{ clinicians: ClinicClinician[] }>> {
      return request(`/billing/clinic/clinicians/${encodeURIComponent(userId)}`, { method: 'PATCH', body: JSON.stringify({ practiceId, active }) });
    },
    /** Hands the clinic to one of its clinicians. The present owner only, who proves who they are again. */
    makeClinicOwner(practiceId: string, userId: string, proof: AccountProof): Promise<Result<{ clinicians: ClinicClinician[] }>> {
      return request(`/billing/clinic/clinicians/${encodeURIComponent(userId)}/owner`, { method: 'POST', body: JSON.stringify({ practiceId, ...proof }) });
    },
    /** Checkout for a practice's office staff seats, one per staff member. Owner only. */
    staffCheckout(practiceId: string, seats: number): Promise<Result<{ url: string }>> {
      return request<{ url: string }>('/billing/clinic/staff/checkout', {
        method: 'POST',
        body: JSON.stringify({ practiceId, seats }),
      });
    },
  },

  /**
   * The front desk: a clinic's office staff, with a paid seat, on the schedules
   * of the clinicians who opened them (server/src/frontdesk/routes.ts).
   */
  frontDesk: {
    overview(practiceId?: string): Promise<Result<FrontDeskOverview>> {
      return request<FrontDeskOverview>(`/front-desk${practiceId ? `?practiceId=${encodeURIComponent(practiceId)}` : ''}`);
    },
    /** One day's visits. With `known`, the version already on screen, a day that has not changed is answered without them. */
    schedule(practiceId: string, date: string, known?: string): Promise<Result<FrontDeskDay>> {
      return request(`/front-desk/schedule?practiceId=${encodeURIComponent(practiceId)}&date=${encodeURIComponent(date)}${known ? `&known=${encodeURIComponent(known)}` : ''}`);
    },
    /** `more`: the search matched more patients than were sent, so a name that is missing may still be on the list. */
    findPatients(practiceId: string, clinicianId: string, q: string): Promise<Result<{ patients: FrontDeskPatient[]; more?: boolean }>> {
      return request(`/front-desk/patients?practiceId=${encodeURIComponent(practiceId)}&clinicianId=${encodeURIComponent(clinicianId)}&q=${encodeURIComponent(q)}`);
    },
    /**
     * Registers a patient. When they may already be on the clinician's list nobody is registered: `patient` is null and
     * `matches` says who it may be. `confirmedNew` says it is somebody else.
     */
    registerPatient(input: { practiceId: string; clinicianId: string; firstName: string; lastName: string; dateOfBirth?: string; confirmedNew?: boolean } & FrontDeskContact): Promise<Result<{ patient: FrontDeskPatient | null; matches?: FrontDeskPatient[] }>> {
      return request('/front-desk/patients', { method: 'POST', body: JSON.stringify(input) });
    },
    updateContact(patientId: string, input: { practiceId: string } & FrontDeskContact): Promise<Result<{ patient: FrontDeskPatient }>> {
      return request(`/front-desk/patients/${encodeURIComponent(patientId)}`, { method: 'PATCH', body: JSON.stringify(input) });
    },
    bookVisit(input: { practiceId: string; clinicianId: string; patientId: string; scheduledAt: string; durationMinutes: number; appointmentType: string }): Promise<Result<{ visit: FrontDeskVisit }>> {
      return request('/front-desk/visits', { method: 'POST', body: JSON.stringify(input) });
    },
    changeVisit(visitId: string, input: { practiceId: string; scheduledAt?: string; durationMinutes?: number; status?: string; reason?: string }): Promise<Result<{ visit: FrontDeskVisit }>> {
      return request(`/front-desk/visits/${encodeURIComponent(visitId)}`, { method: 'PATCH', body: JSON.stringify(input) });
    },
    /** The practices this account is a clinician in, and whether each one's front desk may run their schedule. */
    clinicianAccess(): Promise<Result<{ practices: FrontDeskClinicianPractice[]; staffSeatsOnSale: boolean }>> {
      return request('/front-desk/clinician');
    },
    setClinicianAccess(practiceId: string, allowed: boolean): Promise<Result<{ practiceId: string; allowed: boolean }>> {
      return request('/front-desk/clinician', { method: 'PUT', body: JSON.stringify({ practiceId, allowed }) });
    },
    /** Where this account starts, and the office staff invitations waiting for it. */
    account(): Promise<Result<FrontDeskAccount>> {
      return request('/front-desk/account');
    },
    answerInvitation(invitationId: string, answer: 'accept' | 'decline'): Promise<Result<{ id: string; state: string }>> {
      return request(`/front-desk/invitations/${encodeURIComponent(invitationId)}/${answer}`, { method: 'POST', body: '{}' });
    },
    /** A practice's office staff, current and former, for its owner and admins. */
    staffRoster(practiceId: string): Promise<Result<FrontDeskStaffRoster>> {
      return request(`/front-desk/staff?practiceId=${encodeURIComponent(practiceId)}`);
    },
    /** Takes a staff member off the front desk, or restores them. Answers with the roster as it now is. */
    setStaffActive(practiceId: string, userId: string, active: boolean): Promise<Result<FrontDeskStaffRoster>> {
      return request(`/front-desk/staff/${encodeURIComponent(userId)}`, { method: 'PATCH', body: JSON.stringify({ practiceId, active }) });
    },
    /** Makes two-factor the clinic's rule at its front desk, or each staff member's choice again. Answers with the roster. */
    setStaffTwoFactorRequirement(practiceId: string, requireTwoFactor: boolean): Promise<Result<FrontDeskStaffRoster>> {
      return request('/front-desk/staff/policy', { method: 'PUT', body: JSON.stringify({ practiceId, requireTwoFactor }) });
    },
  },

  account: {
    /** What deleting this account would do besides its records: what it stops paying for, and the clinics it owns. */
    closing(): Promise<Result<AccountClosing>> {
      return request<AccountClosing>('/account/delete');
    },
    /**
     * Deletes this account, for good. `storageCleared` is false when uploaded files are left behind;
     * `subscriptionCancelled`, when it was paying for something (absent from an older server).
     */
    remove(proof: AccountProof): Promise<Result<{ success: boolean; storageCleared: boolean | null; subscriptionCancelled?: boolean }>> {
      return request('/account/delete', { method: 'POST', body: JSON.stringify(proof) });
    },
  },

  admin: {
    session(): Promise<Result<{ role: 'superadmin'; userId: string }>> {
      return request('/admin/session');
    },
    dashboard(): Promise<Result<AdminDashboardData>> {
      return request('/admin/dashboard');
    },
    users(filters: { search?: string; status?: string; role?: string; page?: number; pageSize?: number; sortBy?: string; sortDir?: 'asc' | 'desc' } = {}): Promise<Result<{ users: AdminUserSummary[]; total: number; page: number; pageSize: number }>> {
      const query = new URLSearchParams();
      if (filters.search) query.set('search', filters.search);
      if (filters.status) query.set('status', filters.status);
      if (filters.role) query.set('role', filters.role);
      if (filters.page) query.set('page', String(filters.page));
      if (filters.pageSize) query.set('pageSize', String(filters.pageSize));
      if (filters.sortBy) query.set('sortBy', filters.sortBy);
      if (filters.sortDir) query.set('sortDir', filters.sortDir);
      return request(`/admin/users?${query.toString()}`);
    },
    userDetail(userId: string): Promise<Result<AdminUserDetailResponse>> {
      return request(`/admin/users/${encodeURIComponent(userId)}`);
    },
    verifications(filters: { status?: string; page?: number; pageSize?: number; sortBy?: string; sortDir?: 'asc' | 'desc' } = {}): Promise<Result<{ verifications: AdminVerificationRow[]; total: number; page: number; pageSize: number }>> {
      const query = new URLSearchParams();
      if (filters.status) query.set('status', filters.status);
      if (filters.page) query.set('page', String(filters.page));
      if (filters.pageSize) query.set('pageSize', String(filters.pageSize));
      if (filters.sortBy) query.set('sortBy', filters.sortBy);
      if (filters.sortDir) query.set('sortDir', filters.sortDir);
      const suffix = query.toString() ? `?${query.toString()}` : '';
      return request(`/admin/verifications${suffix}`);
    },
    async changePassword(currentPassword: string, newPassword: string, code?: string): Promise<Result<{ changed: boolean }>> {
      const result = await request<{ changed: boolean; accessToken: string; user: SessionUser }>('/admin/me/password', {
        method: 'POST', body: JSON.stringify({ currentPassword, newPassword, code }),
      });
      if (result.error || !result.data?.accessToken) {
        return { data: null, error: result.error ?? { message: 'Could not update password' } };
      }
      const next = { access_token: result.data.accessToken, user: toSessionUser(result.data.user) };
      setSessionState(next, 'TOKEN_REFRESHED');
      authBus()?.postMessage({ type: 'session', accessToken: next.access_token, user: next.user });
      return { data: { changed: result.data.changed }, error: null };
    },
    setUserStatus(userId: string, active: boolean, reason: string): Promise<Result<{ id: string; active: boolean }>> {
      return request(`/admin/users/${encodeURIComponent(userId)}/status`, {
        method: 'PATCH', body: JSON.stringify({ active, reason }),
      });
    },
    setProfessionalVerification(userId: string, status: 'verified' | 'rejected' | 'needs_more_information' | 'pending', reason: string): Promise<Result<{ id: string; status: string }>> {
      return request(`/admin/users/${encodeURIComponent(userId)}/professional-verification`, {
        method: 'PATCH', body: JSON.stringify({ status, reason }),
      });
    },
    subscriptions(filters: { page?: number; pageSize?: number } = {}): Promise<Result<{ subscriptions: AdminSubscriptionSummary[]; total: number; page: number; pageSize: number }>> {
      const query = new URLSearchParams();
      if (filters.page) query.set('page', String(filters.page));
      if (filters.pageSize) query.set('pageSize', String(filters.pageSize));
      const suffix = query.toString() ? `?${query.toString()}` : '';
      return request(`/admin/subscriptions${suffix}`);
    },
    /** The clinics, those that pay for something first. */
    clinics(filters: { page?: number; pageSize?: number } = {}): Promise<Result<{ clinics: AdminClinic[]; total: number; page: number; pageSize: number }>> {
      const query = new URLSearchParams();
      if (filters.page) query.set('page', String(filters.page));
      if (filters.pageSize) query.set('pageSize', String(filters.pageSize));
      const suffix = query.toString() ? `?${query.toString()}` : '';
      return request(`/admin/clinics${suffix}`);
    },
    system(filters: { page?: number; pageSize?: number } = {}): Promise<Result<AdminSystemData>> {
      const query = new URLSearchParams();
      if (filters.page) query.set('page', String(filters.page));
      if (filters.pageSize) query.set('pageSize', String(filters.pageSize));
      const suffix = query.toString() ? `?${query.toString()}` : '';
      return request(`/admin/system${suffix}`);
    },
    audit(filters: { eventType?: string; page?: number; pageSize?: number } | string = {}): Promise<Result<{ events: AdminAuditEvent[]; total: number; page: number; pageSize: number }>> {
      const normalized = typeof filters === 'string' ? { eventType: filters } : filters;
      const query = new URLSearchParams();
      if (normalized.eventType) query.set('eventType', normalized.eventType);
      if (normalized.page) query.set('page', String(normalized.page));
      if (normalized.pageSize) query.set('pageSize', String(normalized.pageSize));
      const suffix = query.toString() ? `?${query.toString()}` : '';
      return request(`/admin/audit${suffix}`);
    },
  },
  oscar: {
    integrations(): Promise<Result<{ integrations: OscarIntegrationSummary[]; liveModeEnabled: boolean }>> {
      return request('/oscar/integrations');
    },
    initiate(integrationId: string): Promise<Result<{ authorizationUrl: string; mode: 'live' | 'test' }>> {
      return request(`/oscar/integrations/${encodeURIComponent(integrationId)}/oauth/initiate`, { method: 'POST' });
    },
    callback(input: { state: string; oauthToken: string; oauthVerifier: string }): Promise<Result<{ connected: true; provider: { displayName: string }; mode: 'live' | 'test'; integrationId: string }>> {
      return request('/oscar/oauth/callback', { method: 'POST', body: JSON.stringify(input) });
    },
    disconnect(integrationId: string): Promise<Result<null>> {
      return request(`/oscar/integrations/${encodeURIComponent(integrationId)}/disconnect`, { method: 'POST' });
    },
    testConnection(integrationId: string): Promise<Result<{
      status: 'passed';
      provider: { displayName: string };
      capabilities: OscarIntegrationSummary['capabilities'];
    }>> {
      return request(`/oscar/integrations/${encodeURIComponent(integrationId)}/connection-test`, {
        method: 'POST', body: '{}',
      });
    },
    schedule(integrationId: string, date: string): Promise<Result<{ appointments: OscarAppointmentSummary[]; mode: 'live' | 'test' }>> {
      return request(`/oscar/integrations/${encodeURIComponent(integrationId)}/schedule?date=${encodeURIComponent(date)}`);
    },
    patient(integrationId: string, demographicReference: string): Promise<Result<{ patient: OscarPatientSummary; mode: 'live' | 'test' }>> {
      return request(`/oscar/integrations/${encodeURIComponent(integrationId)}/patients/${encodeURIComponent(demographicReference)}`);
    },
    searchPatients(integrationId: string, query: string): Promise<Result<{ patients: OscarPatientSummary[]; mode: 'live' | 'test' }>> {
      return request(`/oscar/integrations/${encodeURIComponent(integrationId)}/patients/search?q=${encodeURIComponent(query)}`);
    },
    createConsultation(integrationId: string, input: { appointmentSelectionToken: string; noteId?: string | null } | { demographicReference: string; patientLabel?: string; noteId?: string | null }): Promise<Result<{ consultation: { id: string; note_id: string | null; patient_id: string; created_at: string }; localPatient: { id: string; firstName: string; lastName: string }; duplicatePrevented: boolean }>> {
      return request(`/oscar/integrations/${encodeURIComponent(integrationId)}/consultations`, { method: 'POST', body: JSON.stringify(input) });
    },
    attachNote(consultationId: string, noteId: string): Promise<Result<{ consultation: { id: string; note_id: string } }>> {
      return request(`/oscar/consultations/${encodeURIComponent(consultationId)}/attach-note`, { method: 'POST', body: JSON.stringify({ noteId }) });
    },
    noteSync(noteId: string): Promise<Result<OscarNoteSyncSummary>> {
      return request(`/oscar/notes/${encodeURIComponent(noteId)}/sync`);
    },
    sendNote(noteId: string, consultationId?: string): Promise<Result<{ status: 'SENT' | 'FAILED'; mode?: 'test'; duplicatePrevented?: boolean }>> {
      return request(`/oscar/notes/${encodeURIComponent(noteId)}/send`, { method: 'POST', body: JSON.stringify(consultationId ? { consultationId } : {}) });
    },
  },

  sendLabOrder(orderId: string) {
    return request(`/interop/lab-orders/${encodeURIComponent(orderId)}/send`, { method: 'POST' });
  },

  emailClinicalNote(noteId: string, to: string): Promise<Result<{ ok: boolean }>> {
    return request(`/clinical/notes/${encodeURIComponent(noteId)}/email`, {
      method: 'POST',
      body: JSON.stringify({ to }),
    });
  },

  functions: {
    /**
     * `headers` is part of supabase-js's invoke options and is forwarded to the
     * request, so a call site that attaches its own header gets it on the wire
     * rather than having it silently dropped.
     *
     * One caveat worth knowing before relying on it: request() sets
     * Authorization from the live session *after* these headers are applied, so
     * a caller-supplied Authorization only survives when there is no session.
     * That is not a problem for the one call site that passes one today
     * (SecuritySettingsView's delete-account, which passes the session's own
     * access token), but a header meant to authenticate as somebody else would
     * not do what its author expected.
     */
    async invoke(
      name: string,
      options?: { body?: unknown; headers?: Record<string, string> },
    ): Promise<Result<any>> {
      const path = FUNCTION_ROUTES[name] ?? `/ai/${name}`;
      return request(path, {
        method: 'POST',
        headers: options?.headers,
        body: JSON.stringify(options?.body ?? {}),
      });
    },
  },

  storage: {
    from(_bucket: string) {
      return {
        /**
         * `file` is a Blob rather than a File because the voice recorder uploads
         * the WAV it encodes in memory, which never was a File.
         *
         * Of supabase-js's upload options only `contentType` is honoured: it is
         * what /storage/upload-url signs the PUT with, and it is the only way an
         * in-memory Blob whose own `type` is unset can land in S3 as anything
         * other than a generic octet-stream.
         *
         * `cacheControl` and `upsert` are accepted and ignored, and that is safe
         * for reasons specific to this server rather than a shrug. `upsert` has
         * nothing to act on: the server mints its own `<userId>/<uuid><ext>` key
         * per request and never reuses the client's path, so no upload can
         * collide with an existing object and neither overwriting nor failing on
         * conflict is reachable. `cacheControl` would set the object's
         * Cache-Control header, but every read is a presigned GET that expires
         * in minutes (see createSignedUrl below), so a long cache lifetime on
         * the object cannot be exercised anyway.
         */
        async upload(
          path: string,
          file: Blob,
          options?: { contentType?: string; cacheControl?: string; upsert?: boolean },
        ) {
          const contentType = options?.contentType ?? file.type;

          const signed = await request<{
            url: string;
            key: string;
            headers?: Record<string, string>;
          }>('/storage/upload-url', {
            method: 'POST',
            // The size is part of what gets signed, so it has to be declared
            // up front and has to be true: S3 compares it against the body's
            // own Content-Length and refuses the PUT if they differ. Declaring
            // it is not a courtesy — the route requires it, because a
            // signature with no length in it is an unbounded write.
            body: JSON.stringify({ fileName: path, contentType, contentLength: file.size }),
          });
          if (signed.error || !signed.data) return { data: null, error: signed.error };

          // Whatever the signer says it signed, sent back verbatim. Every
          // signed header has to be present or the PUT is
          // SignatureDoesNotMatch, and this used to send Content-Type and
          // nothing else — so `x-amz-server-side-encryption`, which the route
          // has always signed, was never sent and every clinical upload was
          // refused. No test had ever put an object through this route, so the
          // note simply saved without its audio and said nothing.
          // A PUT with no deadline can stall forever on a dropped connection,
          // and Finish waits on the last segment's upload — so the clinician
          // sits behind a spinner with the consultation's audio in memory.
          // Bounded by size (a slow clinic uplink still gets to finish), then
          // reported like any other failed upload so the retry path takes it.
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), uploadTimeoutMs(file.size));
          try {
            const put = await fetch(signed.data.url, {
              method: 'PUT',
              body: file,
              headers: signed.data.headers ?? { 'Content-Type': contentType },
              signal: controller.signal,
            });
            if (!put.ok) {
              return { data: null, error: { message: 'Upload failed', status: put.status } };
            }
          } catch {
            return {
              data: null,
              error: {
                message: controller.signal.aborted
                  ? 'The upload timed out. Check the connection and try again.'
                  : 'The upload could not be completed. Check the connection and try again.',
                status: controller.signal.aborted ? 408 : undefined,
              },
            };
          } finally {
            clearTimeout(timer);
          }
          return { data: { path: signed.data.key }, error: null };
        },

        /**
         * The requested expiry is accepted for call-site compatibility and
         * ignored, because the lifetime is not the client's to choose:
         * server/src/storage/routes.ts signs every GET with a fixed
         * URL_TTL_SECONDS, currently 300. A caller asking for an hour gets five
         * minutes — long enough to open a document, start a download or begin
         * playback, and deliberately not long enough for the URL to be worth
         * storing. Anything persisted must be the key, signed again on demand.
         */
        async createSignedUrl(key: string, _expiresInSeconds?: number) {
          const result = await request<{ url: string }>('/storage/download-url', {
            method: 'POST',
            body: JSON.stringify({ key }),
          });
          return result.error
            ? { data: null, error: result.error }
            : { data: { signedUrl: result.data!.url }, error: null };
        },

        /*
         * There is deliberately no getPublicUrl().
         *
         * Supabase Storage had public buckets, where an object had a stable URL
         * that could be computed synchronously from its path and handed to an
         * <img src> forever. This server has no such bucket: it keeps one
         * private, encrypted, ca-central-1 bucket and hands out short-lived
         * presigned URLs, because the objects are patient documents and patient
         * photographs and an unauthenticated URL to one of those is exactly what
         * must not exist. A synchronous method here could only return a guessed
         * https://<bucket>.s3.../<key>, which the browser would load and get a
         * 403 from — a broken image that looks like a bug in the component
         * rather than what it is.
         *
         * So the method is absent rather than stubbed, and its absence is a
         * compile error at any call site that reaches for it. That error is the
         * intended message: reading an object is asynchronous now, so await
         * createSignedUrl() at render time and re-sign when it expires.
         * PatientPhotoUpload.tsx is the worked example.
         */

        /**
         * Reports failure instead of always claiming success.
         *
         * This used to discard each request's Result and return
         * `{ error: null }` unconditionally, which silently defeated every
         * caller that reasons about a failed delete — and all of them do,
         * because an undeleted object here is consultation audio left in
         * storage. closeRecording() leaves the encounter_recordings row open
         * so the abandoned-audio purge can collect the segments on a later
         * pass; swallowing the error let it mark the row claimed and clear
         * segment_keys, after which nothing knew the objects existed.
         * handleReleaseEncounter() refuses to point the session at another
         * chart while the previous patient's audio is still stored, and that
         * refusal could never fire.
         *
         * Every key is attempted even after one fails, so a single bad key
         * does not strand the rest: S3 deletes are idempotent, so the retry
         * path costs nothing, and deleting what can be deleted is the point.
         * The first error is what comes back.
         */
        async remove(keys: string[]) {
          let failure: ApiError | null = null;
          for (const key of keys) {
            const result = await request(`/storage/object?key=${encodeURIComponent(key)}`, {
              method: 'DELETE',
            });
            if (result.error && !failure) failure = result.error;
          }
          return { data: null, error: failure };
        },
      };
    },
  },

  auth: {
    async getSession(): Promise<{ data: { session: Session | null } }> {
      if (!session) await refreshSession();
      return { data: { session } };
    },

    async getUser(): Promise<{ data: { user: SessionUser | null }; error: ApiError | null }> {
      if (!session) await refreshSession();
      return { data: { user: session?.user ?? null }, error: null };
    },

    async signInWithPassword({ email, password }: { email: string; password: string }): Promise<{
      data: { session: Session | null; requiresTwoFactor?: boolean; pendingToken?: string };
      error: ApiError | null;
    }> {
      const result = await request<
        | { accessToken: string; user: SessionUser }
        | { requiresTwoFactor: true; pendingToken: string }
      >('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      if (result.error || !result.data) return { data: { session: null }, error: result.error };

      // The password was correct, but a second factor is still owed — no
      // session exists yet, so nothing is set here. verifyTwoFactor() below is
      // the only thing that can turn this into one. This is not an error: the
      // credentials were right, which is exactly what callers like
      // SecuritySettingsView's re-authentication check care about.
      if ('requiresTwoFactor' in result.data) {
        return {
          data: { session: null, requiresTwoFactor: true, pendingToken: result.data.pendingToken },
          error: null,
        };
      }

      setSessionState({ access_token: result.data.accessToken, user: toSessionUser(result.data.user) }, 'SIGNED_IN');
      return { data: { session }, error: null };
    },

    /**
     * The second half of a 2FA sign-in: exchanges the pending token
     * signInWithPassword() returned, plus a TOTP or backup code, for a real
     * session. Mirrors signInWithPassword()'s shape rather than supabase-js
     * (which had no equivalent) since it is only ever called from the same
     * sign-in flow.
     */
    async verifyTwoFactor({ pendingToken, code }: { pendingToken?: string | null; code: string }): Promise<{
      data: { session: Session | null };
      error: ApiError | null;
    }> {
      const result = await request<{ accessToken: string; user: SessionUser }>('/auth/login/verify-2fa', {
        method: 'POST',
        // Omitted entirely when absent: the OAuth callback cannot hand the
        // token to the browser, so it leaves it in an httpOnly cookie and the
        // server reads it from there. request() already sends credentials.
        body: JSON.stringify(pendingToken ? { pendingToken, code } : { code }),
      });
      if (result.error || !result.data) return { data: { session: null }, error: result.error };

      setSessionState({ access_token: result.data.accessToken, user: toSessionUser(result.data.user) }, 'SIGNED_IN');
      return { data: { session }, error: null };
    },

    async signUp({
      email,
      password,
      options,
    }: {
      email: string;
      password: string;
      options?: {
        /** Becomes the server's `userMetadata`, which POST /auth/register stores. */
        data?: Record<string, unknown>;
        /**
         * Accepted and then dropped, deliberately. GoTrue put this URL in the
         * verification mail so the link returned to whichever origin started
         * the sign-up; this server builds that link itself from its own APP_URL
         * (server/src/email/mailer.ts) and /auth/register has no field to
         * override it. Taking the option keeps useAuth's call compiling — it
         * does not make the redirect follow the caller, and the only way to
         * change where the mail points is the server's APP_URL.
         */
        emailRedirectTo?: string;
      };
    }) {
      const result = await request<{ user: SessionUser }>('/auth/register', {
        method: 'POST',
        body: JSON.stringify({ email, password, userMetadata: options?.data ?? {} }),
      });
      return { data: { user: result.data?.user ?? null }, error: result.error };
    },

    /**
     * `scope` mirrors supabase-js, and the two scopes that differ take
     * different routes because the server distinguishes them.
     *
     * 'local' posts /auth/logout, which revokes the whole token family of the
     * refresh cookie it is handed (logout() in server/src/auth/service.ts). A
     * family is one device's session lineage rather than the account: login()
     * and createSessionFor() mint a fresh family_id per sign-in and refresh()
     * rotates within one. So this ends the current device and leaves the others
     * alone, which is what 'local' means.
     *
     * 'global' posts /auth/logout-all, which calls revokeAllSessions() for the
     * authenticated user — every refresh token on every device, this one
     * included. Reaching for /auth/logout here instead would end only the
     * current device while SecuritySettingsView told the user that the laptop
     * they just lost had been signed out.
     *
     * 'others' has no equivalent: revokeAllSessions() takes the whole account
     * and there is no way to exempt the calling session, and re-minting one
     * afterwards would need credentials this layer does not hold. It gets an
     * explicit error rather than the nearest-looking behaviour, since both
     * neighbours ('global' signs this device out too, 'local' leaves the other
     * devices alone) are wrong in the direction that matters. Nothing calls it
     * today.
     */
    async signOut(options?: { scope?: 'global' | 'local' | 'others' }): Promise<{
      error: ApiError | null;
    }> {
      const scope = options?.scope ?? 'local';

      if (scope === 'others') {
        return {
          error: {
            message:
              'Signing out other devices while staying signed in here is not supported. Sign out everywhere instead — it ends this session too.',
            code: 'scope_not_supported',
          },
        };
      }

      const result = await request(scope === 'global' ? '/auth/logout-all' : '/auth/logout', {
        method: 'POST',
      });

      // The local session is dropped even when the request failed, because the
      // user asked to be signed out: keeping a live access token in memory
      // after that would be the more dangerous of the two mistakes. The error
      // is still returned so a caller that promised "all devices" can say the
      // revoke did not go through.
      setSessionState(null, 'SIGNED_OUT');
      // Other tabs hold their own copy of the access token in memory and
      // would keep using it until it expired. The refresh cookie they share
      // is gone, so they are signed out here too, now.
      authBus()?.postMessage({ type: 'signed_out' });
      return { error: result.error };
    },

    async updateUser(attributes: {
      password?: string;
      email?: string;
      data?: Record<string, unknown>;
    }): Promise<{ data: { user: SessionUser | null }; error: ApiError | null }> {
      // A password sent from here has no current password with it, and the
      // server refuses it (current_password_required); changePassword() below
      // is the call that can change one.
      //
      // PATCH /auth/user reads `password` and `data` and nothing else (see
      // server/src/auth/routes.ts). There is no email-change path on the server
      // at all: no re-verification mail, no write to public.users.email. Sending
      // the field anyway would get a 200 back with the address unchanged, and
      // ProfileSettingsView would tell the physician a verification mail was on
      // its way to an address the server never recorded — the same silent no-op
      // this cutover exists to remove. Refuse instead, and refuse before doing
      // anything else, so a caller that mixed email with a password change is
      // not left guessing which half took effect.
      if (attributes.email !== undefined) {
        return {
          data: { user: null },
          error: {
            message:
              'Changing your account email address is not supported yet. Ask an administrator to change the address on file.',
            code: 'email_change_unsupported',
          },
        };
      }

      const result = await request<{ user: SessionUser }>('/auth/user', {
        method: 'PATCH',
        body: JSON.stringify(attributes),
      });
      return { data: { user: result.data?.user ?? null }, error: result.error };
    },

    async resetPasswordForEmail(email: string, options?: { redirectTo?: string }) {
      const result = await request('/auth/password-reset', {
        method: 'POST',
        body: JSON.stringify({ email, redirectTo: options?.redirectTo }),
      });
      return { data: {}, error: result.error };
    },

    async signInWithOtp({
      email,
      options,
    }: {
      email: string;
      options?: {
        /**
         * Accepted and dropped, for the same reason as signUp's: the magic-link
         * mail is composed by server/src/email/mailer.ts and always points at
         * the server's own APP_URL + /auth?mode=magic, and POST /auth/magic-link
         * takes an email and nothing else. MagicLinkButton passes
         * `${origin}/app`; the link in the mail will land on /auth instead,
         * which then consumes the token and routes onward. Naming the option
         * here documents that it has no effect rather than implying the caller
         * chose the destination.
         */
        emailRedirectTo?: string;
      };
    }) {
      const result = await request('/auth/magic-link', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      return { data: {}, error: result.error };
    },

    async resend({ email }: { type?: string; email: string }) {
      const result = await request('/auth/resend-verification', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      return { data: {}, error: result.error };
    },

    async setSession({ access_token }: { access_token: string; refresh_token?: string }) {
      // Used by the email-link flows, which land with a token in the URL.
      const result = await request<{ user: SessionUser }>('/auth/me', {
        headers: { Authorization: `Bearer ${access_token}` },
      });
      if (result.error || !result.data) return { data: { session: null }, error: result.error };

      setSessionState({ access_token, user: toSessionUser(result.data.user) }, 'SIGNED_IN');
      return { data: { session }, error: null };
    },

    onAuthStateChange(callback: AuthListener) {
      listeners.add(callback);
      // supabase-js fires the current state asynchronously on subscribe; several
      // components rely on that to initialise.
      queueMicrotask(() => callback(session ? 'SIGNED_IN' : 'SIGNED_OUT', session));

      return {
        data: {
          subscription: {
            unsubscribe: () => listeners.delete(callback),
          },
        },
      };
    },
  },
};

export type ApiClient = typeof api;

// --- account -----------------------------------------------------------------
//
// Account calls with no supabase-js equivalent. Standalone exports rather than
// methods on `api.auth`, because every call site reaches `api` through the
// SupabaseClient-typed `supabase` export and could not see a method it lacks.

/** The authenticated transport, for modules with a route of their own to call. */
export function authenticatedRequest<T>(path: string, init: RequestInit = {}): Promise<Result<T>> {
  return request<T>(path, init);
}

/**
 * Changes the signed-in clinician's password. The server checks
 * `currentPassword`, and `code` when two-factor is on, and answers a wrong one
 * with a 403 (`invalid_current_password` / `invalid_code`), so it is never
 * replayed after a token refresh.
 *
 * Success revokes every session on every device and returns a new one for
 * this device, which is adopted here and handed to this browser's other tabs.
 */
export async function changePassword(change: {
  currentPassword: string;
  newPassword: string;
  code?: string;
}): Promise<{ error: ApiError | null }> {
  const result = await request<{ accessToken: string; user: SessionUser }>('/auth/user', {
    method: 'PATCH',
    body: JSON.stringify({
      password: change.newPassword,
      currentPassword: change.currentPassword,
      ...(change.code ? { code: change.code } : {}),
    }),
  });
  if (result.error || !result.data?.accessToken) {
    return { error: result.error ?? { message: 'Could not update password' } };
  }
  const next = { access_token: result.data.accessToken, user: toSessionUser(result.data.user) };
  setSessionState(next, 'TOKEN_REFRESHED');
  authBus()?.postMessage({ type: 'session', accessToken: next.access_token, user: next.user });
  return { error: null };
}

export interface SignInAttempt {
  id: string;
  createdAt: string;
  succeeded: boolean;
  /** login_attempts.failure_reason; null on a completed sign-in. */
  reason: string | null;
  ipAddress: string | null;
  userAgent: string | null;
}

export interface SignInHistory {
  attempts: SignInAttempt[];
  /** Completed sign-ins in the last `windowDays` days. */
  successfulSignIns: number;
  windowDays: number;
}

/** The caller's own recent sign-in attempts, as the server recorded them. */
export function fetchSignInHistory(): Promise<Result<SignInHistory>> {
  return request<SignInHistory>('/auth/sign-in-history');
}

/** Which sign-in methods this deployment can complete. Public. */
export function fetchAuthProviders(): Promise<Result<{ google: boolean; signInCountry?: string }>> {
  return request<{ google: boolean; signInCountry?: string }>('/auth/providers');
}

/** The account as the server holds it, including when it was created. */
export async function fetchAccount(): Promise<Result<SessionUser>> {
  const result = await request<{ user: SessionUser }>('/auth/me');
  if (result.error || !result.data) return { data: null, error: result.error };
  return { data: toSessionUser(result.data.user), error: null };
}
