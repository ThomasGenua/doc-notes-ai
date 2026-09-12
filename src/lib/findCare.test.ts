import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  checkSymptoms,
  searchDoctors,
  fetchOwnListing,
  saveOwnListing,
  type SymptomCheckResult,
  type DirectoryListing,
} from './findCare';

/**
 * The calls behind the one public, unauthenticated page in the app.
 *
 * The claim worth pinning here is what does NOT go on the wire: no
 * Authorization header on the two public calls, ever — there is no session
 * to send one from, and accidentally reusing an authenticated helper here
 * would be the kind of mistake that only shows up when a signed-in
 * clinician happens to be the one testing the public page.
 */

const okJson = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const errJson = (status: number, error: string) =>
  new Response(JSON.stringify({ error }), { status, headers: { 'content-type': 'application/json' } });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('checkSymptoms', () => {
  it('posts with no Authorization header', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => okJson(sampleResult()));
    vi.stubGlobal('fetch', fetchMock);

    await checkSymptoms({ symptoms: 'sore throat', language: 'en' });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/public\/symptom-checker$/);
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
    expect(JSON.parse(init.body as string)).toEqual({ symptoms: 'sore throat', language: 'en' });
  });

  it('surfaces the server error message on failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => errJson(429, 'Too many requests.')));
    await expect(checkSymptoms({ symptoms: 'x', language: 'en' })).rejects.toThrow(/Too many requests/);
  });

  it('falls back to a generic message when the error body cannot be parsed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not json', { status: 500 })),
    );
    await expect(checkSymptoms({ symptoms: 'x', language: 'en' })).rejects.toThrow(/went wrong/i);
  });
});

describe('searchDoctors', () => {
  it('gets with no Authorization header and encodes filters as query params', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => okJson({ doctors: [] }));
    vi.stubGlobal('fetch', fetchMock);

    await searchDoctors({ city: 'Ottawa', specialty: 'Dermatology', acceptingOnly: true });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit | undefined];
    expect(init?.method ?? 'GET').toBe('GET');
    const headers = (init?.headers ?? {}) as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
    const parsed = new URL(url, 'http://x');
    expect(parsed.searchParams.get('city')).toBe('Ottawa');
    expect(parsed.searchParams.get('specialty')).toBe('Dermatology');
    expect(parsed.searchParams.get('acceptingOnly')).toBe('true');
    expect(parsed.searchParams.has('region')).toBe(false);
  });

  it('returns an empty list rather than throwing when the server sends none', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => okJson({})));
    await expect(searchDoctors({ city: 'Ottawa' })).resolves.toEqual([]);
  });
});

describe('directory listing management', () => {
  const sample: DirectoryListing = {
    listed_publicly: true,
    display_name: 'Dr. Jane Smith',
    specialty: 'Family Medicine',
    city: 'Ottawa',
    region: 'ON',
    accepting_new_patients: true,
    contact_url: 'https://example.ca/book',
    bio: '',
  };

  it('fetchOwnListing sends the bearer token — this one is authenticated', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => okJson(sample));
    vi.stubGlobal('fetch', fetchMock);

    await fetchOwnListing('a-token');

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer a-token');
  });

  it('saveOwnListing sends the camelCase shape the server route expects', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => okJson(sample));
    vi.stubGlobal('fetch', fetchMock);

    await saveOwnListing('a-token', sample);

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body as string)).toEqual({
      listedPublicly: true,
      displayName: 'Dr. Jane Smith',
      specialty: 'Family Medicine',
      city: 'Ottawa',
      region: 'ON',
      acceptingNewPatients: true,
      contactUrl: 'https://example.ca/book',
      bio: '',
    });
  });
});

function sampleResult(): SymptomCheckResult {
  return {
    emergency: false,
    urgency: 'routine',
    possibleConditions: [],
    recommendedSpecialty: 'family doctor',
    adviceText: 'See a family doctor when convenient.',
    redFlags: [],
    source: 'ai',
  };
}
