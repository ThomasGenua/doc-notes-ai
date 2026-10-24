import type { Express } from 'express';
import { authenticate, requirePaidSubscription } from '../middleware.js';
import { withActor } from '../db.js';

/**
 * Ported from send-reminder/index.ts, including the fix from the security
 * review: the original used the service-role key to fetch and mutate
 * appointment_reminders by an unauthenticated, attacker-supplied reminderId,
 * bypassing RLS entirely. Here the query runs inside withActor(), scoped by
 * authz/policies.ts's ownedByPhysician rule for appointment_reminders (an
 * explicit physician_id filter is added as well, matching the app's
 * never-trust-scope-alone pattern used elsewhere).
 *
 * "Simulated" send is carried over unchanged from the original — it marks the
 * reminder sent without actually dispatching email/SMS. Wiring a real
 * provider (e.g. Postmark, Twilio) is a separate piece of work; this route
 * does not claim otherwise.
 */
export function reminderRoutes(app: Express): void {
  app.post('/clinical/send-reminder', authenticate, requirePaidSubscription, async (req, res) => {
    const { reminderId } = (req.body ?? {}) as { reminderId?: string };
    if (!reminderId) return res.status(400).json({ error: 'reminderId is required' });

    const result = await withActor(req.actor, async (tx) => {
      const { rows } = await tx.query(
        `SELECT * FROM public.appointment_reminders WHERE id = $1 AND physician_id = $2`,
        [reminderId, req.actor.userId],
      );
      const reminder = rows[0];
      if (!reminder) return { status: 404 as const, body: { error: 'Reminder not found' } };

      const hasContact = reminder.patient_email || reminder.patient_phone;
      if (!hasContact) {
        await tx.query(
          `UPDATE public.appointment_reminders
              SET status = 'failed', error_message = 'No contact information available'
            WHERE id = $1`,
          [reminderId],
        );
        return { status: 200 as const, body: { success: false, error: 'No contact info' } };
      }

      await tx.query(
        `UPDATE public.appointment_reminders
            SET status = 'sent', sent_at = now(), error_message = NULL
          WHERE id = $1`,
        [reminderId],
      );

      // The reminder id, not the patient's name — this line is a log entry.
      req.log.info({ reminderId, channel: reminder.channel }, 'Reminder sent');
      return { status: 200 as const, body: { success: true } };
    });

    return res.status(result.status).json(result.body);
  });
}
