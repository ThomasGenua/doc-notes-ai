import { isProduction } from '../config.js';

/**
 * Shared by sign-in and the administrator's password-change session. Refresh
 * tokens stay in an httpOnly cookie, never in the response body or localStorage;
 * only the short-lived access token is exposed to browser scripts.
 */
export const REFRESH_COOKIE = 'gptdoc_rt';
export const refreshCookieOptions = {
  httpOnly: true,
  secure: isProduction,
  sameSite: 'lax' as const,
  path: '/auth',
};

/**
 * Where a pending-2FA token lives when the flow cannot hand it to the client
 * directly.
 *
 * Password sign-in returns the pending token in its JSON response and the
 * client holds it until the code is entered. The OAuth callback has no such
 * option — it is a redirect, and the only channels a redirect has are the URL
 * and a cookie. The URL is the wrong one: it would put a bearer-equivalent
 * credential into browser history, the Referer header and any proxy log that
 * records a request line, which is the same objection that keeps the refresh
 * token out of the URL.
 *
 * So the token travels as a cookie, and `/auth/login/verify-2fa` accepts it
 * from either place. Short-lived and path-scoped, matching the token's own
 * five-minute expiry — a pending token left in a browser is not a session, but
 * it is one factor of one, and it should not outlive the sign-in it belongs to.
 *
 * Defined once and imported by both routers rather than duplicated: two files
 * that must agree on a cookie name are two chances to disagree, and the failure
 * would be a sign-in that silently never completes.
 */
export const PENDING_2FA_COOKIE = 'gptdoc_2fa_pending';

export const pending2faCookieOptions = {
  httpOnly: true,
  secure: isProduction,
  sameSite: 'lax' as const,
  path: '/auth',
  maxAge: 5 * 60_000,
};
