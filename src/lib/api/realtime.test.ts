import { afterEach, describe, expect, it, vi } from 'vitest';
afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });
describe('realtime recovery', () => {
  it('retries a failed handshake instead of retaining its rejected promise', async () => {
    vi.resetModules();
    let attempts = 0;
    class Socket extends EventTarget {
      static OPEN = 1;
      readyState = 0;
      send = vi.fn();
      close() { this.dispatchEvent(new Event('close')); }
      constructor() {
        super(); const attempt = ++attempts;
        queueMicrotask(() => { this.readyState = attempt === 1 ? 3 : 1; this.dispatchEvent(new Event(attempt === 1 ? 'error' : 'open')); });
      }
    }
    vi.stubGlobal('WebSocket', Socket);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ accessToken: 'token', user: { id: 'doctor', email: 'd@example.test' } }), { status: 200 })));
    const { api } = await import('./client');
    const first = vi.fn(); const second = vi.fn();
    const a = api.channel('first').subscribe(first);
    await vi.waitFor(() => expect(first).toHaveBeenCalledWith('CHANNEL_ERROR'));
    const b = api.channel('second').subscribe(second);
    await vi.waitFor(() => expect(second).toHaveBeenCalledWith('SUBSCRIBED'));
    expect(attempts).toBe(2); a.unsubscribe(); b.unsubscribe();
  });
});
