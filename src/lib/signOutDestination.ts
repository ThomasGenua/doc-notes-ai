/**
 * Where a sign-out lands: the sign-in page, set to come back to the page that
 * was signed out of when that page has its own way back (Auth's `next`).
 *
 * The front desk and the administrator's console are left open on shared
 * computers and sign themselves out when idle (components/auth/IdleSignOut).
 * The next person to sit down signs in to the same place, and at the front
 * desk sees the office staff sign-in rather than the clinician's.
 */
export function signInPageAfterSignOut(pathname: string): string {
  if (pathname === '/front-desk') return '/auth?next=front-desk';
  if (pathname === '/admin') return '/auth?next=admin';
  return '/auth';
}
