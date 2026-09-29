import type { Executor } from '../db.js';
import { matchingSteps } from './totp.js';

/**
 * Where a TOTP code is accepted, and where it stops being acceptable.
 *
 * RFC 6238 section 5.2: "the verifier MUST NOT accept the second attempt of the
 * OTP after the successful validation has been issued for the first OTP". A code
 * is good for its 30-second step and the one on each side, about 90 seconds, so
 * without this a code seen over a shoulder, in a log or in a proxy could be
 * replayed by anyone for the rest of that window, after the clinician had
 * already used it.
 *
 * Every place that checks an authenticator code calls acceptTotp; nothing else
 * imports matchingSteps (totp-replay.test.ts holds that).
 */

export type TotpOutcome = 'accepted' | 'reused' | 'invalid';

/**
 * Sets the marker profiles_guard_two_factor (migration 0031) looks for, for this
 * transaction only. Called by the code that is entitled to change two-factor
 * settings under a signed-in actor; a client cannot reach it.
 */
export async function allowTwoFactorWrite(tx: Executor): Promise<void> {
  await tx.query(`SELECT set_config('app.two_factor_write', 'on', true)`);
}

/**
 * Checks `code` against `secret` for `userId` and, if it is a real code for a
 * step later than the last one accepted, records that step and accepts it.
 *
 * The record is a conditional UPDATE, so two requests carrying the same code at
 * once cannot both win: the second finds the step already taken and gets 'reused'.
 * Runs in the caller's transaction, so a login that fails afterwards for another
 * reason rolls the step back with it.
 *
 * 'reused' is a real code that has been used, told apart from 'invalid' so a
 * signed-in clinician who tries the code they just used is told to wait for the
 * next one, not that the code is wrong. Pre-login callers should treat the two
 * alike.
 */
export async function acceptTotp(
  tx: Executor,
  userId: string,
  secret: string,
  code: string,
): Promise<TotpOutcome> {
  const steps = matchingSteps(secret, code);
  if (steps.length === 0) return 'invalid';

  await allowTwoFactorWrite(tx);
  for (const step of steps) {
    const { rowCount } = await tx.query(
      `UPDATE public.profiles
          SET two_factor_last_step = $2
        WHERE user_id = $1
          AND (two_factor_last_step IS NULL OR two_factor_last_step < $2)`,
      [userId, step.toString()],
    );
    if (rowCount === 1) return 'accepted';
  }
  return 'reused';
}
