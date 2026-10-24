import { createHash } from 'node:crypto';
import type { Express } from 'express';
import { authenticate } from '../middleware.js';
import { withActor } from '../db.js';
import { config } from '../config.js';
import { normalizeFaxNumber, providerFromEnv, type FaxProvider } from './provider.js';

/**
 * Sending a fax is a PHI disclosure: the document names a patient and leaves
 * for a machine this system does not control. The order of operations is the
 * same one server/src/ai enforces for the gateway, and it is load-bearing:
 *
 *   1. The job row is written (queued) so the attempt exists even if the
 *      process dies mid-send.
 *   2. The disclosure is recorded in the audit log. If that write fails, the
 *      send is refused — an unrecorded disclosure is the incident the audit
 *      trail exists to rule out.
 *   3. Only then does the provider see the document.
 *
 * No configured provider ⇒ the job stays queued and the response is 503.
 * The row is deliberately kept: a clinic that configures a provider tomorrow
 * can see what waited, and a screen can never claim "sent" for it today.
 */

const MAX_CONTENT_CHARS = 100_000;

// Resolved once per process, like the AI gateway. A restart picks up new
// credentials; nothing hot-swaps mid-request.
let provider: FaxProvider | null | undefined;

function faxProvider(): FaxProvider | null {
  if (provider === undefined) provider = providerFromEnv(config);
  return provider;
}

/** Test seam: lets the suite install a fake wire and restore the real one. */
export function setFaxProviderForTests(next: FaxProvider | null | undefined): void {
  provider = next;
}

export function faxRoutes(app: Express): void {
  app.post('/fax/send', authenticate, async (req, res, next) => {
    try {
      const body = (req.body ?? {}) as {
        recipientName?: string;
        recipientFax?: string;
        subject?: string;
        contentText?: string;
        patientId?: string | null;
        documentKind?: string;
        referralId?: string | null;
      };

      const recipientName = (body.recipientName ?? '').trim();
      const subject = (body.subject ?? '').trim();
      const contentText = body.contentText ?? '';
      const documentKind = body.documentKind ?? 'other';
      const recipientFax = normalizeFaxNumber(body.recipientFax ?? '');

      if (!recipientName) return void res.status(400).json({ error: 'recipientName is required' });
      if (!recipientFax) {
        return void res.status(400).json({ error: 'recipientFax must be a 10-digit number' });
      }
      if (!subject) return void res.status(400).json({ error: 'subject is required' });
      if (!contentText.trim()) return void res.status(400).json({ error: 'contentText is required' });
      if (contentText.length > MAX_CONTENT_CHARS) {
        return void res.status(400).json({ error: 'Document too large to fax' });
      }
      if (!['referral', 'prescription', 'letter', 'other'].includes(documentKind)) {
        return void res.status(400).json({ error: 'documentKind is not recognized' });
      }

      const bodySha256 = createHash('sha256').update(contentText, 'utf8').digest('hex');
      const pageEstimate = Math.max(1, Math.ceil(contentText.length / 3000));
      const referralId = typeof body.referralId === 'string' && /^[0-9a-f-]{36}$/i.test(body.referralId) ? body.referralId : null;
      if (body.referralId != null && body.referralId !== '' && !referralId) {
        return void res.status(400).json({ error: 'Invalid referral reference' });
      }

      // Step 1: the job exists before anything leaves.
      const jobId = await withActor(req.actor, async (tx) => {
        // A patient id names who this disclosure is about, in the job row and
        // in the audit log. It has to be one of this physician's, or the audit
        // trail can be made to say a fax went out about a patient it did not.
        if (body.patientId) {
          const owned = await tx.query(
            `SELECT id FROM public.patients
              WHERE id::text = $1 AND physician_id = $2 AND archived_at IS NULL`,
            [String(body.patientId), req.actor.userId],
          );
          if (!owned.rowCount) return null;
        }
        if (referralId) {
          const linked = await tx.query(
            `SELECT id FROM public.referrals WHERE id=$1 AND physician_id=$2 AND ($3::uuid IS NULL OR patient_id=$3)`,
            [referralId, req.actor.userId, body.patientId ?? null],
          );
          if (!linked.rowCount) return null;
        }
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO public.fax_jobs
             (physician_id, patient_id, recipient_name, recipient_fax, document_kind,
              subject, body_sha256, page_estimate, status, referral_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'queued', $9)
           RETURNING id`,
          [
            req.actor.userId,
            body.patientId ?? null,
            recipientName,
            recipientFax,
            documentKind,
            subject,
            bodySha256,
            pageEstimate,
            referralId,
          ],
        );
        if (referralId) {
          await tx.query(
            `INSERT INTO public.referral_events (referral_id, physician_id, patient_id, kind, manual, detail, idempotency_key)
             VALUES ($1,$2,$3,'transmission_attempted',false,$4::jsonb,$5)`,
            [referralId, req.actor.userId, body.patientId ?? null, JSON.stringify({ fax_job_id: rows[0]!.id, outcome: 'queued' }), `${rows[0]!.id}:queued`],
          );
        }
        return rows[0]!.id;
      });
      if (!jobId) {
        return void res.status(403).json({ error: 'Patient is not available in your active charts' });
      }

      const wire = faxProvider();
      if (!wire) {
        return void res.status(503).json({
          error:
            'No fax provider is configured. The document is queued, not sent — set FAX_PROVIDER and its credentials to enable sending.',
          jobId,
          status: 'queued',
        });
      }

      // Step 2: the disclosure, before the document leaves. Refusal on
      // failure is the guarantee, not an error path.
      try {
        await withActor(req.actor, async (tx) => {
          await tx.query(`SELECT public.log_phi_disclosure($1, $2, $3, $4)`, [
            req.actor.userId,
            body.patientId ?? null,
            `fax:${documentKind}`,
            JSON.stringify({
              provider: wire.name,
              recipient_fax: recipientFax,
              body_sha256: bodySha256,
              content_chars: contentText.length,
            }),
          ]);
        });
      } catch (err) {
        req.log?.error({ err }, 'fax: disclosure audit failed, refusing to send');
        return void res
          .status(500)
          .json({ error: 'Unable to record disclosure; fax refused', jobId, status: 'queued' });
      }

      await withActor(req.actor, (tx) =>
        tx.query(`UPDATE public.fax_jobs SET status = 'sending' WHERE id = $1`, [jobId]),
      );

      // Step 3: the wire.
      const senderName = req.actor.email;
      const result = await wire.send({
        recipientName,
        recipientFax,
        subject,
        contentText,
        senderName,
      });

      if (!result.ok) {
        await withActor(req.actor, (tx) =>
          tx.query(
            `UPDATE public.fax_jobs
                SET status = 'failed', failure_detail = $2
              WHERE id = $1`,
            [jobId, result.error ?? 'send failed'],
          ),
        );
        return void res.status(502).json({ error: result.error ?? 'Fax failed', jobId, status: 'failed' });
      }

      await withActor(req.actor, async (tx) => {
        await tx.query(
          `UPDATE public.fax_jobs
              SET status = 'sent', provider_job_id = $2
            WHERE id = $1`,
          [jobId, result.providerJobId ?? null],
        );
        if (referralId) {
          await tx.query(`UPDATE public.referrals SET provider_confirmed_at=COALESCE(provider_confirmed_at, now()) WHERE id=$1 AND physician_id=$2`, [referralId, req.actor.userId]);
          await tx.query(
            `INSERT INTO public.referral_events (referral_id, physician_id, patient_id, kind, manual, detail, idempotency_key)
             VALUES ($1,$2,$3,'provider_confirmed',false,$4::jsonb,$5)
             ON CONFLICT (referral_id, idempotency_key) DO NOTHING`,
            [referralId, req.actor.userId, body.patientId ?? null, JSON.stringify({ fax_job_id: jobId }), `${jobId}:confirmed`],
          );
        }
      });
      res.json({ ok: true, jobId, status: 'sent', providerJobId: result.providerJobId ?? null });
    } catch (err) {
      next(err);
    }
  });
}
