import type { CodingJurisdiction } from '../ai/codingJurisdiction.js';
import { z } from 'zod';
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { config, isProduction } from '../config.js';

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

const FROM = config.MAIL_FROM ?? 'GPTDoc <no-reply@gptdoc.example>';
const RESEND_KEY = process.env.RESEND_API_KEY;
const CAPTURE_DIR = process.env.MAIL_CAPTURE_DIR;

export const ADMIN_VERIFICATION_RECIPIENTS = config.ADMIN_VERIFICATION_RECIPIENTS;

/** Console-only development output is not delivery; production capture is not delivery either. */
export function mailDeliveryConfigured(): boolean {
  return Boolean(RESEND_KEY?.trim() || (!isProduction && CAPTURE_DIR?.trim()));
}

/**
 * What the provider said about a delivery.
 *
 * The reminder job needs the provider's message id for its audit log, so that
 * "we sent one" can be reconciled against "Resend accepted one". Existing
 * callers ignored the return value when this was Promise<void>; widening it
 * to an object keeps them compiling and gives the log something real to hold.
 */
export interface SendResult {
  /** Resend's message id, when the provider returned one. */
  id: string | null;
}

// Free-form bodies, subjects and even patient recipient addresses are restricted.
export async function sendClinicalMail(mail: Mail, country: CodingJurisdiction): Promise<SendResult> {
  if (country !== 'CA' && country !== 'GB') throw new Error('Clinical email is unavailable for US practices.');
  return deliver(mail);
}

async function deliver(mail: Mail): Promise<SendResult> {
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
      // One line per field: a newline in the recipient or subject would start
      // what looks like a new console record in the developer preview.
      const oneLine = (value: unknown) => String(value).replace(/[\r\n]+/g, ' ');
      console.info(`\n--- mail (dev) ---\nTo: ${oneLine(mail.to)}\nSubject: ${oneLine(mail.subject)}\n\n${oneLine(mail.text)}\n---\n`);
    }
    return { id: null };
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

  // The provider's id is the only part of a successful response worth keeping.
  // A body that cannot be parsed is not a failed delivery — the message was
  // accepted — so this stays non-throwing and returns null rather than turning
  // a sent reminder into a retry that sends it twice.
  const accepted = (await response.json().catch(() => null)) as { id?: unknown } | null;
  return { id: typeof accepted?.id === 'string' ? accepted.id : null };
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

const APP_URL = config.APP_URL ?? 'http://localhost:5173';

/**
 * Each message in English, then in French, as Canadian services commonly write
 * them.
 *
 * The server does not know which language a clinician reads when it sends
 * these — a verification or reset is asked for before anyone is signed in — so
 * it sends both rather than guess. They were English only, the first thing a
 * clinician who had signed up in French received. The link is in each half so
 * neither reader has to look for it in the other language. The French is an
 * implementation draft, like the interface's (docs/multilingual-interface.md).
 */
function bilingual(english: string, french: string): string {
  return `(Le français suit.)\n\n${english}\n\n—\n\n${french}`;
}

export const templates = {
  doctorVerificationSubmitted: (submission: {
    doctorName?: string; accountEmail: string; country?: string; region?: string;
    regulator?: string; licence?: string; specialty?: string; practice?: string;
    subscriptionStatus?: string; verificationStatus?: string; submittedAt: string;
  }): Omit<Mail, 'to'> => ({
    subject: 'GPTDoc verification submitted / Vérification soumise',
    // Review credentials inside the authenticated portal, not in a forwarded email.
    text: bilingual(
      `A clinician submitted professional credentials for review.\nAccount: ${submission.accountEmail}\nSubmitted: ${submission.submittedAt}\n\nReview in the administrator portal: ${APP_URL.replace(/\/$/, '')}/admin\nSubmission is not verification or approval.`,
      `Un clinicien a soumis ses titres professionnels pour examen.\nCompte : ${submission.accountEmail}\nSoumis le : ${submission.submittedAt}\n\nExaminez la demande dans le portail administrateur : ${APP_URL.replace(/\/$/, '')}/admin\nLa soumission ne constitue ni une vérification ni une approbation.`,
    ),
  }),
  accountSuspended: (account: { doctorName: string; accountEmail: string; reason: string }): Omit<Mail, 'to'> => ({
    subject: 'GPTDoc account suspended / Compte GPTDoc suspendu',
    text: bilingual(
      `Access to your GPTDoc account (${account.accountEmail}) has been suspended.\nReason: ${account.reason}\n\nContact your platform administrator if you believe this is an error.`,
      `L’accès à votre compte GPTDoc (${account.accountEmail}) a été suspendu.\nMotif : ${account.reason}\n\nContactez l’administrateur de la plateforme si vous pensez qu’il s’agit d’une erreur.`,
    ),
  }),
  // To the clinician a clinic was handed to. The clinic is not named: its name
  // is whatever somebody typed, and this goes out under ours.
  clinicOwner: (): Omit<Mail, 'to'> => {
    const app = APP_URL.replace(/\/$/, '');
    return {
      subject: 'You are now the owner of your clinic on GPTDoc / Vous êtes maintenant propriétaire de votre clinique sur GPTDoc',
      text: bilingual(
        `The owner of your clinic on GPTDoc has made you its owner.

You can now change its plan and seats, and who is in it, on the Subscription screen:

${app}/app

If the clinic has a plan, it is still charged to the previous owner’s card. Put in your own under Manage clinic billing.

If you did not expect this, talk to the previous owner, or write to us: ${app}/contact`,
        `Le propriétaire de votre clinique sur GPTDoc vous en a désigné propriétaire.

Vous pouvez maintenant modifier son forfait, ses places et ses membres à l’écran Abonnement :

${app}/app

Si la clinique a un forfait, il est encore facturé à la carte de l’ancien propriétaire. Inscrivez la vôtre dans Gérer la facturation de la clinique.

Si vous ne vous y attendiez pas, parlez-en à l’ancien propriétaire ou écrivez-nous : ${app}/contact`,
      ),
    };
  },
  verifyEmail: (token: string): Omit<Mail, 'to'> => {
    const link = `${APP_URL}/auth?mode=verify&token=${token}`;
    return {
      subject: 'Verify your GPTDoc account / Vérifiez votre compte GPTDoc',
      text: bilingual(
        `Confirm your email address to finish setting up your account:

${link}

This link expires in 24 hours. If you did not create an account, ignore this message.`,
        `Confirmez votre adresse courriel pour terminer la création de votre compte :

${link}

Ce lien expire dans 24 heures. Si vous n’avez pas créé de compte, ignorez ce message.`,
      ),
    };
  },

  // To an address that has an account, when somebody signs up with it again.
  // The sign-up page cannot say so without telling anyone who asks which
  // clinicians are here.
  accountExists: (): Omit<Mail, 'to'> => {
    const link = `${APP_URL.replace(/\/$/, '')}/auth`;
    return {
      subject: 'You already have a GPTDoc account / Vous avez déjà un compte GPTDoc',
      text: bilingual(
        `Someone, probably you, signed up for GPTDoc with this address. It already has an account, so nothing new was created and nothing has changed.

Sign in here:

${link}

If you joined with Google, use the Google button on that page. If you have forgotten your password, choose “Forgot password?”.

If this was not you, you can ignore this message.`,
        `Quelqu’un, probablement vous, s’est inscrit à GPTDoc avec cette adresse. Elle a déjà un compte : rien n’a été créé et rien n’a changé.

Connectez-vous ici :

${link}

Si vous vous êtes inscrit avec Google, utilisez le bouton Google de cette page. Si vous avez oublié votre mot de passe, choisissez « Mot de passe oublié ? ».

Si ce n’était pas vous, vous pouvez ignorer ce message.`,
      ),
    };
  },

  // To an address signed up twice, with different passwords, before anyone
  // confirmed it. See signedUpAgain() in auth/registration.ts.
  finishSignUp: (token: string): Omit<Mail, 'to'> => {
    const link = `${APP_URL}/auth?mode=reset&token=${token}`;
    return {
      subject: 'Finish setting up your GPTDoc account / Terminez la création de votre compte GPTDoc',
      text: bilingual(
        `Choose a password to finish setting up your account:

${link}

This address was signed up more than once, with different passwords, so neither was kept. This link confirms your address and lets you choose one. It expires in 24 hours and can be used once.

If you did not create an account, ignore this message.`,
        `Choisissez un mot de passe pour terminer la création de votre compte :

${link}

Cette adresse a été inscrite plus d’une fois, avec des mots de passe différents, et aucun n’a été conservé. Ce lien confirme votre adresse et vous permet d’en choisir un. Il expire dans 24 heures et ne peut servir qu’une fois.

Si vous n’avez pas créé de compte, ignorez ce message.`,
      ),
    };
  },

  passwordReset: (token: string): Omit<Mail, 'to'> => {
    const link = `${APP_URL}/auth?mode=reset&token=${token}`;
    return {
      subject: 'Reset your GPTDoc password / Réinitialisez votre mot de passe GPTDoc',
      text: bilingual(
        `Use this link to choose a new password:

${link}

This link expires in 60 minutes and can be used once. If you did not request a reset, you can ignore this message — your password has not changed.`,
        `Utilisez ce lien pour choisir un nouveau mot de passe :

${link}

Ce lien expire dans 60 minutes et ne peut servir qu’une fois. Si vous n’avez pas demandé de réinitialisation, vous pouvez ignorer ce message : votre mot de passe n’a pas changé.`,
      ),
    };
  },

  magicLink: (token: string): Omit<Mail, 'to'> => {
    const link = `${APP_URL}/auth?mode=magic&token=${token}`;
    return {
      subject: 'Your GPTDoc sign-in link / Votre lien de connexion GPTDoc',
      text: bilingual(
        `Sign in with this link:

${link}

It expires in 15 minutes and can be used once.`,
        `Connectez-vous avec ce lien :

${link}

Il expire dans 15 minutes et ne peut servir qu’une fois.`,
      ),
    };
  },
};

type AccountNotice =
  | {kind: 'verifyEmail' | 'passwordReset' | 'magicLink' | 'finishSignUp'; token: string}
  | {kind: 'clinicOwner' | 'accountExists'}
  | {kind: 'doctorVerificationSubmitted'; accountEmail: string; submittedAt: string}
  | {kind: 'accountSuspended'; accountEmail: string; reason: string; country: CodingJurisdiction};

export function accountMail(to: string, notice: AccountNotice): Mail {
  if (!z.email().safeParse(to).success) throw new Error('Invalid account email address.');
  switch (notice.kind) {
    case 'verifyEmail':
    case 'magicLink':
    case 'passwordReset':
    case 'finishSignUp':
      if (!/^[A-Za-z0-9_-]{43}$/.test(notice.token)) throw new Error('Invalid account token.');
      return {to, ...templates[notice.kind](notice.token)};
    case 'clinicOwner':
    case 'accountExists':
      return {to, ...templates[notice.kind]()};
    case 'doctorVerificationSubmitted':
      if (!z.email().safeParse(notice.accountEmail).success || !z.iso.datetime().safeParse(notice.submittedAt).success)
        throw new Error('Invalid verification notice.');
      return {to, ...templates.doctorVerificationSubmitted(notice)};
    case 'accountSuspended':
      // Use only the verified account recipient. The admin's free-text reason stays in the portal.
      return {to, ...templates.accountSuspended({accountEmail:to, doctorName:'',
        reason:notice.country === 'CA' || notice.country === 'GB' ? notice.reason : 'Contact your platform administrator.'})};
    default: throw new Error('Unsupported account notification.');
  }
}

export function sendAccountMail(to: string, notice: AccountNotice) {
  return deliver(accountMail(to, notice));
}
