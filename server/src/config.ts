import { z } from 'zod';

/**
 * Validated at import time so a misconfigured deployment fails on boot rather
 * than on the first request that happens to need the missing value. For a
 * system holding PHI, a server that starts with no signing key is worse than
 * a server that refuses to start.
 */
const emptyToUndef = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const optionalSecret = z.preprocess(emptyToUndef, z.string().min(1).optional());
const schema = z.object({
  // Working transcripts only; this never deletes clinical notes.
  TRANSCRIPT_RETENTION_HOURS: z.coerce.number().int().positive().max(48).default(48),
  DATABASE_URL: z.string().min(1),
  // Connection string for a genuinely BYPASSRLS (or superuser) role, used only
  // for the handful of operations that have no per-user actor to scope by:
  // login/registration/password reset (before any session exists) and
  // scheduled/account-deletion jobs that by design span every physician's
  // data. Defaults to DATABASE_URL for simple single-role deployments where
  // ENFORCE_DATABASE_RLS=false or the one configured role already has
  // BYPASSRLS; set it separately whenever the primary DATABASE_URL role does
  // not have BYPASSRLS. See db.ts's withoutActor() for why this cannot
  // reasonably be a request.jwt.claims trick instead — auth.uid() is NULL
  // throughout these code paths regardless of what claims are set.
  DATABASE_ADMIN_URL: z.string().min(1).optional(),
  APP_URL: z.string().url().default('http://localhost:5173'),
  JWT_SIGNING_KEY: z
    .string()
    .min(32, 'JWT_SIGNING_KEY must be at least 32 bytes of entropy'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  /**
   * How long a just-rotated refresh token may be presented again before the
   * family is revoked.
   *
   * Reuse detection is still the theft response: a token that has already been
   * exchanged, presented after this window, revokes the whole session family.
   * Inside the window we treat it as a concurrent retry — a second browser tab,
   * a lost POST that the browser replayed, Playwright opening a new page
   * against the same cookie jar — and issue a successor instead of signing the
   * clinician out. Zero disables the grace and restores fail-closed reuse
   * detection for tests that want that.
   */
  REFRESH_REUSE_GRACE_SECONDS: z.coerce.number().int().nonnegative().default(15),
  ENFORCE_DATABASE_RLS: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  // The product's declared boundary is that it drafts documentation and does
  // not diagnose or recommend treatment. Default-off IS the boundary; turning
  // this on is a deliberate regulatory decision (see docs/regulatory/), not a
  // feature toggle.
  AI_CLINICAL_FUNCTIONS_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  // Legacy optional flag. No longer enforced: dataBoundaryRefusal() always
  // returns null. Kept so existing .env files still parse; default true.
  AI_DATA_BOUNDARY_ACKNOWLEDGED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  // Operator statement that the configured AI_GATEWAY_URL processes in Canada.
  // A Canadian-resident or self-hosted URL plus this flag is required.
  AI_GATEWAY_RESIDES_IN_CANADA: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  CORS_ORIGINS: z
    .string()
    .default('')
    .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)),
  // GPTDoc SaaS billing. All are optional so development can run without
  // Stripe; billing endpoints fail closed with a useful 503 until configured.
  STRIPE_SECRET_KEY: optionalSecret,
  STRIPE_WEBHOOK_SECRET: optionalSecret,
  STRIPE_PRO_PRICE_ID: optionalSecret, // legacy alias for monthly
  STRIPE_PRO_MONTHLY_PRICE_ID: optionalSecret,
  STRIPE_PRO_YEARLY_PRICE_ID: optionalSecret,
  STRIPE_ADMIN_MONTHLY_PRICE_ID: optionalSecret,
  STRIPE_ADMIN_YEARLY_PRICE_ID: optionalSecret,
  BILLING_TRIAL_DAYS: z.preprocess(emptyToUndef, z.coerce.number().int().min(0).max(730).default(7)),
  // Dedicated key for organization and provider OSCAR credentials. It is not
  // shared with TOTP so rotating one class of secret cannot invalidate the
  // other. Optional at process boot for installations that have not enabled
  // OSCAR; configuration and OAuth routes fail closed until it is present.
  OSCAR_CREDENTIAL_ENCRYPTION_KEY: optionalSecret,
  // Browser route registered with each OSCAR REST client. OSCAR redirects
  // here, then the authenticated frontend posts the verifier to the API.
  OSCAR_CALLBACK_URL: z.string().url().optional(),
  // The deterministic adapter is deliberately opt-in and labelled throughout
  // the UI. Production may enable it for operator testing, but it never makes
  // network calls or masquerades as a live connection.
  OSCAR_TEST_MODE_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  /**
   * Ceiling on requests per minute from one IP address, across every route.
   *
   * Configurable rather than hardcoded because it is keyed on the client's IP,
   * and "one IP" is not "one user" for the customer this product is aimed at.
   * A family practice has a single internet connection, and one dashboard load
   * fires a dozen or more queries — so a handful of clinicians working normally
   * can reach a limit that was sized for one. Raising it for a busy practice is
   * a deployment decision, not a code change.
   *
   * The default is unchanged at 300. This is not a relaxation; it is the same
   * number, now visible and adjustable. See issue #36.
   */
  RATE_LIMIT_MAX_PER_MINUTE: z.coerce.number().int().positive().default(300),

  /**
   * Requests per minute per IP allowed on /auth/login before the cheap
   * in-memory limiter refuses.
   *
   * Not the brute-force defence — login() counts failures per account and per
   * source address from login_attempts, and that is what stops guessing. This
   * only bounds how fast one address can make the server hash passwords, so it
   * is sized for a busy clinic rather than for one person.
   *
   * It replaces a limit of 10 requests per 15 minutes, which on a single clinic
   * connection meant ten sign-ins per quarter hour for the whole practice. See
   * issue #36.
   */
  LOGIN_REQUESTS_PER_MINUTE: z.coerce.number().int().positive().default(60),

  /**
   * Requests per minute per IP allowed on /auth/refresh.
   *
   * Previously hard-coded as 60 per FIFTEEN minutes at the route: on a
   * clinic's single public IP that is four refreshes a minute for the whole
   * practice. The access token lives in memory, so every reload, new tab and
   * laptop wake posts here; running out signed clinicians out mid-day.
   * Sized for ~6 boots per clinician per minute across twenty clinicians.
   * Not a brute-force surface (refresh tokens are 256-bit random and rotated
   * with reuse detection); this bounds cost only. Ported from main #93.
   */
  REFRESH_REQUESTS_PER_MINUTE: z.coerce.number().int().positive().default(120),

  /**
   * Failed sign-ins from one address, within the lockout window, before that
   * address is refused.
   *
   * Catches credential spraying, which the per-account lockout cannot see: the
   * attacker never gives any single email enough failures to trip it.
   *
   * Configurable because the right number depends on how many people share the
   * connection, which is the whole lesson of issue #36. 100 failures in fifteen
   * minutes is an incident for a small practice and unremarkable for a large
   * one, and only the operator knows which they are.
   */
  LOGIN_IP_FAILURE_THRESHOLD: z.coerce.number().int().positive().default(100),
  // Outbound HL7 ORM destination. Unset means lab orders stay queued and
  // the send route returns 503 rather than pretending the message left.
  LAB_INTERFACE_URL: z.string().optional(),
  // Shared secret a lab system may send as X-Lab-Interface-Key instead of a
  // clinician JWT. Unset disables that path; clinician auth still works.
  LAB_INTERFACE_KEY: z.string().optional(),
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
