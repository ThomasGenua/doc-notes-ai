import { z } from 'zod';

/**
 * Validated at import time so a misconfigured deployment fails on boot rather
 * than on the first request that happens to need the missing value. For a
 * system holding PHI, a server that starts with no signing key is worse than
 * a server that refuses to start.
 */
const schema = z.object({
  DATABASE_URL: z.string().min(1),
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
