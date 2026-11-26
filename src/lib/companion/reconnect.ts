/**
 * Bounded reconnect timing for the phone capture link.
 *
 * The delays are deliberately boring: 1s, 2s, 4s, 8s, then 8s for the fifth
 * and final attempt. Jitter keeps two devices in the same room from retrying
 * in lockstep after a shared Wi-Fi blip without making the visible state jump
 * around. A failed attempt never creates a second pairing; it renegotiates the
 * existing one.
 */
export const MAX_RECONNECT_ATTEMPTS = 5;

export function reconnectDelay(attempt: number, random: () => number = Math.random): number {
  if (!Number.isInteger(attempt) || attempt < 0) throw new Error('Reconnect attempt must be a non-negative integer.');
  const base = Math.min(1000 * 2 ** attempt, 8000);
  const jitter = Math.floor(Math.max(0, Math.min(1, random())) * 250);
  return base + jitter;
}

export function reconnectSequence(random: () => number = Math.random): number[] {
  return Array.from({ length: MAX_RECONNECT_ATTEMPTS }, (_, attempt) => reconnectDelay(attempt, random));
}

export function mayRetry(attempt: number): boolean {
  return Number.isInteger(attempt) && attempt >= 0 && attempt < MAX_RECONNECT_ATTEMPTS;
}
