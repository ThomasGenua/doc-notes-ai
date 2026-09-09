import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { isProduction } from '../config.js';

/**
 * GoTrue sent verification, reset and magic-link mail. This replaces it.
 *
 * Deliverability is a migration risk in its own right: a new sending domain
 * with no reputation lands password resets in spam, and clinicians read that as
 * the product being broken. Warm the domain and configure SPF/DKIM/DMARC before
 * cutover, not after.
 */
export interface Mail {
  to: string;
  subject: string;
  text: string;
}

/**
 * How long one delivery attempt may hold its caller.
 *
 * This is not a network preference. send() runs *inside* the transaction that
 * issues the token — registration.ts's issueToken() does that deliberately, so
 * a failed delivery rolls back rather than invalidating a link the user still
 * holds — and that transaction occupies one of adminPool's five connections
 * (db.ts). The same five serve login and refresh.
 *
 * So an unbounded call here is not a slow email. It is a clinic-wide sign-in
 * outage, reachable without credentials: POST /auth/password-reset takes an
 * address and nothing else, its limiter allows five an hour per source, and
 * five concurrent stalled deliveries are the whole pool. Nobody signs in until
 * they clear.
 *
 * They clear, by default, after undici's headersTimeout — five minutes. Ten
 * seconds is many multiples of Resend's own p99 and short enough that a bad
 * provider day is a delay rather than an outage.
 *
 * MAIL_TIMEOUT_MS overrides it, for a deployment whose relay is genuinely
 * slower than Resend — a self-hosted SMTP bridge, say. Nonsense is ignored
 * rather than obeyed: a mistyped value that parsed as 0 or NaN would disable
 * the bound this exists to impose, which is the one outcome worse than the
 * default being wrong for you.
 */
export const DEFAULT_DELIVERY_TIMEOUT_MS = 10_000;

/**
 * Exported so the rule can be tested directly. The module reads the
 * environment once at import, which makes the override itself awkward to
 * exercise from a test in the same process — and the rule is the part worth
 * pinning: a mistyped override must not be able to remove the bound.
 */
export function deliveryTimeoutMs(raw: string | undefined): number {
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_DELIVERY_TIMEOUT_MS;
}

const DELIVERY_TIMEOUT_MS = deliveryTimeoutMs(process.env.MAIL_TIMEOUT_MS);

/**
 * How much of a failed provider response may be quoted in the error.
 *
 * The error text reaches the logs (app.ts logs the whole error and returns a
 * fixed message to the client, so this is a logging question, not a response
 * one). A provider that echoes the request it rejected would put the message
 * body — which carries a sign-in token and a clinician's address — into the
 * log aggregator, a system with different retention and access rules than the
 * chart. A short prefix diagnoses the failure; the rest only adds risk.
 */
const ERROR_DETAIL_CHARS = 200;

const FROM = process.env.MAIL_FROM ?? 'GPTDoc <no-reply@gptdoc.example>';
const RESEND_KEY = process.env.RESEND_API_KEY;
const CAPTURE_DIR = process.env.MAIL_CAPTURE_DIR;

export async function send(mail: Mail): Promise<void> {
  if (CAPTURE_DIR) {
    await mkdir(CAPTURE_DIR, { recursive: true });
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await writeFile(
      join(CAPTURE_DIR, `${stamp}.json`),
      JSON.stringify({ ...mail, sentAt: new Date().toISOString() }),
    );
  }

  if (!RESEND_KEY) {
    if (isProduction && !CAPTURE_DIR) {
      // Failing loudly beats a silent no-op: a password reset that never
      // arrives looks identical to one that was never requested.
      throw new Error('RESEND_API_KEY is not configured; refusing to drop mail in production');
    }
    if (!CAPTURE_DIR) {
      console.info(`\n--- mail (dev) ---\nTo: ${mail.to}\nSubject: ${mail.subject}\n\n${mail.text}\n---\n`);
    }
    return;
  }

  // One budget for the whole exchange, body read included: a provider that
  // returns headers promptly and then trickles the body holds the connection
  // just as effectively as one that never answers.
  const signal = AbortSignal.timeout(DELIVERY_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${RESEND_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from: FROM, to: mail.to, subject: mail.subject, text: mail.text }),
      signal,
    });
  } catch (cause) {
    // A timeout surfaces here as a thrown TimeoutError, not as a !ok response,
    // and it has to be named. "fetch failed" in a log during an incident is
    // the difference between suspecting the mail provider and suspecting the
    // database, and the symptom of this one is that sign-in stops working —
    // which points at the database first.
    const timedOut = cause instanceof Error && cause.name === 'TimeoutError';
    throw new Error(
      timedOut
        ? `Mail delivery timed out after ${DELIVERY_TIMEOUT_MS}ms`
        : 'Mail delivery could not reach the provider',
      { cause },
    );
  }

  if (!response.ok) {
    throw new Error(`Mail delivery failed: ${response.status} ${await failureDetail(response)}`);
  }
}

/**
 * A bounded, non-throwing quote of a failed response body.
 *
 * Non-throwing because this runs on the way to reporting a failure: a body
 * read that hangs past the shared deadline, or a connection that drops
 * mid-read, must not replace "the provider rejected this" with an abort error
 * from three lines later.
 */
async function failureDetail(response: Response): Promise<string> {
  try {
    return (await response.text()).slice(0, ERROR_DETAIL_CHARS);
  } catch {
    return '(no readable body)';
  }
}

const APP_URL = process.env.APP_URL ?? 'http://localhost:5173';

export const templates = {
  verifyEmail: (token: string): Omit<Mail, 'to'> => ({
    subject: 'Verify your GPTDoc account',
    text: `Confirm your email address to finish setting up your account:

${APP_URL}/auth?mode=verify&token=${token}

This link expires in 24 hours. If you did not create an account, ignore this message.`,
  }),

  passwordReset: (token: string): Omit<Mail, 'to'> => ({
    subject: 'Reset your GPTDoc password',
    text: `Use this link to choose a new password:

${APP_URL}/auth?mode=reset&token=${token}

This link expires in 60 minutes and can be used once. If you did not request a reset, you can ignore this message — your password has not changed.`,
  }),

  magicLink: (token: string): Omit<Mail, 'to'> => ({
    subject: 'Your GPTDoc sign-in link',
    text: `Sign in with this link:

${APP_URL}/auth?mode=magic&token=${token}

It expires in 15 minutes and can be used once.`,
  }),
};
