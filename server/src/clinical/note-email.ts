import { practiceCodingJurisdiction } from '../ai/practiceJurisdiction.js';
import { Router, type Express } from 'express';
import { authenticate, limiter, requirePaidSubscription } from '../middleware.js';
import { withActor } from '../db.js';
import { sendClinicalMail } from '../email/mailer.js';

/**
 * A linear check for a deliverable-looking address. The regular expression this
 * replaces put two quantifiers on both sides of an optional '.', which lets a
 * hostile string backtrack quadratically; one '@', a dot-separated domain, no
 * whitespace and a bounded length is the whole rule and runs in linear time.
 */
function validRecipientEmail(value: string): boolean {
  if (!value || value.length > 254 || /\s/.test(value)) return false;
  const at = value.indexOf('@');
  if (at < 1 || at !== value.lastIndexOf('@')) return false;
  const domain = value.slice(at + 1);
  return domain.length >= 3 && domain.includes('.') && !domain.startsWith('.')
    && !domain.endsWith('.') && !domain.includes('..');
}

/**
 * Sends a physician-owned clinical note to an explicitly supplied address via Resend.
 * Ownership is verified server-side; the client cannot email another doctor's note.
 */
export function noteEmailRoutes(app: Express): void {
  const router = Router();

  router.post(
    '/clinical/notes/:noteId/email',
    authenticate,
    requirePaidSubscription,
    limiter(10, 60_000),
    async (request, response) => {
      const noteId = String(request.params.noteId || '');
      const to = String((request.body as { to?: string })?.to || '').trim().toLowerCase();
      if (!noteId) {
        return void response.status(400).json({ error: 'Note id is required' });
      }
      if (!validRecipientEmail(to)) {
        return void response.status(400).json({ error: 'A valid recipient email is required' });
      }

      const country = await practiceCodingJurisdiction(request.actor);
      if (country === 'US') return void response.status(503).json({error:'Clinical email is unavailable for US practices.'});
      try {
        const note = await withActor(request.actor, async (tx) => {
          const result = await tx.query(
            `SELECT id, patient_name, chief_complaint, notes, diagnosis, treatment_plan,
                    transcript, status, updated_at, physician_id
             FROM public.patient_notes
             WHERE id = $1 AND physician_id = $2
             LIMIT 1`,
            [noteId, request.actor.userId],
          );
          return result.rows[0] ?? null;
        });

        if (!note) {
          return void response.status(404).json({ error: 'Note not found' });
        }

        const updated = note.updated_at
          ? new Date(note.updated_at).toISOString().replace('T', ' ').slice(0, 16)
          : '';
        const subject = `GPTDoc clinical note${updated ? ` — ${updated}` : ''}`;
        const text = [
          'GPTDoc clinical documentation',
          '',
          `Status: ${note.status || 'draft'}`,
          updated ? `Updated: ${updated}` : '',
          note.chief_complaint ? `Chief complaint: ${note.chief_complaint}` : '',
          '',
          'Clinical note',
          '-------------',
          String(note.notes || '(empty)'),
          '',
          note.diagnosis
            ? `Suggested ICD-10 / diagnosis (AI suggested — review before use):\n${note.diagnosis}`
            : '',
          note.treatment_plan ? `\nPlan notes:\n${note.treatment_plan}` : '',
          '',
          'This message contains clinical documentation. Send only to an authorized recipient.',
          'Do not reply to this automated message with patient data.',
        ]
          .filter((line) => line !== '')
          .join('\n');

        await sendClinicalMail({ to, subject, text }, country);
        return void response.json({ ok: true });
      } catch (error) {
        request.log?.error({ err: error }, 'note email failed');
        return void response.status(502).json({ error: 'Could not send the clinical note email' });
      }
    },
  );

  app.use(router);
}