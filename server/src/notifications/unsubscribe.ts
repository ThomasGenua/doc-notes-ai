import type { Express } from 'express';
import { withoutActor } from '../db.js';
import { limiter } from '../middleware.js';
import {
  parseUnsubscribeToken,
  verifyUnsubscribeToken,
  type UnsubscribeTokenRow,
} from './unsubscribe-token.js';

/**
 * One click, no login.
 *
 * The patient is not signed in when a reminder arrives, and asking them to
 * create a portal account in order to stop email would make the opt-out a
 * hurdle rather than a right. So the link authenticates itself with an HMAC
 * and an expiry, the patient id never appears in the URL, and the route writes
 * the opt-out on the admin pool because there is no actor.
 *
 * What it deliberately does not do: reveal whether the token belonged to a
 * real patient, name the patient or clinic, log the token, or require a second
 * click. A bad, expired or already-used token gets the same short refusal.
 */

const PAGE_STYLE =
  'font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:36rem;margin:4rem auto;padding:0 1.25rem;line-height:1.6';

function page(title: string, english: string, french: string): string {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title></head>
<body style="${PAGE_STYLE}">
<h1>${english}</h1>
<p lang="fr">${french}</p>
</body>
</html>`;
}

export function unsubscribeRoutes(app: Express): void {
  app.get('/notifications/unsubscribe', limiter(30, 60_000), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.type('html');

    const parts = parseUnsubscribeToken(req.query.token);
    if (!parts) {
      return void res
        .status(400)
        .send(
          page(
            'Email reminders',
            'This unsubscribe link is invalid or has expired.',
            'Ce lien de désabonnement est invalide ou a expiré.',
          ),
        );
    }

    try {
      const result = await withoutActor(async (tx) => {
        const { rows } = await tx.query<UnsubscribeTokenRow & { used_at: Date | null }>(
          `SELECT patient_id, channel, expires_at, used_at
             FROM public.notification_unsubscribe_tokens
            WHERE token_id = $1`,
          [parts.tokenId],
        );
        const row = rows[0];
        if (!verifyUnsubscribeToken(parts, row)) return false;

        await tx.query(
          `INSERT INTO public.notification_optouts (patient_id, channel, source)
           VALUES ($1, 'email', 'unsubscribe-link')
           ON CONFLICT (patient_id, channel) DO NOTHING`,
          [row.patient_id],
        );
        await tx.query(
          `UPDATE public.notification_unsubscribe_tokens
              SET used_at = COALESCE(used_at, now())
            WHERE token_id = $1`,
          [parts.tokenId],
        );
        return true;
      });

      if (!result) {
        return void res
          .status(400)
          .send(
            page(
              'Email reminders',
              'This unsubscribe link is invalid or has expired.',
              'Ce lien de désabonnement est invalide ou a expiré.',
            ),
          );
      }

      res.send(
        page(
          'Email reminders',
          'You will no longer receive reminder emails.',
          'Vous ne recevrez plus de courriels de rappel. Si c’était une erreur, communiquez avec votre clinique.',
        ),
      );
    } catch {
      // No token, patient id or address in this line. The fixed text is enough
      // to distinguish "the database is unreachable" from "the link was bad".
      req.log.error('could not process a notification unsubscribe');
      res
        .status(503)
        .send(
          page(
            'Email reminders',
            'The unsubscribe request could not be completed. Please try again later.',
            'La demande de désabonnement n’a pas pu être traitée. Veuillez réessayer plus tard.',
          ),
        );
    }
  });
}
