import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const json = (status: number, value: unknown) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
beforeEach(() => { vi.resetModules(); vi.unstubAllGlobals(); });
afterEach(() => vi.unstubAllGlobals());

describe('authenticated raster image transport', () => {
  it('refreshes once and preserves image parsing, request body and cancellation signal', async () => {
    let images = 0;
    const fetcher = vi.fn(async (url: string) => {
      if (url.endsWith('/auth/refresh')) return json(200, { accessToken: 'fresh', user: { id: 'synthetic-user' } });
      return ++images === 1 ? json(401, { error: 'expired token' }) : new Response('synthetic image', { headers: { 'Content-Type': 'image/png' } });
    });
    vi.stubGlobal('fetch', fetcher);
    const { apiPostImage } = await import('./client');
    const signal = new AbortController().signal;
    const result = await apiPostImage('/clinical/document-text/preview', { page: 2 }, signal);
    expect(result.error).toBeNull();
    expect(await result.data?.text()).toBe('synthetic image');
    expect(result.data?.type).toBe('image/png');
    expect(fetcher).toHaveBeenCalledTimes(3);
    const replay = fetcher.mock.calls[2] as unknown as [string, RequestInit];
    expect(new Headers(replay[1].headers).get('Authorization')).toBe('Bearer fresh');
    expect(replay[1].body).toBe('{"page":2}');
    expect(replay[1].signal).toBe(signal);
  });

  it('refuses successful active-content responses and empty raster data', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response('<script>not an image</script>', { headers: { 'Content-Type': 'text/html' } }))
      .mockResolvedValueOnce(new Response(null, { headers: { 'Content-Type': 'image/png' } })));
    const { apiPostImage } = await import('./client');
    expect((await apiPostImage('/preview', {})).error?.status).toBe(502);
    expect((await apiPostImage('/preview', {})).error?.status).toBe(502);
  });

  it('preserves failure status and rate-limit notification without creating image data', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(429, { error: 'limited', retryAfterSeconds: 30 })));
    const { apiPostImage, onRateLimited } = await import('./client');
    const heard = vi.fn(); onRateLimited(heard);
    const result = await apiPostImage('/preview', {});
    expect(result.data).toBeNull();
    expect(result.error?.status).toBe(429);
    expect(heard).toHaveBeenCalledWith({ retryAfterSeconds: 30, path: '/preview' });
  });
});
