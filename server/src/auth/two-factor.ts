import type { Express } from 'express';
import { authenticate } from '../middleware.js';
import { withActor } from '../db.js';
import { decryptSecret, encryptSecret } from './secretBox.js';
import { generateBackupCodes, generateSecret, normalizeBackupCode, otpauthUrl } from './totp.js';
import { acceptTotp, allowTwoFactorWrite, type TotpOutcome } from './totp-replay.js';
import type { Executor } from '../db.js';

/**
 * Ported from two-factor-auth/index.ts. Same action-based single endpoint
 * shape (setup / verify-setup / verify / disable / status / regenerate-backup)
 * so useTwoFactorAuth.tsx and SecuritySettingsView.tsx need no changes — the
 * client adapter's functions.invoke('two-factor-auth', { body }) maps to this
 * route via FUNCTION_ROUTES.
 *
 * The one behavioural change from the original: the TOTP secret is encrypted
 * at rest (secretBox.ts). Backup codes remain plaintext, matching the
 * original, for the reason documented there.
 */
export function twoFactorRoutes(app: Express): void {
  // Fastify scoped `addHook('preHandler', app.authenticate)` to this plugin, so
  // it guarded every route in this module and nothing else. Express has no
  // equivalent scope on the top-level app — `app.use(authenticate)` there would
  // also guard every route registered after this module — so the middleware is
  // attached to the route itself instead.
  app.post('/auth/2fa', authenticate, async (req, res) => {
    const { action, code } = (req.body ?? {}) as { action?: string; code?: string };
    const userId = req.actor.userId;

    switch (action) {
      case 'setup': {
        // Enrolling again while enrolled used to overwrite the live secret
        // with a fresh one — so the authenticator the clinician already had
        // stopped working the moment the dialog opened, before they had
        // scanned anything. Turning it off first (which asks for a code) is
        // the way to change authenticators.
        const current = await loadState(userId, req);
        if (current?.enabled) return res.status(409).json(ALREADY_ENABLED);

        const secret = generateSecret();
        const url = otpauthUrl(secret, req.actor.email);

        await withActor(req.actor, async (tx) => {
          await allowTwoFactorWrite(tx);
          await tx.query(`UPDATE public.profiles SET two_factor_secret = $1 WHERE user_id = $2`, [
            encryptSecret(secret),
            userId,
          ]);
        });

        return res.json({ success: true, secret, otpauthUrl: url });
      }

      case 'verify-setup': {
        if (!code) return res.status(400).json({ error: 'Verification code is required' });

        // Same reason as setup: once on, a code here would only regenerate the
        // backup codes, which has its own action that asks for proof.
        const current = await loadState(userId, req);
        if (current?.enabled) return res.status(409).json(ALREADY_ENABLED);

        const backupCodes = generateBackupCodes(10);
        const outcome = await withActor(req.actor, async (tx): Promise<TotpOutcome | 'no_setup'> => {
          const secret = await secretIn(tx, userId);
          if (!secret) return 'no_setup';
          // The code that proves the authenticator works is spent like any other:
          // it cannot then sign in.
          const accepted = await acceptTotp(tx, userId, secret, code);
          if (accepted !== 'accepted') return accepted;
          await tx.query(
            `UPDATE public.profiles SET two_factor_enabled = true, backup_codes = $1 WHERE user_id = $2`,
            [backupCodes, userId],
          );
          return 'accepted';
        });
        if (outcome === 'no_setup') return res.status(400).json({ error: 'No 2FA setup in progress' });
        if (outcome === 'reused') return res.status(400).json(CODE_JUST_USED);
        if (outcome !== 'accepted') {
          return res.status(400).json({ error: 'Invalid verification code', code: 'invalid_code' });
        }

        return res.json({ success: true, backupCodes });
      }

      case 'verify': {
        if (!code) return res.status(400).json({ error: 'Code is required' });

        const state = await loadState(userId, req);
        if (!state?.enabled || !state.secret) {
          return res.status(400).json({ error: '2FA not enabled' });
        }

        const result = await withActor(req.actor, (tx) => checkCode(tx, userId, state, code));
        if (result.kind === 'reused') return res.status(400).json(CODE_JUST_USED);
        if (result.kind === 'invalid') return res.status(400).json({ error: 'Invalid code' });
        if (result.kind === 'authenticator') return res.json({ success: true, message: 'Code verified' });

        return res.json({
          success: true,
          message: 'Backup code verified',
          usedBackupCode: true,
          remainingBackupCodes: result.remaining,
        });
      }

      case 'disable': {
        if (!code) return res.status(400).json({ error: 'Verification code is required' });

        const state = await loadState(userId, req);
        if (!state?.enabled || !state.secret) {
          return res.status(400).json({ error: '2FA not enabled' });
        }
        // A backup code as well as the authenticator's: the clinician who most
        // needs to turn this off is the one who lost the phone.
        const result = await withActor(req.actor, async (tx) => {
          const checked = await checkCode(tx, userId, state, code, { consumeBackup: false });
          if (checked.kind === 'authenticator' || checked.kind === 'backup') {
            await tx.query(
              `UPDATE public.profiles
                  SET two_factor_enabled = false, two_factor_secret = NULL, backup_codes = NULL
                WHERE user_id = $1`,
              [userId],
            );
          }
          return checked;
        });
        if (result.kind === 'reused') return res.status(400).json(CODE_JUST_USED);
        if (result.kind === 'invalid') {
          return res.status(400).json({ error: 'Invalid verification code', code: 'invalid_code' });
        }

        return res.json({ success: true, message: '2FA disabled' });
      }

      case 'status': {
        const state = await loadState(userId, req);
        return res.json({ enabled: state?.enabled ?? false });
      }

      case 'regenerate-backup': {
        if (!code) return res.status(400).json({ error: 'Verification code is required' });

        const state = await loadState(userId, req);
        if (!state?.enabled || !state.secret) {
          return res.status(400).json({ error: '2FA not enabled' });
        }
        // Accepts a backup code for the same reason disable does. The one
        // spent here goes with the rest of the old set, replaced just below.
        const backupCodes = generateBackupCodes(10);
        const result = await withActor(req.actor, async (tx) => {
          const checked = await checkCode(tx, userId, state, code, { consumeBackup: false });
          if (checked.kind === 'authenticator' || checked.kind === 'backup') {
            await tx.query(`UPDATE public.profiles SET backup_codes = $1 WHERE user_id = $2`, [
              backupCodes,
              userId,
            ]);
          }
          return checked;
        });
        if (result.kind === 'reused') return res.status(400).json(CODE_JUST_USED);
        if (result.kind === 'invalid') {
          return res.status(400).json({ error: 'Invalid verification code', code: 'invalid_code' });
        }

        return res.json({ success: true, backupCodes, message: 'Backup codes regenerated' });
      }

      default:
        return res.status(400).json({ error: 'Invalid action' });
    }
  });
}

const ALREADY_ENABLED = {
  error: 'Two-factor authentication is already on. Turn it off first to set up a different authenticator.',
  code: 'two_factor_already_enabled',
};

const CODE_JUST_USED = {
  error: 'That code was just used. Wait for the next code from your authenticator app and enter it.',
  code: 'code_already_used',
};

type CodeCheck =
  | { kind: 'authenticator' }
  | { kind: 'backup'; remaining: number }
  | { kind: 'reused' }
  | { kind: 'invalid' };

/**
 * A current authenticator code that has not been used, or one of the account's
 * unused backup codes.
 *
 * An authenticator code is spent by being accepted (totp-replay.ts). A backup
 * code is spent here too unless the caller is about to replace or wipe the
 * whole set in the same transaction, as disable and regenerate do.
 *
 * Runs in the caller's transaction and marks it as the two-factor code (the
 * profile guard, migration 0031), so its own writes to the protected columns
 * are allowed and the caller's later ones in the same transaction are too.
 */
async function checkCode(
  tx: Executor,
  userId: string,
  state: TwoFactorState,
  code: string,
  options: { consumeBackup?: boolean } = {},
): Promise<CodeCheck> {
  const { consumeBackup = true } = options;
  // Before anything else: a backup code matches without touching acceptTotp,
  // and the caller's own update of the protected columns comes next.
  await allowTwoFactorWrite(tx);
  let totp: TotpOutcome = 'invalid';
  if (state.secret) totp = await acceptTotp(tx, userId, state.secret, code);
  if (totp === 'accepted') return { kind: 'authenticator' };

  const backupCodes = [...(state.backupCodes ?? [])];
  const index = backupCodes.indexOf(normalizeBackupCode(code));
  if (index === -1) return { kind: totp === 'reused' ? 'reused' : 'invalid' };

  backupCodes.splice(index, 1);
  if (consumeBackup) {
    await tx.query(`UPDATE public.profiles SET backup_codes = $1 WHERE user_id = $2`, [backupCodes, userId]);
  }
  return { kind: 'backup', remaining: backupCodes.length };
}

interface TwoFactorState {
  enabled: boolean;
  secret: string | null;
  backupCodes: string[] | null;
}

async function loadState(userId: string, request: { actor: { userId: string; email: string } }): Promise<TwoFactorState | null> {
  return withActor(request.actor, async (tx) => {
    const { rows } = await tx.query(
      `SELECT two_factor_enabled, two_factor_secret, backup_codes FROM public.profiles WHERE user_id = $1`,
      [userId],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      enabled: row.two_factor_enabled ?? false,
      secret: row.two_factor_secret ? decryptSecret(row.two_factor_secret) : null,
      backupCodes: row.backup_codes ?? null,
    };
  });
}

/** verify-setup only needs the secret, before two_factor_enabled flips true. */
async function secretIn(tx: Executor, userId: string): Promise<string | null> {
  const { rows } = await tx.query(
    `SELECT two_factor_secret FROM public.profiles WHERE user_id = $1`,
    [userId],
  );
  const encrypted = rows[0]?.two_factor_secret;
  return encrypted ? decryptSecret(encrypted) : null;
}
