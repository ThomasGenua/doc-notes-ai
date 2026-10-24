// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { api } from './client';

/**
 * storage.remove() reports whether the objects were actually deleted.
 *
 * It used to await each DELETE, discard the Result, and return
 * `{ data: null, error: null }` unconditionally. Three callers reason about a
 * failed delete and all three were defeated by that: closeRecording() leaves
 * the encounter_recordings row open so the abandoned-audio purge can retry,
 * handleReleaseEncounter() refuses to move the session to another chart while
 * the previous patient's audio is still stored, and the attach path logs it.
 * Because the error never arrived, closeRecording() instead marked the row
 * claimed and cleared segment_keys — after which nothing knew the objects
 * existed, and consultation audio stayed in the bucket indefinitely.
 *
 * These drive the real method against a stubbed fetch rather than reading the
 * source, because the property is behavioural: what it returns, and how many
 * keys it attempts.
 */
const BUCKET = 'patient-documents';

function stubFetch(responder: (url: string) => Response) {
  const spy = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => responder(String(input)));
  vi.stubGlobal('fetch', spy);
  return spy;
}

const noContent = () => new Response(null, { status: 204 });
const serverError = (message: string) =>
  new Response(JSON.stringify({ error: message }), {
    status: 500,
    headers: { 'Content-Type': 'application/json' },
  });

beforeEach(() => vi.unstubAllGlobals());
afterEach(() => vi.unstubAllGlobals());

describe('storage.remove', () => {
  it('reports success when every object is deleted', async () => {
    const fetchSpy = stubFetch(noContent);

    const result = await api.storage.from(BUCKET).remove(['user-1/a.wav', 'user-1/b.wav']);

    expect(result.error).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const [first] = fetchSpy.mock.calls[0]!;
    expect(String(first)).toContain('/storage/object?key=user-1%2Fa.wav');
    expect(fetchSpy.mock.calls[0]![1]).toMatchObject({ method: 'DELETE' });
  });

  it('reports a failure instead of claiming success', async () => {
    // The whole defect: this used to come back {error: null}, and the caller
    // then cleared the only record of which objects still existed.
    stubFetch((url) =>
      url.includes('b.wav') ? serverError('S3 unavailable') : noContent(),
    );

    const result = await api.storage.from(BUCKET).remove(['user-1/a.wav', 'user-1/b.wav']);

    expect(result.error).not.toBeNull();
    expect(result.error?.message).toBe('S3 unavailable');
  });

  it('still attempts every key after one fails', async () => {
    // Deleting what can be deleted is the point — this is a retention control,
    // not a transaction. S3 deletes are idempotent, so the purge retrying the
    // ones that succeeded costs nothing.
    const fetchSpy = stubFetch((url) =>
      url.includes('a.wav') ? serverError('S3 unavailable') : noContent(),
    );

    const result = await api.storage
      .from(BUCKET)
      .remove(['user-1/a.wav', 'user-1/b.wav', 'user-1/c.wav']);

    expect(result.error).not.toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it('returns the first failure when several fail', async () => {
    stubFetch((url) => serverError(url.includes('a.wav') ? 'first' : 'second'));

    const result = await api.storage.from(BUCKET).remove(['user-1/a.wav', 'user-1/b.wav']);

    expect(result.error?.message).toBe('first');
  });

  it('deletes nothing and reports nothing for an empty list', async () => {
    const fetchSpy = stubFetch(noContent);

    const result = await api.storage.from(BUCKET).remove([]);

    expect(result.error).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
