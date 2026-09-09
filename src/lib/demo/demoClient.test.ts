import { describe, it, expect, vi } from 'vitest';
import { createDemoClient } from './demoClient';

/**
 * Demo mode is a screen somebody is being shown *because* it contains nothing
 * real. Anything live that reaches it defeats the whole point of having one.
 *
 * Reads were fixtures and writes were blocked, but realtime went straight
 * through to the backend — the client's own comment said so. And demo mode is
 * entered by a client-side navigation (`enterDemoMode(); navigate('/app')`),
 * which keeps the session, the tokens and the socket exactly as they were. So
 * a clinician who clicks "Try the demo" lands on /app, NotificationCenter
 * mounts, subscribes to `clinical_alerts` and `tasks` with their real
 * credentials, and a real patient's alert title arrives as a toast over a demo
 * chart.
 *
 * The backend here is a stub that records every call, because the claim is
 * about what the demo client does NOT reach, and only the far side can say
 * whether it was reached.
 */

/**
 * The realtime surface as call sites use it. Written out rather than reached
 * for through `any`, because the shape is the claim: a stub that silences the
 * subscription but drops a method turns the leak into a crashed component.
 */
interface DemoChannel {
  on: (...args: unknown[]) => DemoChannel;
  subscribe: (statusCallback?: (status: string) => void) => DemoChannel;
  unsubscribe: () => void;
  track: (state: Record<string, unknown>) => Promise<void>;
  untrack: () => Promise<void>;
  presenceState: () => Record<string, unknown[]>;
}

interface DemoSurface {
  channel: (name: string, opts?: { config?: { presence?: { key: string } } }) => DemoChannel;
  removeChannel: (channel: DemoChannel) => void;
  getChannels: () => unknown[];
  auth: unknown;
}

/** A stand-in backend that fails the test if demo mode touches it. */
function backendSpy() {
  const channel = vi.fn(() => ({ on: vi.fn(), subscribe: vi.fn() }));
  const removeChannel = vi.fn();
  const getChannels = vi.fn(() => ['a-real-channel']);
  return {
    spy: { channel, removeChannel, getChannels },
    backend: {
      channel,
      removeChannel,
      getChannels,
      auth: { getSession: async () => ({ data: { session: { user: { id: 'real' } } } }) },
    } as unknown as Record<string, unknown>,
  };
}

describe('demo mode and the live socket', () => {
  it('never opens a real channel', () => {
    const { spy, backend } = backendSpy();
    const demo = createDemoClient(backend) as unknown as DemoSurface;

    demo.channel('notifications-alerts');

    expect(spy.channel).not.toHaveBeenCalled();
  });

  it('gives back a channel that chains and subscribes like the real one', () => {
    // Callers do `supabase.channel(x).on(...).on(...).subscribe()` and hand the
    // result to removeChannel() later. A stub missing any of that turns a
    // silenced subscription into a crashed component, which is a worse demo
    // than the leak.
    const { backend } = backendSpy();
    const demo = createDemoClient(backend) as unknown as DemoSurface;
    const status = vi.fn();

    const channel = demo
      .channel('notifications-alerts')
      .on('postgres_changes', { event: 'INSERT', table: 'clinical_alerts' }, () => {})
      .on('presence', { event: 'sync' }, () => {})
      .subscribe(status);

    expect(channel).toBeTruthy();
    expect(status).toHaveBeenCalledWith('SUBSCRIBED');
    expect(() => demo.removeChannel(channel)).not.toThrow();
  });

  it('delivers no events to a subscriber', () => {
    // The actual leak: a callback registered here used to receive real
    // postgres_changes payloads — `payload.new.title` of a live clinical alert.
    const { backend } = backendSpy();
    const demo = createDemoClient(backend) as unknown as DemoSurface;
    const onEvent = vi.fn();

    demo
      .channel('notifications-alerts')
      .on('postgres_changes', { event: 'INSERT', table: 'clinical_alerts' }, onEvent)
      .subscribe();

    expect(onEvent).not.toHaveBeenCalled();
  });

  it('supports presence without joining anyone to it', () => {
    // NotePresenceIndicator tracks and reads presence on `note:<id>`. In demo
    // mode there is nobody else in the room, and saying so is the honest
    // answer — an absent presenceState() would throw in the component.
    const { backend } = backendSpy();
    const demo = createDemoClient(backend) as unknown as DemoSurface;

    const channel = demo.channel('note:abc', { config: { presence: { key: 'me' } } });
    expect(channel.presenceState()).toEqual({});
    expect(channel.track({ name: 'Demo' })).toBeInstanceOf(Promise);
  });

  it('reports no channels rather than the backend’s real ones', () => {
    const { spy, backend } = backendSpy();
    const demo = createDemoClient(backend) as unknown as DemoSurface;

    expect(demo.getChannels()).toEqual([]);
    expect(spy.getChannels).not.toHaveBeenCalled();
  });

  it('still passes auth through, which is what made this reachable', () => {
    // Not a bug being fixed here, but the reason the leak had real data in it:
    // demo mode does not end the session, so the socket it used to open
    // carried a real clinician's credentials. Pinned so that a later change to
    // sign out on entering demo mode is a deliberate one.
    const { backend } = backendSpy();
    const demo = createDemoClient(backend) as unknown as DemoSurface;

    expect(demo.auth).toBe(backend.auth);
  });
});
