import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
const api = vi.hoisted(() => vi.fn());
vi.mock('./api/client', () => ({ apiPost: api }));
import { checkBrowserUpload, diagnosticDestination, DIAGNOSTIC_CONTENT, DIAGNOSTIC_CHECKSUM } from './clinicUpload';
const url = 'https://synthetic.s3.ca-central-1.amazonaws.com/gptdoc-diagnostics/browser/opaque.txt?X-Amz-Expires=45';
beforeEach(() => {
  api.mockReset().mockResolvedValueOnce({ data: { schemaVersion: 1, url, ticket: 'synthetic-ticket' } })
    .mockResolvedValue({ data: { schemaVersion: 1, storage: 'passed' } });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 200 })));
});
afterEach(() => vi.unstubAllGlobals());
it('uploads only fixed bytes without credentials and confirms cleanup', async () => {
  expect(DIAGNOSTIC_CHECKSUM).toBe(createHash('sha256').update(DIAGNOSTIC_CONTENT).digest('base64'));
  expect(await checkBrowserUpload(new AbortController().signal)).toBe('passed');
  expect(fetch).toHaveBeenCalledWith(url, expect.objectContaining({ body: DIAGNOSTIC_CONTENT, method: 'PUT',
    credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', headers: {
      'Content-Type': 'text/plain', 'x-amz-server-side-encryption': 'AES256',
      'x-amz-checksum-sha256': DIAGNOSTIC_CHECKSUM, 'If-None-Match': '*',
    } }));
  expect(api).toHaveBeenNthCalledWith(2, '/scribe/clinic-upload/complete', { ticket: 'synthetic-ticket' }, expect.any(AbortSignal));
});
it('does not mistake server HEAD success for browser CORS success', async () => {
  vi.mocked(fetch).mockRejectedValue(new Error('PRIVATE SIGNED URL'));
  expect(await checkBrowserUpload(new AbortController().signal)).toBe('write_failed');
  expect(api).toHaveBeenCalledTimes(2);
});
it('attempts cleanup with a fresh signal after cancellation and never publishes success', async () => {
  const controller = new AbortController();
  vi.mocked(fetch).mockImplementation(async () => { controller.abort(); throw Error('aborted'); });
  expect(await checkBrowserUpload(controller.signal)).toBe('unavailable');
  expect(api.mock.calls[1][2].aborted).toBe(false);
});
it('never passes after cleanup failure or an unknown protocol response', async () => {
  api.mockReset().mockResolvedValueOnce({ data: { schemaVersion: 1, url, ticket: 'ticket' } })
    .mockResolvedValue({ data: { schemaVersion: 1, storage: 'cleanup_failed' } });
  expect(await checkBrowserUpload(new AbortController().signal)).toBe('cleanup_failed');
  api.mockReset().mockResolvedValue({ data: { schemaVersion: 2, url, ticket: 'ticket' } });
  vi.mocked(fetch).mockClear();
  expect(await checkBrowserUpload(new AbortController().signal)).toBe('unavailable');
  expect(fetch).not.toHaveBeenCalled();
});
it('rejects non-Canadian, credentialed and arbitrary destinations', () => {
  expect(diagnosticDestination(url)).toBe(true);
  expect(diagnosticDestination(url.replace('synthetic.s3', 's3').replace('/gptdoc-diagnostics/', '/synthetic.bucket/gptdoc-diagnostics/'))).toBe(true);
  for (const value of [url.replace('ca-central-1', 'us-east-1'), url.replace('amazonaws.com', 'amazonaws.com.attacker.invalid'),
    url.replace('https://', 'https://user:pass@'), url.replace('https:', 'http:'), url.replace('45', '900'), url + '#private', 'not a URL']) {
    expect(diagnosticDestination(value)).toBe(false);
  }
});
