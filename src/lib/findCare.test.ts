import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  canSearchDoctors,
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

describe('canSearchDoctors', () => {
  it('needs a filter, and every filter that is filled in has to be long enough', () => {
    expect(canSearchDoctors({})).toBe(false);
    expect(canSearchDoctors({ city: '  ' })).toBe(false);
    // The server refuses these (a one-letter city matches most of the directory).
    expect(canSearchDoctors({ city: 'a' })).toBe(false);
    expect(canSearchDoctors({ city: 'Ot' })).toBe(false);
    expect(canSearchDoctors({ specialty: 'd' })).toBe(false);
    // A short entry is not rescued by a long one beside it: the request would still be refused.
    expect(canSearchDoctors({ city: 'a', specialty: 'dermatology' })).toBe(false);
    expect(canSearchDoctors({ city: 'a', region: 'ON' })).toBe(false);
  });

  it('accepts a province alone, and names of three or more letters (spaces do not count)', () => {
    expect(canSearchDoctors({ region: 'ON' })).toBe(true);
    expect(canSearchDoctors({ city: 'Ely' })).toBe(true);
    expect(canSearchDoctors({ city: '  Ely  ' })).toBe(true);
    expect(canSearchDoctors({ specialty: 'ENT', region: 'BC' })).toBe(true);
  });
});

describe('searchDoctors', () => {
  it('gets with no Authorization header and encodes filters as query params', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => okJson({ doctors: [] }));
    vi.stubGlobal('fetch', fetchMock);

    await searchDoctors({ city: 'Ottawa', specialty: 'Dermatology', acceptingOnly: true });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit | undefined];
    expect(init?.method ?? 'GET').toBe('GET');
    expect(init?.credentials).toBe('omit');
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

  it('fetchOwnListing refreshes a stale session and asks again, rather than failing', async () => {
    // It used to be a bare fetch with whatever token the caller had. A stale
    // one failed the read, the screen showed a listed clinician as unlisted,
    // and saving that form unlisted them.
    const calls: Array<{ url: string; auth: string | null }> = [];
    let listingCalls = 0;
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      calls.push({ url, auth: new Headers(init?.headers).get('Authorization') });
      if (url.endsWith('/auth/refresh')) {
        return okJson({ accessToken: 'fresh-token', user: { id: 'u1', email: 'dr@example.ca' } });
      }
      listingCalls += 1;
      return listingCalls === 1 ? errJson(401, 'Invalid or expired token') : okJson(sample);
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchOwnListing()).resolves.toEqual(sample);

    expect(calls.map((c) => c.url.replace(/^.*:\d+/, ''))).toEqual([
      '/account/directory-listing',
      '/auth/refresh',
      '/account/directory-listing',
    ]);
    expect(calls[2]!.auth).toBe('Bearer fresh-token');
  });

  it('fetchOwnListing reports a failed read instead of an empty listing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => errJson(500, 'Could not reach the database')));
    await expect(fetchOwnListing()).rejects.toThrow(/Could not reach the database/);
  });

  it('saveOwnListing sends the camelCase shape the server route expects', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => okJson(sample));
    vi.stubGlobal('fetch', fetchMock);

    await saveOwnListing(sample);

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
