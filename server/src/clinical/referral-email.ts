import { practiceCodingJurisdiction } from '../ai/practiceJurisdiction.js';
import { Router, type Express } from 'express';
import { authenticate, limiter, requirePaidSubscription } from '../middleware.js';
import { mailDeliveryConfigured, sendClinicalMail } from '../email/mailer.js';

const MAX_LETTER_LENGTH = 50_000;

/**
 * Emails an editable referral draft to the authenticated doctor's own address.
 * The recipient is taken from the verified session and cannot be overridden by
 * the browser.
 */
export function referralEmailRoutes(app: Express): void {
  const router = Router();

  router.post(
    '/clinical/referral-letter/email',
    authenticate,
    requirePaidSubscription,
    limiter(10, 60_000),
    async (request, response) => {
      const letter = String((request.body as { letter?: string })?.letter || '').trim();
      if (!letter) {
        return void response.status(400).json({ error: 'Referral letter content is required' });
      }
      if (letter.length > MAX_LETTER_LENGTH) {
        return void response.status(413).json({ error: 'Referral letter is too long to email' });
      }
      if (!mailDeliveryConfigured()) {
        return void response.status(503).json({
          error: 'Email delivery is not configured on this server. Download the letter instead.',
        });
      }

      const country = await practiceCodingJurisdiction(request.actor);
      if (country === 'US') return void response.status(503).json({error:'Clinical email is unavailable for US practices.'});
      try {
        await sendClinicalMail({
          to: request.actor.email,
          subject: 'Your GPTDoc referral letter',
          text: [
            letter,
            '',
            'This message contains clinical documentation.',
            'Do not reply to this automated message with patient data.',
          ].join('\n'),
        }, country);
        return void response.json({ ok: true, sentTo: request.actor.email });
      } catch (error) {
        request.log?.error({ err: error }, 'referral letter email failed');
        return void response.status(502).json({ error: 'Could not send the referral letter email' });
      }
    },
  );

  app.use(router);
}
