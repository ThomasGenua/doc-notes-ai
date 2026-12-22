import { adminPool } from '../db.js';
import type { AccessTokenClaims } from './tokens.js';

export interface AccountRefusal {
  status: 401 | 403;
  body: { error: string; code?: 'account_inactive' | 'professional_verification_suspended' };
}

const SUSPENDED = 'This account has been suspended. Please contact the GPTDoc administrator.';

/**
 * Why a valid access token may not be used right now, or null when it may.
 *
 * A token lives for fifteen minutes and cannot be taken back, so whatever has
 * to end sooner is read from the account each time one is used:
 *
 *   * a suspension;
 *   * "sign out everywhere", a changed or a reset password. Those revoke every
 *     refresh token, which stops a session being renewed and does nothing
 *     about the access token already on the lost laptop they are meant for.
 *
 * Every signed-in request asks this (middleware.ts), and so does opening a
 * live-update connection (realtime/routes.ts), so the two cannot disagree.
 */
export async function accountRefusal(claims: AccessTokenClaims): Promise<AccountRefusal | null> {
  const { rows } = await adminPool.query<{
    is_active: boolean;
    platform_role: 'doctor' | 'superadmin';
    professional_verification_status: 'pending' | 'verified' | 'rejected' | 'needs_more_information' | 'suspended';
    sessions_ended_at: Date | null;
  }>(
    `SELECT is_active, platform_role, professional_verification_status, sessions_ended_at
       FROM public.users WHERE id = $1`,
    [claims.sub],
  );
  const account = rows[0];
  if (!account?.is_active) {
    return { status: 403, body: { error: SUSPENDED, code: 'account_inactive' } };
  }
  // Only a suspended verification blocks. PENDING never stops a paying doctor:
  // the five-day window is an administrative target.
  if (account.platform_role === 'doctor' && account.professional_verification_status === 'suspended') {
    return { status: 403, body: { error: SUSPENDED, code: 'professional_verification_suspended' } };
  }
  // The same answer as an expired token: the browser tries to renew, is
  // refused because the refresh tokens went too, and signs out.
  if (account.sessions_ended_at && (claims.iat ?? 0) * 1000 < account.sessions_ended_at.getTime()) {
    return { status: 401, body: { error: 'Invalid or expired token' } };
  }
  return null;
}

type Executor = { query: (text: string, values?: unknown[]) => Promise<unknown> };

/**
 * Makes every access token issued to this account before `moment` unusable.
 *
 * To the second, like a token's own issue time, so one handed out in the same
 * second still works; and by this process's clock rather than the database's,
 * because that is the clock the tokens are stamped with.
 */
export async function endAccessTokens(tx: Executor, userId: string, moment: Date): Promise<void> {
  await tx.query(`UPDATE public.users SET sessions_ended_at = $2 WHERE id = $1`, [
    userId,
    new Date(Math.floor(moment.getTime() / 1000) * 1000),
  ]);
}
