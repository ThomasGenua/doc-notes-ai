import { diagnosisHeading } from '../ohip/note-label.js';
import { Router, type Express } from 'express';
import { authenticate, limiter, requirePaidSubscription } from '../middleware.js';
import { requireAccountCapability } from '../authz/accountCapabilities.js';
import { withActor } from '../db.js';
import { send } from '../email/mailer.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
    requireAccountCapability('documentation'),
    limiter(10, 60_000),
    async (request, response) => {
      const noteId = String(request.params.noteId || '');
      const to = String((request.body as { to?: string })?.to || '').trim().toLowerCase();
      if (!noteId) {
        return void response.status(400).json({ error: 'Note id is required' });
      }
      if (!EMAIL_RE.test(to)) {
        return void response.status(400).json({ error: 'A valid recipient email is required' });
      }

      try {
        const note = await withActor(request.actor, async (tx) => {
          const result = await tx.query(
            `SELECT chief_complaint, notes, diagnosis, treatment_plan, status, updated_at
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
          diagnosisHeading(note.notes, 'Clinical note'),
          '-------------',
          String(note.notes || '(empty)'),
          '',
          note.diagnosis
            ? `${diagnosisHeading(note.diagnosis)}:\n${note.diagnosis}`
            : '',
          note.treatment_plan ? `\nPlan notes:\n${note.treatment_plan}` : '',
          '',
          'This message contains clinical documentation. Send only to an authorized recipient.',
          'Do not reply to this automated message with patient data.',
        ]
          .filter((line) => line !== '')
          .join('\n');

        await send({ to, subject, text });
        return void response.json({ ok: true });
      } catch {
        request.log?.error('note email failed');
        return void response.status(502).json({ error: 'Could not send the clinical note email' });
      }
    },
  );

  app.use(router);
}