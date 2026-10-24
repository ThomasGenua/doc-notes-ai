/**
 * Whether the clinician is using the app, as the idle sign-out needs to know
 * it: across every tab, and including the one thing they do without touching
 * anything — recording.
 *
 * The idle timer used to count only this tab's mouse, keys, scroll and touch.
 * A hands-free recording is none of those, so a long visit reached the timeout
 * and was signed out mid-encounter. And a sign-out revokes the refresh cookie
 * every tab shares, so a tab left open on the dashboard timed out and signed
 * the clinician out of the tab they were actually working in.
 *
 * Two signals, then:
 *
 *   reportActivity() — local input. Tells this tab's timer, and every other
 *   tab's at most once per BROADCAST_THROTTLE_MS.
 *
 *   holdSessionActive() — something that must not be interrupted by an idle
 *   sign-out, the recorder today. While any hold is open, activity is reported
 *   every HEARTBEAT_MS, here and to the other tabs, and isSessionHeld() lets a
 *   timer that fires anyway decline to act.
 *
 * BroadcastChannel rather than a storage event, so nothing is written to
 * localStorage for this — nothing to classify, and nothing left behind at
 * sign-out. Where it is missing the signals still work within the tab.
 */

export type ActivitySource = 'local' | 'remote' | 'held';
type Listener = (source: ActivitySource) => void;

const CHANNEL = 'gptdoc-activity';
const HEARTBEAT_MS = 30_000;
const BROADCAST_THROTTLE_MS = 15_000;

const listeners = new Set<Listener>();
let holds = 0;
let heartbeat: ReturnType<typeof setInterval> | null = null;
let lastBroadcast = 0;
let channel: BroadcastChannel | null | undefined;

function bus(): BroadcastChannel | null {
  if (channel !== undefined) return channel;
  channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL);
  channel?.addEventListener('message', () => notify('remote'));
  return channel;
}

function notify(source: ActivitySource): void {
  for (const listener of listeners) {
    try {
      listener(source);
    } catch {
      // One broken listener must not stop the others hearing about activity.
    }
  }
}

function broadcast(force: boolean): void {
  const now = Date.now();
  if (!force && now - lastBroadcast < BROADCAST_THROTTLE_MS) return;
  lastBroadcast = now;
  try {
    bus()?.postMessage({ type: 'activity' });
  } catch {
    // A closed channel only costs the other tabs this one notice.
  }
}

/** Local input: this tab's timer now, the other tabs' soon. */
export function reportActivity(): void {
  notify('local');
  broadcast(false);
}

/** Hears activity from this tab and from the others. Returns an unsubscribe. */
export function onActivity(listener: Listener): () => void {
  bus();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** True while anything holds the session open. */
export function isSessionHeld(): boolean {
  return holds > 0;
}

/**
 * Holds the session open until the returned function is called. Fits a React
 * effect directly: `useEffect(() => (recording ? holdSessionActive() : undefined), [recording])`.
 */
export function holdSessionActive(): () => void {
  holds += 1;
  if (holds === 1) {
    const beat = () => {
      notify('held');
      broadcast(true);
    };
    beat();
    heartbeat = setInterval(beat, HEARTBEAT_MS);
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds -= 1;
    if (holds === 0 && heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
  };
}
