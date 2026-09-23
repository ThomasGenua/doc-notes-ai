/**
 * A per-browser correlation id for review-time dedup (mergeReviewSessions in
 * reviewBurden.ts). Persistent across tabs and logins on the same browser
 * profile because localStorage is shared by every tab of it; a different
 * physical machine, or a different profile, gets a different id.
 *
 * Not a device fingerprint: a random token this app minted itself, never
 * derived from hardware or browser characteristics. It identifies nothing
 * about who is using the browser, only that two sessions were.
 */

const KEY = 'gptdoc.review-device-id';

export function reviewDeviceId(): string | null {
  try {
    let id = localStorage.getItem(KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    // Storage blocked (private mode, disabled site data): the merge falls
    // back to treating this session as its own device, which only costs a
    // touch of dedup precision -- never correctness. See mergeReviewSessions.
    return null;
  }
}
