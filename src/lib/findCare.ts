import { API_URL, authenticatedRequest } from './api/client';

/**
 * Calls for the public, unauthenticated find-care tools: the symptom checker
 * and the doctor directory search. Kept separate from lib/api/client.ts's
 * ApiClient because these carry no session at all — no Authorization header,
 * no actor — and mixing them into the authenticated client would make it
 * easy to accidentally send a bearer token to a route that must work without
 * one, or forget that these two never do.
 *
 * The exception is a physician's own listing, at the bottom, which goes
 * through the authenticated client.
 */

export type Urgency = 'emergency' | 'urgent' | 'routine' | 'self_care';
export type Likelihood = 'high' | 'moderate' | 'low';
export type AgeRange = 'under_2' | '2_12' | '13_17' | '18_39' | '40_64' | '65_plus';
export type Sex = 'female' | 'male' | 'intersex' | 'prefer_not_to_say';

export interface PossibleCondition {
  name: string;
  likelihood: Likelihood;
  whyThisMightFit: string;
  whatToWatchFor: string;
}

export interface SymptomCheckResult {
  emergency: boolean;
  urgency: Urgency;
  possibleConditions: PossibleCondition[];
  recommendedSpecialty: string;
  adviceText: string;
  redFlags: string[];
  source: 'ai' | 'keyword_safety_check';
}

export interface SymptomCheckRequest {
  symptoms: string;
  ageRange?: AgeRange;
  sex?: Sex;
  durationDays?: number;
  language: 'en' | 'fr';
}

async function readError(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown };
    return typeof body.error === 'string' ? body.error : fallback;
  } catch {
    return fallback;
  }
}

export async function checkSymptoms(request: SymptomCheckRequest): Promise<SymptomCheckResult> {
  const response = await fetch(`${API_URL}/public/symptom-checker`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });

  if (!response.ok) {
    throw new Error(await readError(response, 'Something went wrong. Please try again.'));
  }
  return (await response.json()) as SymptomCheckResult;
}

export interface DoctorListing {
  display_name: string;
  specialty: string;
  city: string;
  region: string;
  accepting_new_patients: boolean;
  contact_url: string;
  bio: string;
}

export interface DoctorSearchParams {
  city?: string;
  region?: string;
  specialty?: string;
  acceptingOnly?: boolean;
}

/**
 * The shortest text the public directory accepts (server/src/public/
 * directorySearch.ts). A one-letter city matches most of the directory, so the
 * server refuses it; the screen holds Search back for the same reason rather
 * than sending a request it knows will be refused.
 */
export const MIN_DOCTOR_SEARCH_TEXT = 3;

export function canSearchDoctors(params: Pick<DoctorSearchParams, 'city' | 'region' | 'specialty'>): boolean {
  const city = params.city?.trim() ?? '';
  const specialty = params.specialty?.trim() ?? '';
  const region = params.region?.trim() ?? '';
  // Every filter that was filled in has to be long enough, not just one of them.
  if (city && city.length < MIN_DOCTOR_SEARCH_TEXT) return false;
  if (specialty && specialty.length < MIN_DOCTOR_SEARCH_TEXT) return false;
  return Boolean(city || region || specialty);
}

export async function searchDoctors(params: DoctorSearchParams, signal?: AbortSignal): Promise<DoctorListing[]> {
  const query = new URLSearchParams();
  if (params.city) query.set('city', params.city);
  if (params.region) query.set('region', params.region);
  if (params.specialty) query.set('specialty', params.specialty);
  if (params.acceptingOnly) query.set('acceptingOnly', 'true');

  const response = await fetch(`${API_URL}/public/doctors?${query.toString()}`, { credentials: 'omit', signal });

  if (!response.ok) {
    throw new Error(await readError(response, 'Something went wrong. Please try again.'));
  }
  const body = (await response.json()) as { doctors?: DoctorListing[] };
  return body.doctors ?? [];
}

/** A physician's own directory listing, managed from account settings. */
export interface DirectoryListing {
  listed_publicly: boolean;
  display_name: string;
  specialty: string;
  city: string;
  region: string;
  accepting_new_patients: boolean;
  contact_url: string;
  bio: string;
}

/**
 * The signed-in physician's own listing. Through the authenticated client, so
 * an expired access token is refreshed and the request replayed. These used to
 * be bare fetches with whatever token the caller had to hand, and a stale one
 * failed the read — which the settings screen then showed as "not listed".
 */
export async function fetchOwnListing(): Promise<DirectoryListing> {
  const { data, error } = await authenticatedRequest<DirectoryListing>('/account/directory-listing');
  if (error || !data) throw new Error(error?.message ?? 'Could not load your directory listing.');
  return data;
}

export async function saveOwnListing(listing: DirectoryListing): Promise<DirectoryListing> {
  const { data, error } = await authenticatedRequest<DirectoryListing>('/account/directory-listing', {
    method: 'PUT',
    body: JSON.stringify({
      listedPublicly: listing.listed_publicly,
      displayName: listing.display_name,
      specialty: listing.specialty,
      city: listing.city,
      region: listing.region,
      acceptingNewPatients: listing.accepting_new_patients,
      contactUrl: listing.contact_url,
      bio: listing.bio,
    }),
  });
  if (error || !data) throw new Error(error?.message ?? 'Could not save your directory listing.');
  return data;
}
