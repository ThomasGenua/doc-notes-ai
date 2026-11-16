import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { isProduction } from '../config.js';

/**
 * Sends verification and password-reset mail for the application.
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
 * send() can run inside a transaction holding a database pool connection
 * (token issuance rolls back on a failed delivery), so an unbounded call to a
 * stalled provider holds that connection — and the same small pool serves
 * sign-in. Without a bound the call waits for undici's five-minute default.
 *
 * MAIL_TIMEOUT_MS overrides it; a value that is not a positive integer is
 * ignored rather than allowed to remove the bound.
 */
export const DEFAULT_DELIVERY_TIMEOUT_MS = 10_000;

export function deliveryTimeoutMs(raw: string | undefined): number {
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_DELIVERY_TIMEOUT_MS;
}

const DELIVERY_TIMEOUT_MS = deliveryTimeoutMs(process.env.MAIL_TIMEOUT_MS);

/**
 * How much of a failed provider response may be quoted in the error, which
 * reaches the logs. A provider that echoes the rejected request would
 * otherwise put the message body (a sign-in token, an address) there.
 */
const ERROR_DETAIL_CHARS = 200;

const FROM = process.env.MAIL_FROM ?? 'GPTDoc <no-reply@gptdoc.example>';
const RESEND_KEY = process.env.RESEND_API_KEY;
const CAPTURE_DIR = process.env.MAIL_CAPTURE_DIR;

/** True only when this process can hand a message to a real delivery provider. */
export function mailDeliveryConfigured(): boolean {
  return Boolean(RESEND_KEY);
}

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

  // One budget for the whole exchange, body read included.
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

/** A bounded, non-throwing quote of a failed response body. */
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

  doctorVerificationSubmitted: (details: {
    doctorName: string;
    accountEmail: string;
    country: string;
    region: string;
    regulator: string;
    licence: string;
    specialty: string;
    practice: string;
    subscriptionStatus: string;
    verificationStatus: string;
    submittedAt: string;
  }): Omit<Mail, 'to'> => ({
    subject: `GPTDoc verification pending: ${details.doctorName || details.accountEmail}`,
    text: `A newly subscribed doctor submitted professional verification.

Doctor name: ${details.doctorName || '(not provided)'}
Account email: ${details.accountEmail}
Country: ${details.country || '(not provided)'}
Province/state/region: ${details.region || '(not provided)'}
Regulator: ${details.regulator || '(not provided)'}
Licence/registration: ${details.licence || '(not provided)'}
Specialty: ${details.specialty || '(not provided)'}
Practice/hospital: ${details.practice || '(not provided)'}
Subscription status: ${details.subscriptionStatus}
Verification status: ${details.verificationStatus}
Submitted: ${details.submittedAt}

Review in Admin:
${APP_URL}/admin/verifications

Do not reply with clinical notes or patient data.`,
  }),
  accountSuspended: (details: {
    doctorName: string;
    accountEmail: string;
    reason: string;
  }): Omit<Mail, 'to'> => ({
    subject: 'GPTDoc account suspended',
    text: `Hello ${details.doctorName || details.accountEmail},

Your GPTDoc account (${details.accountEmail}) has been suspended by a platform administrator.

Reason:
${details.reason}

You will not be able to sign in while the suspension is in effect. Please contact the GPTDoc administrator if you believe this was a mistake or need your access restored.

This message was sent automatically. Do not reply with patient or clinical information.`,
  }),
};

export const ADMIN_VERIFICATION_RECIPIENTS = [
  'segun@oodler.ca',
  'thomas@oodler.ca',
] as const;
