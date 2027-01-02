import { z } from 'zod';

/**
 * Validated at import time so a misconfigured deployment fails on boot rather
 * than on the first request that happens to need the missing value. For a
 * system holding PHI, a server that starts with no signing key is worse than
 * a server that refuses to start.
 */
const schema = z.object({
  SIGN_IN_COUNTRY_HEADER: z.enum(['cf-ipcountry', 'cloudfront-viewer-country', 'x-vercel-ip-country']).optional(),
  CLINIC_TIME_ZONE: z.string().default('America/Toronto').refine(value => {
    try { new Intl.DateTimeFormat('en', { timeZone: value }).format(); return true; }
    catch { return false; }
  }, 'CLINIC_TIME_ZONE must be an IANA timezone'),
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
  /**
   * AES-256 key for the TOTP shared secret, base64, decoding to exactly 32
   * bytes.
   *
   * Optional, because a deployment that never offers two-factor has nothing to
   * encrypt and should still boot. Validated when it IS set, which is the case
   * that matters: a key somebody believed they had configured correctly, and
   * which cannot work.
   *
   * It used to be read straight out of process.env by auth/secretBox.ts, so a
   * wrong-length key was accepted at boot and failed at use — the first
   * clinician to enable two-factor got a 500 while trying to secure their own
   * account, and nothing before that moment said anything was wrong. CI ran
   * for weeks on a key that decoded to 36 bytes without noticing, which is the
   * evidence that use-time validation is not validation.
   */
  TOTP_ENCRYPTION_KEY: z
    .string()
    .optional()
    .refine((v) => v === undefined || Buffer.from(v, 'base64').length === 32, {
      // zod 4 takes the message in an options object rather than as a second
      // function, and it does not throw on the old shape — it ignores it. The
      // whole point of this check was a message naming the length it got and
      // the command to generate a right one; under zod 4 it had quietly become
      // "Invalid input", which is the failure it exists to prevent.
      error: (issue) =>
        `TOTP_ENCRYPTION_KEY must be base64 decoding to exactly 32 bytes ` +
        `(got ${Buffer.from(String(issue.input ?? ''), 'base64').length}). ` +
        `Generate one with: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`,
    }),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  // Live OSCAR stays disabled until an authorized installation passes sandbox qualification.
  OSCAR_LIVE_MODE_ENABLED: z.enum(['true', 'false']).default('false').transform(v => v === 'true'),
  OSCAR_TEST_MODE_ENABLED: z.enum(['true', 'false']).default('false').transform(v => v === 'true'),
  OSCAR_CREDENTIAL_ENCRYPTION_KEY: z.string().optional().refine(
    v => v === undefined || (Buffer.from(v, 'base64').length === 32 && Buffer.from(v, 'base64').toString('base64') === v),
    'OSCAR_CREDENTIAL_ENCRYPTION_KEY must be canonical base64 encoding exactly 32 bytes',
  ),
  OSCAR_CALLBACK_URL: z.string().url().refine(v => /^https?:\/\//.test(v), 'OSCAR_CALLBACK_URL must use HTTP or HTTPS').optional(),
  // No implicit recipients: only explicitly configured administrators receive profile submissions.
  ADMIN_VERIFICATION_RECIPIENTS: z.string().default('').transform(v =>
    [...new Set(v.split(',').map(email => email.trim()).filter(Boolean))],
  ).pipe(z.array(z.string().email().max(320))),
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
  // Source extraction is not diagnosis, but still needs provider/clinician
  // qualification before patient records may be sent for these new prompts.
  AI_CARE_DRAFTS_ENABLED: z.enum(['true', 'false']).default('false').transform(v => v === 'true'),
  AI_RESEARCH_BRIEFS_ENABLED:z.enum(['true','false']).default('false').transform(v=>v==='true'),
    AI_RESEARCH_FOLLOWUPS_ENABLED:z.enum(['true','false']).default('false').transform(v=>v==='true'),
  AI_DISCREPANCY_DRAFTS_ENABLED:z.enum(['true','false']).default('false').transform(v=>v==='true'),
  RESEARCH_CONTACT_EMAIL:z.union([z.email(),z.literal('')]).default(''),
  // Phone capture pairing. Off by default. In production it additionally
  // requires a configured TURN relay; see companion/sessions.ts.
  COMPANION_PAIRING_ENABLED: z.enum(['true', 'false']).default('false').transform(v => v === 'true'),
  /**
   * TURN relay for phone capture. All three or none. TURN_URL accepts a
   * comma-separated list of turn:/turns: URLs. Credentials are server-owned
   * and passed to the browser only inside an authenticated pairing response;
   * they are never logged and never written to the offline queue.
   */
  TURN_URL: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.string().optional().refine(
      (v) => v === undefined || v.split(',').map((s) => s.trim()).filter(Boolean).every((url) => /^turns?:[^\s]+$/i.test(url)),
      'TURN_URL must be one or more comma-separated turn: or turns: URLs',
    ),
  ),
  TURN_USERNAME: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  TURN_CREDENTIAL: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  AI_WORKBENCH_DRAFTS_ENABLED: z.enum(['true', 'false']).default('false').transform(v => v === 'true'),
  // Separate from the switch above on purpose. AI_CLINICAL_FUNCTIONS_ENABLED
  // is the pilot decision for authenticated clinical functions a clinician
  // reads. POST /public/symptom-checker has no account and no clinician in
  // the loop, and it tells a member of the public possible conditions and an
  // urgency. Turning the pilot switch on must not publish that. This stays
  // off until a regulatory assessment says the public checker may be offered.
  PUBLIC_SYMPTOM_CHECKER_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  // Identifiable health information — and the consultation audio itself —
  // leaves the platform on every AI call, bound for whatever AI_GATEWAY_URL
  // points at. The privacy assessment (docs/regulatory/) requires that flow to
  // be assessed for the configured gateway BEFORE a pilot, and the default
  // gateway is not in Canada. Setting this to true is the operator's statement
  // that the assessment is done for their gateway. In production the AI and
  // transcription routes refuse until it is; outside production nothing
  // changes, so development and CI are unaffected.
  AI_DATA_BOUNDARY_ACKNOWLEDGED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  // Operator statement that the configured AI_GATEWAY_URL, and the transcription
  // service, process in Canada.
  // Insufficient on its own: DeepSeek (the default) and the Lovable gateway are
  // not in Canada, and gatewayResidesInCanada() ignores this flag for both, and
  // for audio sent to a service known to be elsewhere. A
  // Canadian-resident or self-hosted URL plus this flag is the honest path.
  AI_GATEWAY_RESIDES_IN_CANADA: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  // The Canadian AI route (ai/canada.ts): 'aws' sends text and audio to AWS in
  // Canada and ignores every other AI provider setting. Empty means off; any
  // other value stops the server rather than quietly choosing another provider.
  AI_CANADA_ROUTE: z.preprocess((v) => (typeof v === 'string' ? v.trim() || undefined : v), z.literal('aws').optional()),
  // Canada inference profiles; defaults are in ai/canada.ts.
  AI_CANADA_MODEL_FLASH: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  AI_CANADA_MODEL_PRO: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  // Operator statement that the AWS account has opted out of AI service data use
  // (Transcribe keeps and may move recordings otherwise) and that Bedrock data
  // retention is off. Nothing here can check either, so production refuses
  // without it. Steps: docs/canadian-ai-route.md.
  AI_CANADA_DATA_TERMS_CONFIRMED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  // The speech-to-text model the gateway is asked for. Named here because the
  // listening index records which model built it — an index from one model is
  // not reused for another — and because what the model can return decides
  // what the screen may claim: only whisper-1 supplies segment timestamps, and
  // ai/transcribe.ts keeps a table of that rather than trusting a response.
  AI_TRANSCRIBE_MODEL: z.string().min(1).default('openai/gpt-4o-mini-transcribe'),
  // What one minute of audio costs at the configured gateway, in USD, for the
  // estimate shown before a listening index is built. Operator-supplied: the
  // rate depends on the gateway and the contract behind it, and a number
  // hardcoded here would be a guess presented as a price. Unset means the
  // screen states the number of requests and minutes and says the rate is not
  // configured — never that it is free.
  AI_TRANSCRIBE_USD_PER_MINUTE: z.coerce.number().nonnegative().optional(),
  // Optional, operator-approved audio review model; live dictation is unchanged.
  AI_AUDIO_REVIEW_MODEL: z.string().min(1).optional(),
  AI_AUDIO_REVIEW_USD_PER_MINUTE: z.coerce.number().nonnegative().optional(),
  // Which transcription service the server calls; read at call time.
  //   gateway  (default) - an OpenAI-compatible /v1/audio/transcriptions endpoint:
  //            AI_TRANSCRIBE_URL + AI_TRANSCRIBE_API_KEY when set, otherwise the
  //            origin of a non-DeepSeek AI_GATEWAY_URL + AI_GATEWAY_API_KEY.
  //   deepgram - Deepgram nova-2 with diarization (DEEPGRAM_API_KEY, DEEPGRAM_API_URL).
  //   deepseek - DeepSeek speech-to-text (DEEPSEEK_API_KEY, DEEPSEEK_ASR_URL):
  //            whole-file, 120 s and 8 MiB per request, sliced server-side; text
  //            only - no timestamps, diarization, language hint or vocabulary.
  // Unset keeps the legacy rule: Deepgram when DEEPGRAM_API_KEY is set, text AI is
  // on DeepSeek and AI_TRANSCRIBE_URL is not configured, else gateway.
  AI_TRANSCRIBE_PROVIDER: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['gateway', 'deepgram', 'deepseek']).optional()),
  // OpenAI-compatible transcription endpoint, independent of the chat gateway so
  // chat can point at one provider while audio goes to another (for example a
  // self-hosted Whisper server). Empty string means unset.
  AI_TRANSCRIBE_URL: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  // Key for AI_TRANSCRIBE_URL; falls back to AI_GATEWAY_API_KEY.
  AI_TRANSCRIBE_API_KEY: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  // DeepSeek chat URL override (default https://api.deepseek.com/chat/completions).
  DEEPSEEK_API_URL: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  // DeepSeek speech-to-text endpoint override (default https://api.deepseek.com/v1/tools/asr).
  DEEPSEEK_ASR_URL: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  CORS_ORIGINS: z
    .string()
    .default('')
    .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)),
  /**
   * Ceiling on requests per minute across every route: per signed-in
   * clinician, per IP address for requests with no valid access token, and ten
   * times this per address over both (middleware.ts, globalLimiters).
   *
   * It used to be per address only, and "one IP" is not "one user" for the
   * customer this product is aimed at: a family practice has a single internet
   * connection, and one dashboard load fires a dozen or more queries, so a
   * handful of clinicians working normally reached a limit sized for one. See
   * issue #36. The per-address ceiling is what still bounds one machine
   * signing in as many accounts.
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
   * Attempts per hour per clinician allowed on POST /account/delete.
   *
   * Small on purpose, and unlike the sign-in limits this one is not sized for
   * a busy clinic: deleting an account is a once-ever action, and three tries
   * an hour is not a constraint anyone will meet by accident. What it bounds
   * is a token that has already been
   * taken — the route asks for a password now, and this stops that becoming a
   * place to grind at one free of the sign-in lockout, which it must stay free
   * of (a typo here cannot be allowed to lock a clinician out of signing in).
   *
   * Configurable only because the suite that proves the re-authentication
   * works needs more than three requests to prove it.
   */
  ACCOUNT_DELETE_ATTEMPTS_PER_HOUR: z.coerce.number().int().positive().default(3),

  /**
   * Requests per minute per IP allowed on POST /public/symptom-checker.
   *
   * The only rate limit in the app that exists purely for cost and abuse
   * control rather than for an authorization reason — this route has no
   * account behind it to lock out. Five is enough for a real visitor filling
   * the form a few times and not enough for a script.
   *
   * Configurable for the same reason ACCOUNT_DELETE_ATTEMPTS_PER_HOUR is: the
   * suite that proves the safety gates (emergency short-circuit, the
   * clinical-functions switch, the data-boundary refusal) needs more than
   * five requests to prove all of them from one shared server, and the real
   * limit is proven separately against its own instance.
   */
  SYMPTOM_CHECKER_REQUESTS_PER_MINUTE: z.coerce.number().int().positive().default(5),

  /**
   * Requests per minute per IP allowed on /auth/refresh.
   *
   * This endpoint was missed by the issue #36 sweep and still carried the
   * shape that sweep existed to remove: 60 requests per FIFTEEN minutes,
   * hard-coded at the route. On a clinic's single public IP that is four
   * refreshes a minute for the whole practice.
   *
   * Four a minute is nothing. The access token lives in memory, so EVERY boot
   * of /app posts here — every reload, every new tab, every laptop waking up.
   * Three clinicians opening the app in the same minute can exhaust a quarter
   * hour's allowance, and what they see is not a rate-limit message: the
   * refresh fails, the cookie is cleared, and they are signed out in the
   * middle of a clinic day for no reason they can perceive.
   *
   * Sized like the others, from concurrent staff rather than from a guess:
   * ~6 boots per clinician per minute at the worst (a reload storm), twenty
   * clinicians. It stays well under RATE_LIMIT_MAX_PER_MINUTE, which every one
   * of these requests also passes through.
   *
   * Not a brute-force surface. A refresh token is 256 bits of randomness and
   * cannot be guessed at any rate; theft is caught by rotation and reuse
   * detection in auth/service.ts, which this ceiling neither helps nor
   * replaces. What it bounds is cost.
   */
  REFRESH_REQUESTS_PER_MINUTE: z.coerce.number().int().positive().default(120),

  /**
   * Per-clinician, per-minute budgets for /clinical/connected/:group/:action,
   * split by what an action costs: a write, an autosave, or a read (see
   * connected/rate-policy.ts).
   *
   * Configurable only because the end-to-end suite drives these routes as one
   * clinician far faster than a person can: on a fast CI runner the read
   * bucket (120/min) tripped mid-suite and the workbench list answered 429,
   * which the browser showed as a banner where the list should be. The E2E
   * server raises all three; the defaults are unchanged for deployed hosts.
   */
  CONNECTED_WORKFLOW_REQUESTS_PER_MINUTE: z.coerce.number().int().positive().default(30),
  CONNECTED_AUTOSAVE_REQUESTS_PER_MINUTE: z.coerce.number().int().positive().default(120),
  CONNECTED_READ_REQUESTS_PER_MINUTE: z.coerce.number().int().positive().default(120),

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

  /**
   * Hourly ceiling per address on the anonymous account routes — registration,
   * verification, password reset, magic link — over every account together.
   *
   * Each of those also has a tight limit of five an hour per email or per
   * token (auth/routes.ts), which is the control against mail-bombing and
   * token guessing. This one only bounds spraying from one address, and is
   * sized so a clinic onboarding its staff from one connection fits (#36).
   */
  AUTH_ANONYMOUS_REQUESTS_PER_HOUR: z.coerce.number().int().positive().default(30),
  // Core clinical rows are owned by physician_id. Practice membership exists
  // for administrative modules, but by itself it does not make a nurse or
  // front-desk user a shared-chart collaborator.
  //
  //   solo-clinician  one independent clinician chart per account. The
  //                   default, and unchanged: no coverage grant can exist
  //                   (server/src/index.ts refuses to boot if one does).
  //   team-coverage   a practice's owner/administrator may grant one account
  //                   a timed, revocable window on ONE patient's chart
  //                   (chart_coverage_grants). Ownership does not move; the
  //                   grant is checked by server/src/authz/coverage.ts and by
  //                   the matching RLS policies in migration 0108.
  //
  // The other exception remains the front desk (server/src/frontdesk/): a paid
  // office staff seat reaches the schedule and contact details of the
  // clinicians who allow it, through its own routes, and nothing else of the
  // chart.
  PILOT_TENANCY_MODE: z.enum(['solo-clinician', 'team-coverage']).default('solo-clinician'),
  // Outbound HL7 ORM destination. Unset means lab orders stay queued and
  // the send route returns 503 rather than pretending the message left.
  LAB_INTERFACE_URL: z.string().optional(),
  // Outbound only: sent as X-Lab-Interface-Key when this server POSTs an
  // order to LAB_INTERFACE_URL, authenticating this deployment to the lab.
  // Inbound results (POST /interop/hl7/oru) no longer trust this value — see
  // lab_integration_keys and scripts/create-lab-integration-key.ts, which
  // authenticate a lab feed as a specific physician rather than as "any
  // holder of the one shared deployment secret."
  LAB_INTERFACE_KEY: z.string().optional(),
  // Outbound fax. 'srfax' plus the credentials below enables sending; unset
  // means /fax/send queues the job and answers 503 — same honesty rule as
  // LAB_INTERFACE_URL. The provider must hold PHI in Canada and sign a
  // service agreement before real referrals go through it.
  FAX_PROVIDER: z.enum(['srfax']).optional(),
  FAX_API_URL: z.string().optional(),
  FAX_ACCOUNT_ID: z.string().optional(),
  FAX_PASSWORD: z.string().optional(),
  FAX_SENDER_EMAIL: z.string().optional(),
  FAX_SENDER_FAX: z.string().optional(),
  /**
   * Shared secret for inbound fax webhooks. Unset means /fax/inbound and
   * /fax/status answer 503 rather than trusting an unauthenticated caller.
   * At least 32 characters because this is the only thing standing between a
   * provider retry and PHI entering the holding queue.
   */
  FAX_WEBHOOK_SECRET: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.string().min(32, 'FAX_WEBHOOK_SECRET must be at least 32 characters').optional(),
  ),
  /**
   * Operator-supplied relay that lists undelivered inbound faxes for the
   * poller. It speaks this deployment's generic contract (GET, JSON
   * { items: InboundFax[] }), not an unverified SRFax action. Unset means the
   * poller records a skip instead of claiming there was nothing to recover.
   */
  FAX_INBOUND_FEED_URL: z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional()),
  /**
   * Comma-separated hostnames the inbound fax envelope may name as the
   * document host. The URL in the envelope is fetched server-side, so this is
   * an SSRF allowlist: when set, no other host is fetched; in production an
   * unset list refuses the fetch (503) instead of trusting the body. In
   * development an unset list allows public hostnames only.
   */
  FAX_DOCUMENT_HOSTS: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  /**
   * Stripe, for GPTDoc's own subscription. This is not patient billing.
   *
   * All optional. Without the secret key and both price IDs the Subscription
   * screen says checkout is not configured, and without the webhook secret the
   * webhook refuses every delivery; nothing else changes. Empty counts as
   * unset, because that is what compose passes for a variable nobody set, and
   * an empty secret used to stop the server booting.
   *
   * STRIPE_PRO_PRICE_ID is the monthly price's older name and is read only
   * when STRIPE_PRO_MONTHLY_PRICE_ID is unset.
   */
  STRIPE_SECRET_KEY: z.preprocess((v) => (v === '' ? undefined : v), z.string().regex(/^(sk|rk)_(test|live)_/, 'STRIPE_SECRET_KEY must be a Stripe secret or restricted key').optional()),
  STRIPE_WEBHOOK_SECRET: z.preprocess((v) => (v === '' ? undefined : v), z.string().regex(/^whsec_/, 'STRIPE_WEBHOOK_SECRET must be a Stripe endpoint signing secret').optional()),
  STRIPE_PRO_MONTHLY_PRICE_ID: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  STRIPE_PRO_PRICE_ID: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  STRIPE_PRO_YEARLY_PRICE_ID: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  /**
   * The clinic plan's recurring price, charged per seat (quantity). Optional:
   * without it the clinic plan is not offered and individual plans are as before.
   */
  STRIPE_CLINIC_MONTHLY_PRICE_ID: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  /**
   * The office staff seat's recurring price, charged per staff member
   * (quantity). Optional: without it staff seats are not offered, and no
   * staff account reaches the front desk.
   */
  STRIPE_CLINIC_STAFF_MONTHLY_PRICE_ID: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  /** Optional Measurement Protocol secret. Enables explicit single-visit opt-in on the public homepage. */
  GA4_HOMEPAGE_API_SECRET: z.string().trim().optional(),
  /**
   * How many notes a new account may write before it has to subscribe.
   *
   * A doctor cannot judge a scribe without using it on real visits, and the
   * alternative on offer elsewhere is free to start. The cap is on notes, with
   * allowances for the model calls and audio behind them (billing/access.ts),
   * because each one is paid for by the operator. 0 turns the trial off, and
   * an account without a subscription is then refused as before.
   */
  TRIAL_NOTE_LIMIT: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().min(0).max(500).default(10)),
  /**
   * How long a subscriber keeps working after a renewal payment fails.
   *
   * Stripe marks the subscription past_due the minute a card is declined and
   * then retries for days. Without a grace period that minute can fall in the
   * middle of a clinic, and a doctor who has paid every month until now cannot
   * save the note they are writing. Counted from the start of the unpaid
   * period. 0 ends access at the first failed payment, as it did before.
   */
  BILLING_PAST_DUE_GRACE_DAYS: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().min(0).max(30).default(7)),
  /**
   * Where the browser app lives. Every link this server mails points at it.
   *
   * It was read straight out of process.env in four places in auth/oauth.ts and
   * once in email/mailer.ts, each falling back to `http://localhost:5173`. A
   * production deployment that forgets it does not fail: it sends verification,
   * password-reset and magic-link mail whose links point at the recipient's own
   * machine. The mail sends successfully, the token is real, the log says
   * nothing, and a clinician locked out of their account gets an email that
   * goes nowhere.
   *
   * Required in production for that reason, and parsed as a URL so a value
   * with a typo in the scheme is refused rather than concatenated into a link.
   * The development default stays, because a local checkout should still boot
   * with an empty environment.
   */
  APP_URL: z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional()),
  /**
   * Where this server lives, used to build the OAuth callback URL Google is
   * told to come back to.
   *
   * A wrong value here is at least loud — Google refuses the exchange with a
   * redirect_uri mismatch — but it is loud at the wrong moment, in front of a
   * clinician trying to sign in, and the message names Google rather than this
   * variable. Also required in production.
   */
  API_URL: z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional()),
  /**
   * Shared secret for the /cron routes.
   *
   * The routes already fail closed without it (cron/routes.ts), so the absent
   * case is safe. The dangerous case is a short one: the guard is a constant-
   * time compare against whatever is set, and "changeme" compares just as
   * constantly as 32 bytes of entropy. Anything present must be long enough to
   * be worth comparing.
   */
  CRON_SECRET: z.string().min(16, 'CRON_SECRET must be at least 16 characters').optional(),
  /**
   * Days to keep pilot measurement rows — note_review_sessions and
   * pilot_metric_events — before cron/purge-review-metrics.ts deletes them.
   *
   * Unset keeps them indefinitely, as before the purge existed: how long a
   * pilot's measurements are kept is the operator's decision, not a default
   * this code makes. Empty counts as unset because that is what compose passes
   * for a variable nobody set. The floor stops a typo erasing a pilot's data on
   * the next run.
   */
  PILOT_METRICS_RETENTION_DAYS: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().int().min(30, 'PILOT_METRICS_RETENTION_DAYS must be at least 30').optional(),
  ),
  /**
   * The From address on every mail this server sends.
   *
   * Not validated as an email, because the format Resend wants is
   * `Name <address>` rather than a bare address. Validated as containing one,
   * which is the mistake worth catching: a value with no address in it is
   * rejected by the provider for every message, and the only place that
   * surfaces is a delivery failure per mail rather than anything at boot.
   */
  MAIL_FROM: z
    .string()
    .regex(/[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+/, 'MAIL_FROM must contain an email address')
    .optional(),
  /**
   * A self-hosted Jitsi deployment that requires a signed token to open a room
   * (docker-jitsi-meet with ENABLE_AUTH=1, AUTH_TYPE=jwt). See
   * docs/video-bridge.md.
   *
   * All three or none. With them set, /clinical/telehealth-room mints a
   * short-lived, room-scoped token for the clinician, so only a signed-in
   * clinician can open a consultation and the patient waits in the lobby as a
   * guest. The secret is the same value as JWT_APP_SECRET on the Jitsi host and
   * is unrelated to JWT_SIGNING_KEY.
   */
  JITSI_DOMAIN: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z
      .string()
      .regex(/^[a-z0-9.-]+(:\d+)?$/i, 'JITSI_DOMAIN must be a bare host name such as meet.example.ca')
      .refine((v) => v.toLowerCase() !== 'meet.jit.si', 'JITSI_DOMAIN cannot be the public meet.jit.si bridge')
      .optional(),
  ),
  JITSI_JWT_APP_ID: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  JITSI_JWT_APP_SECRET: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.string().min(32, 'JITSI_JWT_APP_SECRET must be at least 32 characters').optional(),
  ),
  /** How long a clinician's room token stays valid; long enough to rejoin after a dropped connection. */
  JITSI_JWT_TTL_SECONDS: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().int().min(300).max(43_200).default(7200),
  ),
  PORT: z.coerce.number().int().positive().default(8080),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
})
  .superRefine((env, ctx) => {
    const jitsi = [env.JITSI_DOMAIN, env.JITSI_JWT_APP_ID, env.JITSI_JWT_APP_SECRET];
    if (jitsi.some(Boolean) && !jitsi.every(Boolean)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JITSI_DOMAIN'],
        message: 'JITSI_DOMAIN, JITSI_JWT_APP_ID and JITSI_JWT_APP_SECRET must be set together',
      });
    }
    const turn = [env.TURN_URL, env.TURN_USERNAME, env.TURN_CREDENTIAL];
    if (turn.some(Boolean) && !turn.every(Boolean)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['TURN_URL'],
        message: 'TURN_URL, TURN_USERNAME and TURN_CREDENTIAL must be set together',
      });
    }
  })
  /**
   * The two that must not be guessed in production.
   *
   * A default is right for a local checkout and wrong for a deployment: the
   * failure it produces is not an error, it is a working system sending links
   * to localhost. Checked here rather than as `.min(1)` above so development
   * keeps booting with an empty environment.
   */
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;
    for (const key of ['APP_URL', 'API_URL'] as const) {
      if (!env[key]) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message: `${key} is required in production; a localhost default here sends real users to their own machine`,
        });
      }
    }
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
