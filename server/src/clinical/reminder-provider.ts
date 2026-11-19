import { send as sendMail } from '../email/mailer.js';

/**
 * Outbound appointment reminders, behind an adapter.
 *
 * Same fail-closed design as fax/provider.ts: with no provider configured for
 * a channel there is no adapter, the reminder row is marked failed (never
 * 'sent'), and the caller gets a 503. An unsent reminder must never be
 * recorded as sent because a person clicked Send.
 *
 * Email is served by the existing Resend mailer, and only counts as configured
 * when a real `RESEND_API_KEY` is present — the mailer's development console
 * output and capture-directory fallback are diagnostics, not delivery, and a
 * reminder "sent" to the console is the same lie this module exists to remove.
 *
 * SMS has no provider wired anywhere yet. That is deliberate: returning an
 * adapter here would fabricate a send. The slot exists so a real SMS provider
 * (Twilio, etc.) can be added without touching the route.
 */

export type ReminderChannel = 'email' | 'sms';

export interface ReminderMessage {
  channel: ReminderChannel;
  to: string;
  subject: string;
  text: string;
}

export interface ReminderSendResult {
  ok: boolean;
  /** Provider's job identifier when accepted. */
  providerJobId?: string;
  /** Human-readable failure when not. */
  error?: string;
}

export interface ReminderProvider {
  readonly name: string;
  send(message: ReminderMessage): Promise<ReminderSendResult>;
}

const resendProvider: ReminderProvider = {
  name: 'resend',
  async send(message: ReminderMessage): Promise<ReminderSendResult> {
    try {
      // sendMail throws on a failed or unconfigured delivery; it never reports
      // success without the provider accepting the message.
      await sendMail({ to: message.to, subject: message.subject, text: message.text });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Email delivery failed' };
    }
  },
};

/**
 * The configured provider for a channel, or null — and null must stay
 * meaningful: the route treats it as "mark failed and answer 503", never as
 * permission to pretend the reminder left.
 */
export function reminderProviderFor(channel: ReminderChannel): ReminderProvider | null {
  if (channel === 'email' && process.env.RESEND_API_KEY?.trim()) {
    return resendProvider;
  }
  // No SMS provider is wired. Returning null is the honest state, not a gap:
  // a provider that reported `ok: true` without dialling would be worse.
  return null;
}
