import type { Express } from 'express';
import { z } from 'zod';
import { authenticate, limiter, requirePaidSubscription } from '../middleware.js';
import { runReminderNudges } from '../notifications/job.js';

// Only an eligible, opted-in appointment selected by the authenticated clinician.
// A client-created reminder cannot override the chart email or choose a different patient.
export function reminderRoutes(app: Express) {
  app.post(
    '/clinical/send-reminder',
    authenticate,
    requirePaidSubscription,
    limiter(12, 60000),
    async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const b = z.object({ reminderId: z.uuid() }).strict().safeParse(req.body);
      if (!b.success) return res.status(400).json({ error: 'Choose an appointment reminder.' });
      const result = await runReminderNudges({
        manual: { physician: req.actor.userId, reminder: b.data.reminderId },
      });
      return res.json({
        success: result.sent === 1,
        status: result.sent ? 'accepted' : result.failed ? 'unconfirmed' : 'ineligible',
      });
    },
  );
}
