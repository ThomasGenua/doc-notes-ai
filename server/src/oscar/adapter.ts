import { OscarProtocolError, createOAuthAuthorization, parseOAuthForm } from './oauth1.js';
import { oscarOAuthUrl, oscarServiceUrl } from './url.js';

export interface OscarCredentialSet {
  baseUrl: string;
  consumerKey: string;
  consumerSecret: string;
  accessToken: string;
  accessTokenSecret: string;
}

export interface OscarProviderIdentity {
  reference: string;
  displayName: string;
}

export interface OscarAppointment {
  reference: string;
  demographicReference: string | null;
  patientLabel: string;
  startsAt: string;
  status: string | null;
  reason: string | null;
  /** Clinic-configured IANA zone. Unzoned OSCAR timestamps are interpreted here. */
  timeZone: string;
  source: 'OSCAR Pro' | 'Mock/Test OSCAR';
}

export interface OscarPatientSummary {
  demographicReference: string;
  displayName: string;
  birthDate: string | null;
  source: 'OSCAR Pro' | 'Mock/Test OSCAR';
}

const REQUEST_TIMEOUT_MS = 10_000;

export async function initiateLiveOAuth(input: {
  baseUrl: string;
  consumerKey: string;
  consumerSecret: string;
  callbackUrl: string;
}): Promise<{ token: string; tokenSecret: string }> {
  const url = oscarOAuthUrl(input.baseUrl, 'initiate');
  const authorization = createOAuthAuthorization({
    method: 'POST', url, consumerKey: input.consumerKey,
    consumerSecret: input.consumerSecret, callback: input.callbackUrl,
  });
  const response = await safeFetch(url, { method: 'POST', headers: { Authorization: authorization } });
  const body = await response.text();
  if (!response.ok) throw responseError(response.status);
  const form = parseOAuthForm(body);
  if (form.get('oauth_callback_confirmed') === 'false') {
    throw new OscarProtocolError('OSCAR did not confirm the OAuth callback', 'callback_rejected');
  }
  return { token: form.get('oauth_token')!, tokenSecret: form.get('oauth_token_secret')! };
}

export async function exchangeLiveOAuth(input: {
  baseUrl: string; consumerKey: string; consumerSecret: string;
  requestToken: string; requestTokenSecret: string; verifier: string;
}): Promise<{ token: string; tokenSecret: string }> {
  const url = oscarOAuthUrl(input.baseUrl, 'token');
  const authorization = createOAuthAuthorization({
    method: 'POST', url, consumerKey: input.consumerKey,
    consumerSecret: input.consumerSecret, token: input.requestToken,
    tokenSecret: input.requestTokenSecret, verifier: input.verifier,
  });
  const response = await safeFetch(url, { method: 'POST', headers: { Authorization: authorization } });
  const body = await response.text();
  if (!response.ok) throw responseError(response.status);
  const form = parseOAuthForm(body);
  return { token: form.get('oauth_token')!, tokenSecret: form.get('oauth_token_secret')! };
}

export async function getLiveProvider(credentials: OscarCredentialSet): Promise<OscarProviderIdentity> {
  const body = await signedJson(credentials, oscarServiceUrl(credentials.baseUrl, 'providerService', 'provider', 'me'));
  const record = unwrapRecord(body, ['provider', 'data']);
  const reference = stringField(record, ['providerNo', 'provider_no', 'providerId', 'id']);
  const displayName = stringField(record, ['displayName', 'display_name', 'fullName', 'name'])
    ?? [stringField(record, ['firstName', 'first_name']), stringField(record, ['lastName', 'last_name'])]
      .filter(Boolean).join(' ');
  if (!reference || !displayName) {
    throw new OscarProtocolError('OSCAR did not return a verifiable provider identity', 'provider_unverified');
  }
  return { reference, displayName };
}

export async function getLiveSchedule(
  credentials: OscarCredentialSet,
  date: string,
  timeZone: string,
): Promise<OscarAppointment[]> {
  const body = await signedJson(credentials, oscarServiceUrl(credentials.baseUrl, 'schedule', 'day', date));
  return unwrapArray(body, ['patients', 'appointments', 'schedule', 'content']).map((value, index) => {
    const row = objectOf(value);
    return {
      reference: stringField(row, ['appointmentNo', 'appointment_no', 'appointment_id', 'id']) ?? `row-${index + 1}`,
      demographicReference: stringField(row, ['demographicNo', 'demographic_no', 'demographicId', 'demographic_id', 'patientId', 'patient_id']),
      patientLabel: stringField(row, ['patientName', 'patient_name', 'demographicName', 'demographic_name', 'name']) ?? 'OSCAR patient',
      startsAt: appointmentStart(row, date),
      status: stringField(row, ['status', 'appointmentStatus', 'appointment_status']),
      reason: stringField(row, ['reason', 'notes', 'type']),
      timeZone,
      source: 'OSCAR Pro' as const,
    };
  });
}

export async function getLivePatient(credentials: OscarCredentialSet, demographicReference: string): Promise<OscarPatientSummary> {
  const body = await signedJson(credentials, oscarServiceUrl(credentials.baseUrl, 'demographics', demographicReference));
  const row = unwrapRecord(body, ['demographic', 'data']);
  const reference = stringField(row, ['demographicNo', 'demographic_no', 'id']) ?? demographicReference;
  const displayName = stringField(row, ['displayName', 'patientName', 'name'])
    ?? [stringField(row, ['firstName', 'first_name']), stringField(row, ['lastName', 'last_name'])]
      .filter(Boolean).join(' ');
  if (!displayName) throw new OscarProtocolError('OSCAR returned an unrecognized demographic response', 'malformed_response');
  return {
    demographicReference: reference,
    displayName,
    birthDate: dateField(row, ['dateOfBirth', 'date_of_birth', 'birthDate', 'birth_date', 'dob']),
    source: 'OSCAR Pro',
  };
}

/** OSCAR REST v1: GET /ws/services/demographics/quickSearch?query=... */
export async function searchLivePatients(
  credentials: OscarCredentialSet,
  query: string,
): Promise<OscarPatientSummary[]> {
  const url = oscarServiceUrl(credentials.baseUrl, 'demographics', 'quickSearch');
  url.searchParams.set('query', query);
  const body = await signedJson(credentials, url);
  return unwrapArray(body, ['content', 'patients', 'results'])
    .map((value) => patientFromSearchResult(value))
    .filter((value): value is OscarPatientSummary => value !== null)
    .slice(0, 10);
}

export function getTestProvider(): OscarProviderIdentity {
  return { reference: 'test-provider-001', displayName: 'Dr. Test Provider' };
}

export function getTestSchedule(date: string, timeZone = 'UTC'): OscarAppointment[] {
  return [{ reference: `test-appointment-${date}-1`, demographicReference: 'test-demographic-001', patientLabel: 'Designated Test Patient', startsAt: `${date}T09:00:00`, status: 'booked', reason: 'Integration test consultation', timeZone, source: 'Mock/Test OSCAR' }];
}

export function getTestPatient(reference: string): OscarPatientSummary {
  if (reference !== 'test-demographic-001') {
    throw new OscarProtocolError('No matching OSCAR test patient was found', 'not_found', 404);
  }
  return { demographicReference: reference, displayName: 'Designated Test Patient', birthDate: '1980-01-01', source: 'Mock/Test OSCAR' };
}

export function searchTestPatients(query: string): OscarPatientSummary[] {
  const normalized = query.trim().toLocaleLowerCase();
  if (!normalized) return [];
  const patient = getTestPatient('test-demographic-001');
  return patient.displayName.toLocaleLowerCase().includes(normalized) ? [patient] : [];
}

export function requiresOscarReauthorization(error: unknown): boolean {
  return error instanceof OscarProtocolError
    && (
      error.category === 'authentication_failure'
      || error.category === 'authorization_failure'
      || error.category === 'provider_mismatch'
    );
}

async function signedJson(credentials: OscarCredentialSet, url: URL): Promise<unknown> {
  const authorization = createOAuthAuthorization({ method: 'GET', url, consumerKey: credentials.consumerKey, consumerSecret: credentials.consumerSecret, token: credentials.accessToken, tokenSecret: credentials.accessTokenSecret });
  const response = await safeFetch(url, { headers: { Authorization: authorization, Accept: 'application/json' } });
  if (!response.ok) throw responseError(response.status);
  try { return await response.json(); } catch { throw new OscarProtocolError('OSCAR returned a response GPTDoc could not read', 'malformed_response'); }
}

async function safeFetch(url: URL, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), redirect: 'error' });
  } catch (error) {
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new OscarProtocolError('OSCAR did not respond in time', 'timeout', 504);
    }
    throw new OscarProtocolError('GPTDoc could not reach OSCAR Pro', 'network_failure', 502);
  }
}

function responseError(status: number): OscarProtocolError {
  // Never forward OSCAR's 401 as GPTDoc's HTTP 401: the browser would treat
  // that as an expired GPTDoc session and sign the doctor out of the app.
  if (status === 401) return new OscarProtocolError('Your OSCAR connection needs attention. Reconnect OSCAR Pro to continue.', 'authentication_failure', 409);
  if (status === 403) return new OscarProtocolError('OSCAR refused this provider operation', 'authorization_failure', 409);
  if (status === 404) return new OscarProtocolError('The requested OSCAR resource was not found', 'not_found', 404);
  if (status === 400 || status === 422) return new OscarProtocolError('OSCAR rejected the request as invalid', 'validation_error', 400);
  if (status === 429) return new OscarProtocolError('OSCAR is temporarily limiting requests', 'rate_limited', 503);
  if (status >= 500) return new OscarProtocolError('OSCAR Pro is temporarily unavailable', 'oscar_unavailable', 503);
  return new OscarProtocolError('OSCAR rejected the request', 'request_rejected', 502);
}

function objectOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function unwrapRecord(value: unknown, wrappers: string[]): Record<string, unknown> {
  const root = objectOf(value);
  for (const wrapper of wrappers) {
    const nested = objectOf(root[wrapper]);
    if (Object.keys(nested).length) return nested;
  }
  return root;
}

function unwrapArray(value: unknown, wrappers: string[]): unknown[] {
  if (Array.isArray(value)) return value;
  const root = objectOf(value);
  for (const wrapper of wrappers) if (Array.isArray(root[wrapper])) return root[wrapper] as unknown[];
  throw new OscarProtocolError('OSCAR returned an unrecognized list response', 'malformed_response');
}

function stringField(record: Record<string, unknown>, names: string[]): string | null {
  for (const name of names) {
    const value = record[name];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return null;
}

function dateField(record: Record<string, unknown>, names: string[]): string | null {
  for (const name of names) {
    const value = record[name];
    if (typeof value === 'number' && Number.isFinite(value)) {
      const parsed = new Date(value);
      if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
    }
    if (typeof value === 'string' && value.trim()) {
      const parsed = new Date(value);
      if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
      return value.trim();
    }
  }
  return null;
}

function appointmentStart(record: Record<string, unknown>, scheduleDate: string): string {
  const fullDate = record.date
    ?? record.appointmentDateTime
    ?? record.appointment_date_time
    ?? record.dateTime
    ?? record.date_time
    ?? record.start;
  if (typeof fullDate === 'number' && Number.isFinite(fullDate)) {
    const parsed = new Date(fullDate);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  if (typeof fullDate === 'string' && fullDate.trim()) return fullDate.trim();

  const wallClock = stringField(record, ['startTime', 'start_time']);
  const match = wallClock && /^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/i.exec(wallClock);
  if (match) {
    let hour = Number(match[1]);
    const minute = match[2];
    const period = match[3]?.toUpperCase();
    if (period === 'AM' && hour === 12) hour = 0;
    if (period === 'PM' && hour !== 12) hour += 12;
    if (hour >= 0 && hour <= 23) return `${scheduleDate}T${String(hour).padStart(2, '0')}:${minute}:00`;
  }
  return `${scheduleDate}T00:00:00`;
}

function patientFromSearchResult(value: unknown): OscarPatientSummary | null {
  const row = objectOf(value);
  const demographicReference = stringField(row, ['demographicNo', 'demographic_no', 'id']);
  const displayName = stringField(row, ['displayName', 'patientName', 'name'])
    ?? [stringField(row, ['firstName', 'first_name']), stringField(row, ['lastName', 'last_name'])]
      .filter(Boolean).join(' ');
  if (!demographicReference || !displayName) return null;
  return {
    demographicReference,
    displayName,
    birthDate: dateField(row, ['dob', 'formattedDOB', 'dateOfBirth', 'birthDate']),
    source: 'OSCAR Pro',
  };
}
