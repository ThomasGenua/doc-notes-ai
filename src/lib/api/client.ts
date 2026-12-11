import type { AccountType, PlatformRole } from '@/lib/accountCapabilities';
import type { ConsentPurpose } from '@/lib/aiConsent';
/**
 * Compatibility layer replacing api-js.
 *
 * It reproduces the slice of the api-js surface this app actually uses —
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

import type { Database } from '@/lib/api/database.types';

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8080';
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
  'triage-message': '/clinical/triage-messages',
  'verify-citations': '/clinical/verify-citations',
  'send-referral-letter': '/clinical/referral-letter/email',
  'health-canada-drug-search': '/clinical/health-canada-drugs/search',
};

export interface ApiError {
  message: string;
  code?: string;
  status?: number;
}

export interface Result<T> {
  data: T | null;
  error: ApiError | null;
  /**
   * Total matching rows, present only when the caller asked for it with
   * `.select(cols, { count: 'exact' })`. Null otherwise, matching api-js.
   */
  count?: number | null;
}

export interface AccessContext {
  roles: string[];
  permissions: string[];
  practiceId: string | null;
  practiceCountry: string | null;
  platformRole: PlatformRole;
  verificationStatus: 'pending' | 'verified' | 'rejected' | 'needs_more_information' | 'suspended' | 'not_required';
  verificationDeadline: string | null;
  hasActiveSubscription: boolean;
  subscriptionStatus: string;
  subscriptionPlanKey: BillingPlan['key'] | null;
}

export interface BillingPlan {
  key: 'pro_monthly' | 'pro_yearly' | 'admin_monthly' | 'admin_yearly';
  name: string;
  amount: number;
  currency: string;
  interval: 'month' | 'year' | null;
  monthlyNoteLimit: number | null;
  monthlyAudioMinutes: number | null;
  features: string[];
}

export interface BillingStatus {
  plans: BillingPlan[];
  subscription: {
    plan_key: BillingPlan['key'] | null;
    status: string;
    current_period_start: string | null;
    current_period_end: string | null;
    trial_end: string | null;
    cancel_at_period_end: boolean;
    stripe_customer_id: string | null;
  };
  usage: { notesUsed: number; audioSecondsUsed: number };
  checkoutAvailable: boolean;
  trialDays: number;
  portalAvailable: boolean;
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
    trialing_subscriptions: number;
    free_users?: number;
    pro_users?: number;
    admin_staff_subscriptions?: number;
    unsubscribed_users?: number;
    monthly_subscriptions?: number;
    annual_subscriptions?: number;
    pending_verifications?: number;
    verified_doctors?: number;
    rejected_doctors?: number;
    suspended_doctors?: number;
    connected_oscar_installations: number;
    successful_oscar_connections: number;
    failed_oscar_connections: number;
  };
  recentIntegrationActivity: Array<{
    event_type: string;
    outcome: string;
    error_category: string | null;
    created_at: string;
    integration_name: string;
    organization_name: string;
  }>;
  recentSystemIssues: Array<{ source: string; category: string; occurred_at: string }>;
}

export interface AdminUserDetailResponse {
  user: AdminUserSummary & {
    professional_verification_notes?: string | null;
    email_confirmed_at?: string | null;
    user_metadata?: Record<string, unknown>;
    current_period_end?: string | null;
    stripe_customer_id?: string | null;
    stripe_subscription_id?: string | null;
  };
  recentSignIns: Array<{
    created_at: string;
    succeeded: boolean;
    failure_reason: string | null;
    ip_address: string | null;
  }>;
  uploads: Array<{
    id: string;
    file_name?: string | null;
    content_type?: string | null;
    created_at: string;
    storage_path?: string | null;
  }>;
}

export interface AdminUserSummary {
  id: string;
  email: string;
  name: string | null;
  is_active: boolean;
  platform_role: PlatformRole;
  professional_verification_status: string;
  professional_verification_deadline: string;
  professional_verified_at: string | null;
  specialty: string | null;
  country: string | null;
  province: string | null;
  licensing_college: string | null;
  license_number: string | null;
  created_at: string;
  last_sign_in_at: string | null;
  plan_key: string;
  subscription_status: string;
  organizations: string[];
  connected_integrations: number;
}

export interface AdminOrganizationSummary {
  id: string;
  name: string;
  country: string | null;
  subdivision: string | null;
  created_at: string;
  member_count: number;
  integration_count: number;
  connected_integrations: number;
}

export interface AdminIntegrationSummary {
  id: string;
  practice_id: string;
  organization_name: string;
  display_name: string;
  base_url: string;
  time_zone: string;
  mode: 'live' | 'test';
  adapter_profile: 'unverified' | 'oscar_rest_v1' | 'mock_test';
  status: string;
  api_version: string | null;
  created_at: string;
  last_success_at: string | null;
  last_failure_at: string | null;
  last_failure_category: string | null;
  capabilities: OscarIntegrationSummary['capabilities'];
  last_connection_test_at: string | null;
  last_connection_test_status: 'passed' | 'failed' | null;
  last_connection_test_error_category: string | null;
  provider_count: number;
  connected_provider_count: number;
  requires_reauth: boolean;
  successful_note_writes: number;
  failed_note_writes: number;
}

export interface AdminSubscriptionSummary {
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
}

export interface AdminSystemData {
  database: 'reachable';
  jobs: Array<{ job: string; started_at: string; finished_at: string | null; outcome: string; has_error: boolean }>;
  stripeWebhooks: Array<{ event_id: string; event_type: string; status: string; received_at: string; processed_at: string | null; has_error: boolean }>;
  oscarFailures: Array<{ id: string; display_name: string; organization_name: string; mode: 'live' | 'test'; status: string; last_failure_at: string | null; last_failure_category: string | null }>;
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
  organization_name: string | null;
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
    status: 'NOT_SENT' | 'SENDING' | 'SENT' | 'FAILED' | 'UNKNOWN';
    attempt_count: number;
    last_attempt_at?: string | null;
    sent_at?: string | null;
    error_category?: string | null;
    error_detail?: string | null;
  };
}

// --- session -----------------------------------------------------------------

export interface SessionUser {
  id: string;
  email: string;
  /** Present after login/refresh when the account is a platform Superadmin. */
  platformRole?: PlatformRole;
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
   * Both timestamps are optional because nothing populates them today:
   * /auth/login, /auth/refresh and /auth/me all return id, email and
   * userMetadata and nothing else. ProfileSettingsView reads them and renders
   * an em dash when they are missing, which is what it will do. They are
   * declared here so that call site keeps compiling against a type that admits
   * they may be absent, instead of against api-js's User, which promised
   * both were always there.
   */
  created_at?: string;
  last_sign_in_at?: string;
}

export interface Session {
  access_token: string;
  user: SessionUser;
}

type AuthEvent = 'SIGNED_IN' | 'SIGNED_OUT' | 'TOKEN_REFRESHED' | 'PASSWORD_RECOVERY';
type AuthListener = (event: AuthEvent, session: Session | null) => void;

/**
 * The access token is held in memory only. api-js persisted the whole
 * session to localStorage; the refresh token now lives in an httpOnly cookie
 * instead, so script cannot read the long-lived credential. Losing the access
 * token on reload is fine — `restore()` exchanges the cookie for a new one.
 */
let session: Session | null = null;
const listeners = new Set<AuthListener>();

function emit(event: AuthEvent): void {
  for (const listener of listeners) listener(event, session);
}

/**
 * Normalises the user object the server returns into the shape the app reads.
 *
 * The server sends `userMetadata`; every call site here reads `user_metadata`,
 * which is both the column's real name and what api-js exposed. Without
 * this the field was simply `undefined` after sign-in, so the physician's own
 * name — written at registration and read straight into JSX in the profile and
 * the sidebar — rendered as nothing. It type-checked perfectly, because the
 * declared type said the key was there.
 */
function toSessionUser(raw: any): SessionUser {
  const platformRole = raw?.platformRole ?? raw?.platform_role;
  return {
    ...raw,
    user_metadata: raw?.user_metadata ?? raw?.userMetadata ?? {},
    platformRole: platformRole === 'superadmin' || platformRole === 'doctor' || platformRole === 'admin_staff' ? platformRole : undefined,
  };
}

function setSessionState(next: Session | null, event: AuthEvent): void {
  session = next;
  emit(event);
}

const TERMINAL_ACCOUNT_CODES = new Set([
  'account_inactive',
  'professional_verification_rejected',
  'professional_verification_required',
]);

/** Ends the browser session when the server says this account may no longer act. */
function handleTerminalAccountRefusal(body: unknown): void {
  const refusal = body as { code?: unknown; error?: unknown } | null;
  if (typeof refusal?.code !== 'string' || !TERMINAL_ACCOUNT_CODES.has(refusal.code)) return;
  try {
    if (typeof refusal.error === 'string') sessionStorage.setItem('gptdoc_auth_notice', refusal.error);
  } catch {
    // Storage can be blocked; ending the session is still mandatory.
  }
  setSessionState(null, 'SIGNED_OUT');
  authBus()?.postMessage({ type: 'signed_out' });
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

function accessTokenExpiring(token: string): boolean {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now() + 30_000;
  } catch { return false; }
}

async function refreshSession(): Promise<boolean> {
  const startingSession = session;
  // In-tab single-flight plus a Web Lock so two tabs of the same profile
  // do not POST the same cookie at once. The server also has a short reuse
  // grace; this is the client half of that defect.
  refreshInFlight ??= withRefreshLock(async () => {
    // Another tab may have refreshed while this tab waited for the lock.
    const requestedSession = session;
    try {
      if (session !== startingSession && session && !accessTokenExpiring(session.access_token)) return true;
      const response = await fetch(`${API_URL}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
      });
      if (session !== requestedSession) return Boolean(session);
      if (!response.ok) {
        // Only a definitive refusal ends the session; a 429/5xx is transient.
        if (response.status !== 401 && response.status !== 403) return false;
        setSessionState(null, 'SIGNED_OUT');
        authBus()?.postMessage({ type: 'signed_out' });
        return false;
      }
      const body = await response.json();
      if (session !== requestedSession) return Boolean(session);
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
 * ignores `error` — `const { count } = await api.from('patients')...` —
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

function announceRateLimit(response: Response, body: unknown, path: string): void {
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
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  retryOn401 = true,
): Promise<Result<T>> {
  try {
    const headers = new Headers(init.headers);
    headers.set('Content-Type', 'application/json');
    if (session) headers.set('Authorization', `Bearer ${session.access_token}`);

    const response = await fetch(`${API_URL}${path}`, {
      ...init,
      headers,
      credentials: 'include',
    });

    // A 401 usually means the short-lived access token expired mid-session.
    // Refresh once and replay; if that fails the user is genuinely signed out.
    if (response.status === 401 && retryOn401) {
      if (await refreshSession()) return request<T>(path, init, false);
    }

    // PostgREST's Content-Range carries the total when a count was requested:
    // "0-24/1234". The server mirrors that format so there is one shape to
    // parse rather than a bespoke envelope, which would have meant changing
    // every response body to add a field one caller in twenty uses.
    const range = response.headers.get('Content-Range');
    const total = range?.includes('/') ? Number(range.split('/')[1]) : NaN;
    const count = Number.isFinite(total) ? total : null;

    if (response.status === 204) return { data: null, error: null, count };

    const body = await response.json().catch(() => null);

    if (!response.ok) {
      // Announced before returning, so the notice appears even though the
      // caller is about to discard this error — which almost all of them do.
      if (response.status === 429) announceRateLimit(response, body, path);
      if (response.status === 403) handleTerminalAccountRefusal(body);

      return {
        data: null,
        error: {
          message: body?.error ?? `Request failed (${response.status})`,
          code: body?.code,
          status: response.status,
        },
      };
    }

    return { data: body as T, error: null, count };
  } catch (err) {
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
 * and why it was still pointed at a platform-specific function endpoint,
 * authenticated with the anonymous publishable key rather than the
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
      if (response.status === 403) handleTerminalAccountRefusal(parsed);
      return {
        response: null,
        error: {
          message: parsed?.error ?? `Request failed (${response.status})`,
          status: response.status,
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
 * a platform-specific `/functions/v1/transcribe-audio` endpoint — and so were
 * the only calls in the app that the cutover's single switch did not move.
 * They kept pointing at the old backend after everything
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
  providers: { openai: boolean; anthropic: boolean };
  gatewayHost: string;
  residesInCanada: boolean;
  acknowledged: boolean;
  defaultGateway: boolean;
  consentKind: 'in-canada' | 'cross-border';
  consentNotice: string;
  consentNoticeVersion: string;
};

/** Where inference actually goes — the scribe uses this to name the transfer. */
export async function fetchAiBoundary(purpose: ConsentPurpose = 'recording'): Promise<Result<AiBoundary>> {
  const result = await request<AiBoundary>(purpose === 'written-note' ? '/ai/boundary?purpose=written-note' : '/ai/boundary');
  // An older API answers the query with the recording notice. Do not attest to it.
  if (purpose === 'written-note' && result.data && !result.data.consentNoticeVersion.startsWith('written-note-')) {
    return { data: null, error: { message: 'The written-note processing notice is unavailable.' } };
  }
  return result;
}

export type PatientAiConsentEvent = {
  id: string;
  patient_id: string;
  recorded_by: string | null;
  action: 'granted' | 'withdrawn';
  consent_kind: 'in-canada' | 'cross-border' | null;
  notice_version: string;
  notice_text: string;
  gateway_host: string | null;
  boundary_acknowledged: boolean;
  source: 'clinician-attestation' | 'legacy-patient-column';
  occurred_at: string;
};

export type PatientAiConsentStatus = {
  active: boolean;
  recordingActive: boolean;
  requiredKind: 'in-canada' | 'cross-border';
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
  purpose: ConsentPurpose = 'recording',
): Promise<Result<PatientAiConsentEvent>> {
  return request<PatientAiConsentEvent>(`/patients/${encodeURIComponent(patientId)}/ai-consent`, {
    method: 'POST',
    body: JSON.stringify({
      action,
      purpose,
      expectedKind: currentNotice?.consentKind,
      expectedNoticeVersion: currentNotice?.consentNoticeVersion,
    }),
  });
}

export async function transcribeAudio(
  file: Blob,
  filename: string,
  patientId?: string | null,
  language?: string | null,
  aiConsent = false,
  retryOn401 = true,
  purpose: ConsentPurpose = 'recording',
): Promise<Result<{ text: string }>> {
  try {
    const form = new FormData();
    form.append('file', file, filename);
    if (aiConsent) form.append('aiConsent', 'true');
    if (purpose === 'written-note') form.append('purpose', purpose);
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
      if (await refreshSession()) return transcribeAudio(file, filename, patientId, language, aiConsent, false, purpose);
    }

    const body = await response.json().catch(() => null);
    if (!response.ok) {
      if (response.status === 403) handleTerminalAccountRefusal(body);
      return {
        data: null,
        error: {
          message: body?.error ?? `Transcription failed (${response.status})`,
          status: response.status,
        },
      };
    }

    return { data: body as { text: string }, error: null };
  } catch (err) {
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
   * `options` mirrors api-js. `count` asks the server for the total number
   * of matching rows regardless of any limit, and `head` says the caller wants
   * only that total and no rows at all.
   *
   * These were previously accepted and dropped, because the exported client is
   * cast to api-js's type and the compiler checked call sites against that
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
const activeChannels = new Set<RealtimeChannel>();

async function getSocket(): Promise<WebSocket> {
  if (socket && socket.readyState === WebSocket.OPEN) return socket;

  socketReady ??= (async () => {
    if (!session || accessTokenExpiring(session.access_token)) await refreshSession();
    if (!session) throw new Error('Cannot open realtime connection: not signed in');

    const ws = new WebSocket(`${WS_URL}/realtime?token=${encodeURIComponent(session.access_token)}`);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { ws.close(); reject(new Error('Realtime connection timed out')); }, 10_000);
      const fail = () => { clearTimeout(timer); reject(new Error('Realtime connection failed')); };
      ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
      ws.addEventListener('error', fail, { once: true });
      ws.addEventListener('close', fail, { once: true });
    });

    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      for (const channel of activeChannels) channel.handleMessage(msg);
    });

    ws.addEventListener('close', () => {
      socket = null;
      socketReady = null;
    });

    socket = ws;
    return ws;
  })().catch(error => {
    // Do not cache a failed handshake until reload; the next caller retries.
    socketReady = null;
    throw error;
  });

  return socketReady;
}

class RealtimeChannel {
  readonly topic: string;
  private pgCallbacks: Array<{ table: string; event: string; cb: PostgresChangesCallback }> = [];
  private presenceCallbacks: PresenceCallback[] = [];
  private presenceStore: Record<string, unknown[]> = {};
  private subscribed = false;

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
    filter: { table?: string; event?: string },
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
        cb: callback as PostgresChangesCallback,
      });
    } else if (type === 'presence') {
      this.presenceCallbacks.push(callback as PresenceCallback);
    }
    return this;
  }

  /**
   * Synchronous, like the real subscribe(): callers assign its return value
   * directly (`const ch = api.channel(...).on(...).subscribe()`) and
   * pass that same reference to removeChannel() later. Returning a Promise
   * here instead would hand callers a Promise where they store — and later
   * try to unsubscribe — a channel, which is exactly the kind of change that
   * compiles today (this file's types would allow it) but breaks at runtime
   * three components over. The actual connection work happens in the
   * fire-and-forget async body below; `statusCallback` reports its outcome
   * whenever it resolves, same as upstream.
   */
  subscribe(statusCallback?: SubscribeStatusCallback): this {
    activeChannels.add(this);
    void (async () => {
      try {
        const ws = await getSocket();
        // Only the first registered postgres_changes table is sent — this
        // channel type supports one table per channel, matching every actual
        // call site today (NotificationCenter uses two separate channels for
        // its two tables rather than one channel for both).
        const first = this.pgCallbacks[0];
        const events = first && first.event !== '*' ? [first.event] : undefined;
        ws.send(
          JSON.stringify({ type: 'subscribe', topic: this.topic, table: first?.table, events }),
        );
        this.subscribed = true;
        statusCallback?.('SUBSCRIBED');
      } catch {
        statusCallback?.('CHANNEL_ERROR');
      }
    })();
    return this;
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

export const api = {
  /**
   * Typed against the generated Database types for tables the schema knows
   * about, so most call sites — which use the default `select('*')` shape —
   * get real row types instead of `any`. Precision is lost wherever a call
   * narrows columns (`.select('id,name')`) or embeds a resource
   * (`.select('*, patients(...)')`); api-js itself only recovers that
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
    offer(): Promise<Result<{ trialDays: number }>> {
      return request('/billing/offer', {}, false);
    },
    status(): Promise<Result<BillingStatus>> {
      return request<BillingStatus>('/billing/status');
    },
    checkout(plan?: BillingPlan['key']): Promise<Result<{ url: string }>> {
      return request<{ url: string }>('/billing/checkout', {
        method: 'POST',
        body: JSON.stringify({ plan }),
      });
    },
    portal(): Promise<Result<{ url: string }>> {
      return request<{ url: string }>('/billing/portal', { method: 'POST' });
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
    verifications(filters: { status?: string; page?: number; pageSize?: number; sortBy?: string; sortDir?: 'asc' | 'desc' } = {}): Promise<Result<{ verifications: Array<AdminUserSummary & { verification_status: string }>; total: number; page: number; pageSize: number }>> {
      const query = new URLSearchParams();
      if (filters.status) query.set('status', filters.status);
      if (filters.page) query.set('page', String(filters.page));
      if (filters.pageSize) query.set('pageSize', String(filters.pageSize));
      if (filters.sortBy) query.set('sortBy', filters.sortBy);
      if (filters.sortDir) query.set('sortDir', filters.sortDir);
      const suffix = query.toString() ? `?${query.toString()}` : '';
      return request(`/admin/verifications${suffix}`);
    },
    createOrganization(input: { name: string; country?: string; subdivision?: string }): Promise<Result<AdminOrganizationSummary>> {
      return request('/admin/organizations', { method: 'POST', body: JSON.stringify(input) });
    },
    clearOrganizations(): Promise<Result<{ cleared: boolean }>> {
      return request('/admin/organizations/clear', { method: 'POST', body: '{}' });
    },
    changePassword(currentPassword: string, newPassword: string): Promise<Result<{ changed: boolean }>> {
      return request('/admin/me/password', { method: 'POST', body: JSON.stringify({ currentPassword, newPassword }) });
    },
    createAdmin(input: { email: string; password: string; fullName: string }): Promise<Result<{ id: string; email: string; role: string }>> {
      return request('/admin/admins', { method: 'POST', body: JSON.stringify(input) });
    },
    setUserStatus(userId: string, active: boolean, reason: string): Promise<Result<{ id: string; active: boolean }>> {
      return request(`/admin/users/${encodeURIComponent(userId)}/status`, {
        method: 'PATCH', body: JSON.stringify({ active, reason }),
      });
    },
    setUserRole(userId: string, role: PlatformRole): Promise<Result<{ id: string; role: PlatformRole }>> {
      return request(`/admin/users/${encodeURIComponent(userId)}/role`, {
        method: 'PATCH', body: JSON.stringify({ role }),
      });
    },
    setProfessionalVerification(userId: string, status: 'verified' | 'rejected' | 'needs_more_information' | 'suspended' | 'pending', reason: string): Promise<Result<{ id: string; status: string }>> {
      return request(`/admin/users/${encodeURIComponent(userId)}/professional-verification`, {
        method: 'PATCH', body: JSON.stringify({ status, reason }),
      });
    },
    organizations(filters: { page?: number; pageSize?: number } = {}): Promise<Result<{ organizations: AdminOrganizationSummary[]; total: number; page: number; pageSize: number }>> {
      const query = new URLSearchParams();
      if (filters.page) query.set('page', String(filters.page));
      if (filters.pageSize) query.set('pageSize', String(filters.pageSize));
      const suffix = query.toString() ? `?${query.toString()}` : '';
      return request(`/admin/organizations${suffix}`);
    },
    integrations(): Promise<Result<{ integrations: AdminIntegrationSummary[] }>> { return request('/admin/integrations'); },
    createIntegration(input: {
      practiceId: string; displayName: string; baseUrl: string; mode: 'live' | 'test';
      timeZone: string; adapterProfile?: 'oscar_rest_v1'; clientKey?: string; clientSecret?: string; apiVersion?: string;
    }): Promise<Result<AdminIntegrationSummary>> {
      return request('/admin/integrations', { method: 'POST', body: JSON.stringify(input) });
    },
    setIntegrationStatus(id: string, status: 'ready' | 'disconnected'): Promise<Result<{ id: string; status: string }>> {
      return request(`/admin/integrations/${encodeURIComponent(id)}/status`, {
        method: 'PATCH', body: JSON.stringify({ status }),
      });
    },
    subscriptions(filters: { page?: number; pageSize?: number } = {}): Promise<Result<{ subscriptions: AdminSubscriptionSummary[]; total: number; page: number; pageSize: number }>> {
      const query = new URLSearchParams();
      if (filters.page) query.set('page', String(filters.page));
      if (filters.pageSize) query.set('pageSize', String(filters.pageSize));
      const suffix = query.toString() ? `?${query.toString()}` : '';
      return request(`/admin/subscriptions${suffix}`);
    },
    system(filters: { page?: number; pageSize?: number } = {}): Promise<Result<AdminSystemData & { jobsTotal?: number; stripeWebhooksTotal?: number; oscarFailuresTotal?: number; page?: number; pageSize?: number }>> {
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
    integrations(): Promise<Result<{ integrations: OscarIntegrationSummary[] }>> {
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
     * `headers` is part of api-js's invoke options and is forwarded to the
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
         * Of api-js's upload options only `contentType` is honoured: it is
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
            body: JSON.stringify({ fileName: path, contentType }),
          });
          if (signed.error || !signed.data) return { data: null, error: signed.error };

          // Whatever the signer says it signed, sent back verbatim. Every
          // signed header has to be present or the PUT is
          // SignatureDoesNotMatch, and this used to send Content-Type and
          // nothing else — so `x-amz-server-side-encryption`, which the route
          // has always signed, was never sent and every clinical upload was
          // refused. No test had ever put an object through this route, so the
          // note simply saved without its audio and said nothing.
          const put = await fetch(signed.data.url, {
            method: 'PUT',
            body: file,
            headers: signed.data.headers ?? { 'Content-Type': contentType },
          });
          if (!put.ok) {
            return { data: null, error: { message: 'Upload failed', status: put.status } };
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
         * api Storage had public buckets, where an object had a stable URL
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

        async remove(keys: string[]) {
          for (const key of keys) {
            await request(`/storage/object?key=${encodeURIComponent(key)}`, { method: 'DELETE' });
          }
          return { data: null, error: null };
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

    async accessContext(): Promise<Result<AccessContext>> {
      return request<AccessContext>('/auth/access-context');
    },

    async signInWithPassword({
      email,
      password,
      remember,
    }: {
      email: string;
      password: string;
      /** When true, the refresh cookie persists for 30 days; otherwise it is a browser-session cookie. */
      remember?: boolean;
    }): Promise<{
      data: { session: Session | null; requiresTwoFactor?: boolean; pendingToken?: string };
      error: ApiError | null;
    }> {
      const result = await request<
        | { accessToken: string; user: SessionUser }
        | { requiresTwoFactor: true; pendingToken: string }
      >('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password, remember: remember === true }),
      });
      if (result.error || !result.data) return { data: { session: null }, error: result.error };

      // The password was correct, but a second factor is still owed: no
      // session exists yet, so nothing is set here. verifyTwoFactor() is the
      // only thing that can turn this into one.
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
     * session. `remember` is the choice made on the sign-in form, carried
     * over so the refresh cookie persists exactly as it would have without
     * 2FA. A 401 here means a wrong code, not an expired access token, so it
     * is not retried.
     */
    async verifyTwoFactor({
      pendingToken,
      code,
      remember,
    }: {
      pendingToken: string;
      code: string;
      remember?: boolean;
    }): Promise<{ data: { session: Session | null }; error: ApiError | null }> {
      const result = await request<{ accessToken: string; user: SessionUser }>(
        '/auth/login/verify-2fa',
        {
          method: 'POST',
          body: JSON.stringify({ pendingToken, code, remember: remember === true }),
        },
        false,
      );
      if (result.error || !result.data) return { data: { session: null }, error: result.error };

      setSessionState({ access_token: result.data.accessToken, user: toSessionUser(result.data.user) }, 'SIGNED_IN');
      return { data: { session }, error: null };
    },

    async signUp({
      accountType = 'doctor',
      email,
      password,
      options,
    }: {
      email: string;
      password: string;
      accountType?: AccountType;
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
        body: JSON.stringify({ email, password, accountType, userMetadata: options?.data ?? {} }),
      });
      return { data: { user: result.data?.user ?? null }, error: result.error };
    },

    /**
     * `scope` mirrors api-js, and the two scopes that differ take
     * different routes because the server distinguishes them.
     *
     * 'local' posts /auth/logout, which revokes the whole token family of the
     * refresh cookie it is handed (logout() in server/src/auth/service.ts). A
     * family is one device's session lineage rather than the account: login()
     * mints a fresh family_id per sign-in and refresh()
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
      return { error: result.error };
    },

    async updateUser(attributes: {
      password?: string;
      /** Required with `password`: the server re-checks it before changing anything. */
      currentPassword?: string;
      /** A TOTP or backup code; required with `password` when two-factor is on. */
      code?: string;
      email?: string;
      data?: Record<string, unknown>;
    }): Promise<{ data: { user: SessionUser | null }; error: ApiError | null }> {
      // PATCH /auth/user reads `password` (with `currentPassword`/`code`) and `data`, nothing else (see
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
      // api-js fires the current state asynchronously on subscribe; several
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
