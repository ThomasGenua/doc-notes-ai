import type { FastifyInstance } from 'fastify';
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
export async function reminderRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', app.authenticate);

  app.post('/clinical/send-reminder', async (request, reply) => {
    const { reminderId } = (request.body ?? {}) as { reminderId?: string };
    if (!reminderId) return reply.status(400).send({ error: 'reminderId is required' });

    const result = await withActor(request.actor, async (tx) => {
      const { rows } = await tx.query(
        `SELECT * FROM public.appointment_reminders WHERE id = $1 AND physician_id = $2`,
        [reminderId, request.actor.userId],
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

      request.log.info(`Reminder sent to ${reminder.patient_name} via ${reminder.channel}`);
      return { status: 200 as const, body: { success: true } };
    });

    return reply.status(result.status).send(result.body);
  });
}
