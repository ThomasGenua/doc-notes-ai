import type { FastifyInstance } from 'fastify';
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
export async function twoFactorRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', app.authenticate);

  app.post('/auth/2fa', async (request, reply) => {
    const { action, code } = (request.body ?? {}) as { action?: string; code?: string };
    const userId = request.actor.userId;

    switch (action) {
      case 'setup': {
        const secret = generateSecret();
        const url = otpauthUrl(secret, request.actor.email);

        await withActor(request.actor, (tx) =>
          tx.query(`UPDATE public.profiles SET two_factor_secret = $1 WHERE user_id = $2`, [
            encryptSecret(secret),
            userId,
          ]),
        );

        return reply.send({ success: true, secret, otpauthUrl: url });
      }

      case 'verify-setup': {
        if (!code) return reply.status(400).send({ error: 'Verification code is required' });

        const secret = await loadSecret(userId, request);
        if (!secret) return reply.status(400).send({ error: 'No 2FA setup in progress' });

        if (!verify(secret, code)) {
          return reply.status(400).send({ error: 'Invalid verification code' });
        }

        const backupCodes = generateBackupCodes(10);
        await withActor(request.actor, (tx) =>
          tx.query(
            `UPDATE public.profiles SET two_factor_enabled = true, backup_codes = $1 WHERE user_id = $2`,
            [backupCodes, userId],
          ),
        );

        return reply.send({ success: true, backupCodes });
      }

      case 'verify': {
        if (!code) return reply.status(400).send({ error: 'Code is required' });

        const state = await loadState(userId, request);
        if (!state?.enabled || !state.secret) {
          return reply.status(400).send({ error: '2FA not enabled' });
        }

        if (verify(state.secret, code)) {
          return reply.send({ success: true, message: 'Code verified' });
        }

        const formatted = normalizeBackupCode(code);
        const backupCodes = state.backupCodes ?? [];
        const index = backupCodes.indexOf(formatted);
        if (index === -1) return reply.status(400).send({ error: 'Invalid code' });

        backupCodes.splice(index, 1);
        await withActor(request.actor, (tx) =>
          tx.query(`UPDATE public.profiles SET backup_codes = $1 WHERE user_id = $2`, [
            backupCodes,
            userId,
          ]),
        );

        return reply.send({
          success: true,
          message: 'Backup code verified',
          usedBackupCode: true,
          remainingBackupCodes: backupCodes.length,
        });
      }

      case 'disable': {
        if (!code) return reply.status(400).send({ error: 'Verification code is required' });

        const state = await loadState(userId, request);
        if (!state?.enabled || !state.secret) {
          return reply.status(400).send({ error: '2FA not enabled' });
        }
        if (!verify(state.secret, code)) {
          return reply.status(400).send({ error: 'Invalid verification code' });
        }

        await withActor(request.actor, (tx) =>
          tx.query(
            `UPDATE public.profiles
                SET two_factor_enabled = false, two_factor_secret = NULL, backup_codes = NULL
              WHERE user_id = $1`,
            [userId],
          ),
        );

        return reply.send({ success: true, message: '2FA disabled' });
      }

      case 'status': {
        const state = await loadState(userId, request);
        return reply.send({ enabled: state?.enabled ?? false });
      }

      case 'regenerate-backup': {
        if (!code) return reply.status(400).send({ error: 'Verification code is required' });

        const state = await loadState(userId, request);
        if (!state?.enabled || !state.secret) {
          return reply.status(400).send({ error: '2FA not enabled' });
        }
        if (!verify(state.secret, code)) {
          return reply.status(400).send({ error: 'Invalid verification code' });
        }

        const backupCodes = generateBackupCodes(10);
        await withActor(request.actor, (tx) =>
          tx.query(`UPDATE public.profiles SET backup_codes = $1 WHERE user_id = $2`, [
            backupCodes,
            userId,
          ]),
        );

        return reply.send({ success: true, backupCodes, message: 'Backup codes regenerated' });
      }

      default:
        return reply.status(400).send({ error: 'Invalid action' });
    }
  });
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
