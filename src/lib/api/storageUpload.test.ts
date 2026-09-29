// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { api, uploadTimeoutMs } from './client';

/**
 * A stalled object PUT used to hang for ever: fetch has no deadline of its own,
 * and Finish waits on the last segment's upload. It now gives up, says so, and
 * reports it like any other failed upload so the recovery queue keeps the audio.
 */
const BUCKET = 'patient-documents';
const signedUrl = () => new Response(JSON.stringify({ url: 'https://s3.example/put', key: 'user-1/a.wav', headers: { 'Content-Type': 'audio/wav' } }), { status: 200, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => { vi.unstubAllGlobals(); vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('storage.upload', () => {
  it('scales the deadline with the size, within bounds', () => {
    expect(uploadTimeoutMs(0)).toBe(30_000);
    expect(uploadTimeoutMs(1_000_000)).toBeGreaterThan(30_000);
    expect(uploadTimeoutMs(1_000_000)).toBeLessThan(120_000);
    expect(uploadTimeoutMs(500_000_000)).toBe(600_000);
  });

  it('gives up on a PUT that never answers, and says it timed out', async () => {
    let putSignal: AbortSignal | undefined;
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).includes('/storage/upload-url')) return signedUrl();
      putSignal = init?.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    }));

    const pending = api.storage.from(BUCKET).upload('x.wav', new Blob([new Uint8Array(1000)]), { contentType: 'audio/wav' });
    await vi.advanceTimersByTimeAsync(uploadTimeoutMs(1000) + 10);
    const result = await pending;

    expect(putSignal?.aborted).toBe(true);
    expect(result.data).toBeNull();
    expect(result.error?.message).toMatch(/timed out/i);
  });

  it('reports a dropped connection as a failed upload instead of throwing', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).includes('/storage/upload-url')) return signedUrl();
      throw new TypeError('Failed to fetch');
    }));
    const result = await api.storage.from(BUCKET).upload('x.wav', new Blob([new Uint8Array(10)]), { contentType: 'audio/wav' });
    expect(result.data).toBeNull();
    expect(result.error?.message).toMatch(/could not be completed/i);
  });

  it('still returns the key of an upload that worked', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL) => String(url).includes('/storage/upload-url') ? signedUrl() : new Response(null, { status: 200 })));
    const result = await api.storage.from(BUCKET).upload('x.wav', new Blob([new Uint8Array(10)]), { contentType: 'audio/wav' });
    expect(result.error).toBeNull();
    expect(result.data).toEqual({ path: 'user-1/a.wav' });
  });
});
