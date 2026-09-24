import { describe, it, expect, vi } from 'vitest';
import { holdSessionActive, isSessionHeld, onActivity, reportActivity } from './sessionActivity';

/**
 * Activity crosses tabs. Signing out revokes the refresh cookie every tab
 * shares, so a tab that decides on its own that the clinician is idle signs
 * them out of the tab they are working in. These use a second BroadcastChannel
 * on the same name to stand in for another tab.
 */

const CHANNEL = 'gptdoc-activity';

function nextMessage(channel: BroadcastChannel): Promise<unknown> {
  return new Promise((resolve) => {
    channel.onmessage = (event) => resolve(event.data);
  });
}

describe('session activity', () => {
  it('hears activity from another tab', async () => {
    const otherTab = new BroadcastChannel(CHANNEL);
    const heard = new Promise<string>((resolve) => {
      const stop = onActivity((source) => {
        stop();
        resolve(source);
      });
    });

    otherTab.postMessage({ type: 'activity' });

    await expect(heard).resolves.toBe('remote');
    otherTab.close();
  });

  it('tells other tabs about input here', async () => {
    const otherTab = new BroadcastChannel(CHANNEL);
    const received = nextMessage(otherTab);

    reportActivity();

    await expect(received).resolves.toEqual({ type: 'activity' });
    otherTab.close();
  });

  it('keeps telling other tabs while a recording holds the session, and stops after', async () => {
    vi.useFakeTimers();
    const otherTab = new BroadcastChannel(CHANNEL);
    let beats = 0;
    otherTab.onmessage = () => { beats += 1; };

    const release = holdSessionActive();
    expect(isSessionHeld()).toBe(true);
    vi.advanceTimersByTime(5 * 60_000);
    release();
    expect(isSessionHeld()).toBe(false);
    vi.useRealTimers();

    // Delivery is asynchronous; give the channel a moment.
    await new Promise((r) => setTimeout(r, 50));
    const whileHeld = beats;
    // Once immediately, then every thirty seconds.
    expect(whileHeld).toBeGreaterThanOrEqual(10);

    await new Promise((r) => setTimeout(r, 50));
    expect(beats).toBe(whileHeld);
    otherTab.close();
  });

  it('counts overlapping holds, so one ending does not release the other', () => {
    const first = holdSessionActive();
    const second = holdSessionActive();
    first();
    first(); // releasing twice is harmless
    expect(isSessionHeld()).toBe(true);
    second();
    expect(isSessionHeld()).toBe(false);
  });
});
