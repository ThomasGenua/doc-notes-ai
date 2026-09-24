import type { Express } from 'express';
import { authenticate } from '../middleware.js';
import { withActor } from '../db.js';
import { decryptSecret, encryptSecret } from './secretBox.js';
import { generateBackupCodes, generateSecret, normalizeBackupCode, otpauthUrl, verify } from './totp.js';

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

        await withActor(req.actor, (tx) =>
          tx.query(`UPDATE public.profiles SET two_factor_secret = $1 WHERE user_id = $2`, [
            encryptSecret(secret),
            userId,
          ]),
        );

        return res.json({ success: true, secret, otpauthUrl: url });
      }

      case 'verify-setup': {
        if (!code) return res.status(400).json({ error: 'Verification code is required' });

        // Same reason as setup: once on, a code here would only regenerate the
        // backup codes, which has its own action that asks for proof.
        const current = await loadState(userId, req);
        if (current?.enabled) return res.status(409).json(ALREADY_ENABLED);

        const secret = await loadSecret(userId, req);
        if (!secret) return res.status(400).json({ error: 'No 2FA setup in progress' });

        if (!verify(secret, code)) {
          return res.status(400).json({ error: 'Invalid verification code', code: 'invalid_code' });
        }

        const backupCodes = generateBackupCodes(10);
        await withActor(req.actor, (tx) =>
          tx.query(
            `UPDATE public.profiles SET two_factor_enabled = true, backup_codes = $1 WHERE user_id = $2`,
            [backupCodes, userId],
          ),
        );

        return res.json({ success: true, backupCodes });
      }

      case 'verify': {
        if (!code) return res.status(400).json({ error: 'Code is required' });

        const state = await loadState(userId, req);
        if (!state?.enabled || !state.secret) {
          return res.status(400).json({ error: '2FA not enabled' });
        }

        if (verify(state.secret, code)) {
          return res.json({ success: true, message: 'Code verified' });
        }

        const formatted = normalizeBackupCode(code);
        const backupCodes = state.backupCodes ?? [];
        const index = backupCodes.indexOf(formatted);
        if (index === -1) return res.status(400).json({ error: 'Invalid code' });

        backupCodes.splice(index, 1);
        await withActor(req.actor, (tx) =>
          tx.query(`UPDATE public.profiles SET backup_codes = $1 WHERE user_id = $2`, [
            backupCodes,
            userId,
          ]),
        );

        return res.json({
          success: true,
          message: 'Backup code verified',
          usedBackupCode: true,
          remainingBackupCodes: backupCodes.length,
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
        if (!matchesCodeOrBackup(state, code)) {
          return res.status(400).json({ error: 'Invalid verification code', code: 'invalid_code' });
        }

        await withActor(req.actor, (tx) =>
          tx.query(
            `UPDATE public.profiles
                SET two_factor_enabled = false, two_factor_secret = NULL, backup_codes = NULL
              WHERE user_id = $1`,
            [userId],
          ),
        );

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
        if (!matchesCodeOrBackup(state, code)) {
          return res.status(400).json({ error: 'Invalid verification code', code: 'invalid_code' });
        }

        const backupCodes = generateBackupCodes(10);
        await withActor(req.actor, (tx) =>
          tx.query(`UPDATE public.profiles SET backup_codes = $1 WHERE user_id = $2`, [
            backupCodes,
            userId,
          ]),
        );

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

/**
 * A current authenticator code, or one of the account's unused backup codes.
 *
 * Both actions that call this replace or wipe the backup codes in the same
 * request, so a matched backup code needs no separate consuming.
 */
function matchesCodeOrBackup(state: TwoFactorState, code: string): boolean {
  if (state.secret && verify(state.secret, code)) return true;
  return (state.backupCodes ?? []).includes(normalizeBackupCode(code));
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

/** setup/verify-setup only need the secret, before two_factor_enabled flips true. */
async function loadSecret(userId: string, request: { actor: { userId: string; email: string } }): Promise<string | null> {
  return withActor(request.actor, async (tx) => {
    const { rows } = await tx.query(
      `SELECT two_factor_secret FROM public.profiles WHERE user_id = $1`,
      [userId],
    );
    const encrypted = rows[0]?.two_factor_secret;
    return encrypted ? decryptSecret(encrypted) : null;
  });
}
