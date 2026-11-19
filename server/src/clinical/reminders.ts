import type { Express } from 'express';
import { authenticate, requirePaidSubscription } from '../middleware.js';
import { withActor } from '../db.js';
import {
  reminderProviderFor,
  type ReminderChannel,
  type ReminderProvider,
} from './reminder-provider.js';

/**
 * Appointment reminders: send and settings.
 *
 * The send route previously marked a reminder 'sent' and returned
 * `success: true` without dispatching anything — a "Simulated send" carried
 * over from the edge-function era. That is gone. A reminder is marked 'sent'
 * only after a provider actually accepts the message; without a configured
 * provider it is marked 'failed' (never 'sent') and the caller gets a 503.
 *
 * The settings routes persist a clinician's reminder configuration server-side
 * (physician_reminder_settings, migration 0086) so a future reminder job can
 * read them — the previous screen saved them to localStorage where no job
 * could ever see them.
 */

// Test seam, same shape as fax's setFaxProviderForTests: lets the suite install
// a fake wire and restore the real one.
let providerFor: (channel: ReminderChannel) => ReminderProvider | null = reminderProviderFor;
export function setReminderProviderForTests(
  next: ((channel: ReminderChannel) => ReminderProvider | null) | undefined,
): void {
  providerFor = next ?? reminderProviderFor;
}

const TIMING_VALUES = ['1w', '3d', '48h', '24h', '2h', '1h'] as const;
const MAX_TEMPLATE_CHARS = 10_000;

export interface ReminderSettings {
  enabled: boolean;
  sms_enabled: boolean;
  email_enabled: boolean;
  timing: string[];
  sms_template: string;
  email_subject: string;
  email_template: string;
}

type ParseResult = { ok: true; settings: ReminderSettings } | { ok: false; error: string };

function parseReminderSettings(body: unknown): ParseResult {
  const input = (body ?? {}) as Record<string, unknown>;

  const enabled = input.enabled;
  const smsEnabled = input.sms_enabled;
  const emailEnabled = input.email_enabled;
  if (typeof enabled !== 'boolean') return { ok: false, error: 'enabled must be a boolean' };
  if (typeof smsEnabled !== 'boolean') return { ok: false, error: 'sms_enabled must be a boolean' };
  if (typeof emailEnabled !== 'boolean') return { ok: false, error: 'email_enabled must be a boolean' };

  const timing = input.timing;
  if (!Array.isArray(timing) || timing.some((t) => !(TIMING_VALUES as readonly string[]).includes(t))) {
    return { ok: false, error: `timing must be a subset of ${TIMING_VALUES.join(', ')}` };
  }

  const smsTemplate = input.sms_template;
  const emailSubject = input.email_subject;
  const emailTemplate = input.email_template;
  if (typeof smsTemplate !== 'string' || smsTemplate.length > MAX_TEMPLATE_CHARS) {
    return { ok: false, error: `sms_template must be a string of at most ${MAX_TEMPLATE_CHARS} characters` };
  }
  if (typeof emailSubject !== 'string' || emailSubject.length > MAX_TEMPLATE_CHARS) {
    return { ok: false, error: `email_subject must be a string of at most ${MAX_TEMPLATE_CHARS} characters` };
  }
  if (typeof emailTemplate !== 'string' || emailTemplate.length > MAX_TEMPLATE_CHARS) {
    return { ok: false, error: `email_template must be a string of at most ${MAX_TEMPLATE_CHARS} characters` };
  }

  return {
    ok: true,
    settings: {
      enabled,
      sms_enabled: smsEnabled,
      email_enabled: emailEnabled,
      timing: [...new Set(timing)],
      sms_template: smsTemplate,
      email_subject: emailSubject,
      email_template: emailTemplate,
    },
  };
}

type Prepared =
  | { kind: 'refuse'; status: number; body: Record<string, unknown> }
  | { kind: 'send'; provider: ReminderProvider; channel: ReminderChannel; address: string; patientName: string };

export function reminderRoutes(app: Express): void {
  app.post('/clinical/send-reminder', authenticate, requirePaidSubscription, async (req, res) => {
    const { reminderId } = (req.body ?? {}) as { reminderId?: string };
    if (!reminderId) return res.status(400).json({ error: 'reminderId is required' });

    // Resolve the row, channel and address inside the actor scope, then perform
    // the send outside it: a network call must not hold a pooled connection.
    const prepared = await withActor(req.actor, async (tx): Promise<Prepared> => {
      const { rows } = await tx.query(
        `SELECT * FROM public.appointment_reminders WHERE id = $1 AND physician_id = $2`,
        [reminderId, req.actor.userId],
      );
      const reminder = rows[0];
      if (!reminder) return { kind: 'refuse', status: 404, body: { error: 'Reminder not found' } };

      const channel: ReminderChannel = reminder.channel === 'sms' ? 'sms' : 'email';
      const address: string | null = channel === 'sms' ? reminder.patient_phone : reminder.patient_email;
      if (!address) {
        await tx.query(
          `UPDATE public.appointment_reminders
              SET status = 'failed', error_message = 'No contact information available'
            WHERE id = $1`,
          [reminderId],
        );
        return { kind: 'refuse', status: 200, body: { success: false, error: 'No contact info' } };
      }

      const provider = providerFor(channel);
      if (!provider) {
        // Never 'sent': nothing left the system. 'failed' with a reason is the
        // honest state, and a clinician can see at a glance why nothing went out.
        await tx.query(
          `UPDATE public.appointment_reminders
              SET status = 'failed', error_message = $2, sent_at = NULL
            WHERE id = $1`,
          [reminderId, `No ${channel} reminder provider is configured`],
        );
        return {
          kind: 'refuse',
          status: 503,
          body: {
            success: false,
            error: `No ${channel} reminder provider is configured — the reminder was not sent`,
          },
        };
      }

      return {
        kind: 'send',
        provider,
        channel,
        address,
        patientName: reminder.patient_name ?? 'your appointment',
      };
    });

    if (prepared.kind === 'refuse') return res.status(prepared.status).json(prepared.body);

    const { provider, channel, address, patientName } = prepared;
    const result = await provider.send({
      channel,
      to: address,
      subject: 'Appointment reminder',
      text: `Appointment reminder for ${patientName}.`,
    });

    if (!result.ok) {
      await withActor(req.actor, (tx) =>
        tx.query(
          `UPDATE public.appointment_reminders
              SET status = 'failed', error_message = $2
            WHERE id = $1`,
          [reminderId, result.error ?? 'Reminder send failed'],
        ),
      );
      return res.status(502).json({ success: false, error: result.error ?? 'Reminder send failed' });
    }

    // Only now is the row 'sent' — after the provider accepted the message.
    await withActor(req.actor, (tx) =>
      tx.query(
        `UPDATE public.appointment_reminders
            SET status = 'sent', sent_at = now(), error_message = NULL
          WHERE id = $1`,
        [reminderId],
      ),
    );
    req.log.info({ reminderId, channel }, 'Reminder sent');
    return res.json({ success: true });
  });

  app.get('/clinical/reminder-settings', authenticate, async (req, res) => {
    const { rows } = await withActor(req.actor, (tx) =>
      tx.query(`SELECT * FROM public.physician_reminder_settings WHERE physician_id = $1`, [
        req.actor.userId,
      ]),
    );
    return res.json(rows[0] ?? null);
  });

  app.post('/clinical/reminder-settings', authenticate, async (req, res) => {
    const parsed = parseReminderSettings(req.body);
    if (!parsed.ok) return res.status(400).json({ error: parsed.error });
    const s = parsed.settings;

    const { rows } = await withActor(req.actor, (tx) =>
      tx.query(
        `INSERT INTO public.physician_reminder_settings
            (physician_id, enabled, sms_enabled, email_enabled, timing,
             sms_template, email_subject, email_template, updated_at)
         VALUES ($1, $2, $3, $4, $5::text[], $6, $7, $8, now())
         ON CONFLICT (physician_id) DO UPDATE SET
            enabled = EXCLUDED.enabled,
            sms_enabled = EXCLUDED.sms_enabled,
            email_enabled = EXCLUDED.email_enabled,
            timing = EXCLUDED.timing,
            sms_template = EXCLUDED.sms_template,
            email_subject = EXCLUDED.email_subject,
            email_template = EXCLUDED.email_template,
            updated_at = now()
         RETURNING *`,
        [
          req.actor.userId,
          s.enabled,
          s.sms_enabled,
          s.email_enabled,
          s.timing,
          s.sms_template,
          s.email_subject,
          s.email_template,
        ],
      ),
    );
    return res.json(rows[0] ?? null);
  });
}
