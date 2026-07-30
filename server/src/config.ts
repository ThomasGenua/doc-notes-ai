import { z } from 'zod';

/**
 * Validated at import time so a misconfigured deployment fails on boot rather
 * than on the first request that happens to need the missing value. For a
 * system holding PHI, a server that starts with no signing key is worse than
 * a server that refuses to start.
 */
const schema = z.object({
  DATABASE_URL: z.string().min(1),
  // Connection string for a genuinely BYPASSRLS (or superuser) role, used only
  // for the handful of operations that have no per-user actor to scope by:
  // login/registration/password-reset/OAuth (before any session exists) and
  // scheduled/account-deletion jobs that by design span every physician's
  // data. Defaults to DATABASE_URL for simple single-role deployments where
  // ENFORCE_DATABASE_RLS=false or the one configured role already has
  // BYPASSRLS; set it separately whenever the primary DATABASE_URL role does
  // not have BYPASSRLS. See db.ts's withoutActor() for why this cannot
  // reasonably be a request.jwt.claims trick instead — auth.uid() is NULL
  // throughout these code paths regardless of what claims are set.
  DATABASE_ADMIN_URL: z.string().min(1).optional(),
  JWT_SIGNING_KEY: z
    .string()
    .min(32, 'JWT_SIGNING_KEY must be at least 32 bytes of entropy'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  ENFORCE_DATABASE_RLS: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  CORS_ORIGINS: z
    .string()
    .default('')
    .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)),
  PORT: z.coerce.number().int().positive().default(8080),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues
    .map((i) => `  ${i.path.join('.')}: ${i.message}`)
    .join('\n');
  throw new Error(`Invalid environment configuration:\n${issues}`);
}

export const config = parsed.data;

export const isProduction = config.NODE_ENV === 'production';
