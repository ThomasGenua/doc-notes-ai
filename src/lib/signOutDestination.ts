/**
 * Where a sign-out lands: the sign-in page, set to come back to the page that
 * was signed out of when that page has its own way back (Auth's `next`).
 *
 * The front desk and the administrator's console are left open on shared
 * computers and sign themselves out when idle (components/auth/IdleSignOut).
 * The next person to sit down signs in to the same place, and at the front
 * desk sees the office staff sign-in rather than the clinician's.
 *
 * `ended` says on that page why the session is over, when nobody asked for it
 * to be: a sign-in form where a chart was open reads as a fault otherwise.
 */
export function signInPageAfterSignOut(pathname: string, ended?: SessionEnd): string {
  const query = new URLSearchParams();
  if (pathname === '/front-desk') query.set('next', 'front-desk');
  if (pathname === '/admin') query.set('next', 'admin');
  if (ended) query.set('ended', ended);
  const text = query.toString();
  return text ? `/auth?${text}` : '/auth';
}

/** Signed out for being idle; `idle-note` when a new note being typed was kept. */
export type SessionEnd = 'idle' | 'idle-note';

export function sessionEnd(value: string | null): SessionEnd | null {
  return value === 'idle' || value === 'idle-note' ? value : null;
}
