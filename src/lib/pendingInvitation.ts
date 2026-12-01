/**
 * A clinic invitation link (`/app#practice-invitation=<id>`, or
 * `/front-desk#practice-invitation=<id>` for office staff) opened by somebody
 * who is not signed in yet.
 *
 * The link is the way a colleague joins a clinic, and most colleagues open it
 * before they have an account: sign-up, the verification email (often in a
 * new tab), setup and the plan step all come before the dashboard where the
 * invitation is reviewed, and the address's #fragment did not survive any of
 * them. The id is kept here until then.
 *
 * Only the id is kept. It is a locator, not a credential: accepting still
 * needs the signed-in, verified address the invitation was made out to, and
 * opening it only shows it for review.
 */
const KEY = 'gptdoc.pendingPracticeInvitation';
/** Invitations expire after seven days; nothing older is worth keeping. */
const KEEP_MS = 7 * 86_400_000;
const LINK = /^#practice-invitation=([\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})$/i;

/**
 * The link an invitation is shared as. Office staff are sent to the front
 * desk, where their invitation is answered and their work is; everybody else
 * to the dashboard.
 */
export function invitationLink(origin: string, role: string, id: string): string {
  return `${origin}${role === 'staff' ? '/front-desk' : '/app'}#practice-invitation=${id}`;
}

export function invitationIdFromHash(hash: string): string | null {
  return LINK.exec(hash)?.[1]?.toLowerCase() ?? null;
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Keeps the invitation in this address, if there is one. */
export function rememberInvitationLink(hash: string, now: number = Date.now()): void {
  const id = invitationIdFromHash(hash);
  if (!id) return;
  try {
    storage()?.setItem(KEY, JSON.stringify({ id, at: now }));
  } catch {
    // Private browsing with storage off: the link still works when opened signed in.
  }
}

/** The invitation kept from an earlier link, if it is recent enough. */
export function pendingInvitationId(now: number = Date.now()): string | null {
  const store = storage();
  try {
    const raw = store?.getItem(KEY);
    if (!raw) return null;
    const kept = JSON.parse(raw) as { id?: unknown; at?: unknown };
    if (typeof kept.id === 'string' && typeof kept.at === 'number' && now - kept.at < KEEP_MS && invitationIdFromHash(`#practice-invitation=${kept.id}`)) {
      return kept.id;
    }
    store?.removeItem(KEY);
  } catch {
    store?.removeItem(KEY);
  }
  return null;
}

/** Once the invitation has been answered, or turned out not to be this account's. */
export function forgetPendingInvitation(): void {
  try {
    storage()?.removeItem(KEY);
  } catch {
    // Nothing to forget.
  }
}
