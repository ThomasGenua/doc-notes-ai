import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const privateText = 'Synthetic Patient Mara Example; confidential clinical prose; bearer-secret';
let tracker: typeof import('./errorTracker');
let send: ReturnType<typeof vi.fn>;
beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv('VITE_API_URL', 'https://api.example.invalid');
  vi.stubGlobal('__GPTDOC_BUILD__', { revision: 'a'.repeat(40), builtAt: privateText, dirty: false });
  send = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal('fetch', send);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  tracker = await import('./errorTracker');
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('fixed-category client error reporting', () => {
  it('never reads, stores or sends error text, stacks, context, URL or user agent', () => {
    vi.stubGlobal('window', { location: { href: `https://example.invalid/${privateText}` } });
    vi.stubGlobal('navigator', { userAgent: privateText });
    const error = new Error(privateText);
    error.stack = privateText;
    tracker.trackError(error, 'react', { patient: privateText, nested: { token: privateText } });
    expect(send).toHaveBeenCalledOnce();
    const [url, options] = send.mock.calls[0];
    expect(url).toBe('https://api.example.invalid/client-errors');
    expect(JSON.parse(options.body)).toEqual({ schemaVersion: 1, code: 'render_error', buildRevision: 'a'.repeat(40) });
    expect(options).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store' });
    expect(options.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(JSON.stringify([send.mock.calls, tracker.getTrackedErrors(), vi.mocked(console.warn).mock.calls])).not.toContain(privateText);
    expect(Object.keys(tracker.getTrackedErrors()[0]).sort()).toEqual(['code', 'id', 'message', 'source', 'timestamp']);
    const hostile = new Proxy({}, { get() { throw new Error(privateText); } });
    expect(() => tracker.trackError(hostile, 'manual', hostile)).not.toThrow();
  });

  it('normalizes unknown runtime sources and invalid build metadata', () => {
    vi.stubGlobal('__GPTDOC_BUILD__', { revision: privateText });
    for (const source of [privateText, '__proto__', 'constructor', null, {}]) {
      tracker.trackError(privateText, source as 'manual');
    }
    expect(send).toHaveBeenCalledOnce();
    expect(JSON.parse(send.mock.calls[0][1].body)).toEqual({ schemaVersion: 1, code: 'manual_error', buildRevision: null });
    expect(tracker.getTrackedErrors().every(entry => entry.source === 'manual')).toBe(true);
  });

  it('bounds local history and sends at most one report per category, even after clearing', () => {
    for (let i = 0; i < 110; i++) tracker.trackError(`${privateText} ${i}`, 'react');
    expect(tracker.getTrackedErrors()).toHaveLength(100);
    tracker.clearTrackedErrors();
    expect(tracker.getTrackedErrors()).toEqual([]);
    for (const source of ['window', 'unhandledrejection', 'react', 'manual', 'retry'] as const) tracker.trackError(privateText, source);
    expect(send).toHaveBeenCalledTimes(5);
    expect(send.mock.calls.map(([, options]) => JSON.parse(options.body).code)).toEqual([
      'render_error', 'runtime_error', 'unhandled_rejection', 'manual_error', 'retry_failed',
    ]);
  });

  it('does not retry or recurse after network rejection, HTTP rejection or synchronous failure', async () => {
    send.mockRejectedValueOnce(new Error(privateText));
    tracker.trackError(privateText, 'react');
    await Promise.resolve();
    send.mockResolvedValueOnce({ ok: false, status: 429 });
    tracker.trackError(privateText, 'window');
    send.mockImplementationOnce(() => { throw new Error(privateText); });
    expect(() => tracker.trackError(privateText, 'manual')).not.toThrow();
    tracker.trackError(privateText, 'manual');
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('isolates subscribers and freezes entries before reporting', () => {
    tracker.subscribeTrackedErrors(entries => {
      if (entries[0]) Object.assign(entries[0], { code: privateText });
    });
    const received = vi.fn();
    const stop = tracker.subscribeTrackedErrors(received);
    tracker.trackError(privateText, 'react');
    expect(received.mock.calls.at(-1)?.[0][0].code).toBe('render_error');
    expect(JSON.parse(send.mock.calls[0][1].body).code).toBe('render_error');
    const snapshot = tracker.getTrackedErrors(); snapshot.length = 0;
    expect(tracker.getTrackedErrors()).toHaveLength(1);
    stop();
  });

  it('installs global handlers once without reading event payloads', () => {
    const target = new EventTarget();
    const register = vi.spyOn(target, 'addEventListener');
    vi.stubGlobal('window', target);
    tracker.installGlobalErrorHandlers(); tracker.installGlobalErrorHandlers();
    expect(register).toHaveBeenCalledTimes(2);
    for (const eventName of ['error', 'unhandledrejection']) {
      const event = new Event(eventName);
      Object.defineProperty(event, 'reason', { get() { throw new Error(privateText); } });
      Object.defineProperty(event, 'error', { get() { throw new Error(privateText); } });
      target.dispatchEvent(event);
    }
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('does not send without a configured API', () => {
    vi.stubEnv('VITE_API_URL', '');
    tracker.trackError(privateText);
    expect(send).not.toHaveBeenCalled();
  });
});
