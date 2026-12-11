import { requireAccountCapability } from '../authz/accountCapabilities.js';
import type { Express } from 'express';
import { authenticate, requirePaidSubscription } from '../middleware.js';
import { withActor } from '../db.js';
import { configuredProviders } from '../ai/providers.js';
import { triageMessage } from './ai-drafts.js';

/**
 * On-demand triage of a physician's own untriaged portal messages, ported from
 * triage-message/index.ts. cron/routes.ts runs the same classification as a
 * scheduled job across all practices; this is the user-invoked equivalent for
 * one physician's inbox, and both share the physician_id + sender_type +
 * triaged_at IS NULL selection.
 *
 * Each message is processed in its OWN withActor() transaction rather than one
 * shared transaction for the whole batch. A single failed statement aborts the
 * rest of a Postgres transaction — every later statement in it errors with
 * "current transaction is aborted" until ROLLBACK, and committing an aborted
 * transaction silently rolls it back instead of raising, discarding every
 * message this loop had already triaged successfully. Per-message
 * transactions make each one durable independently, and mean a slow AI
 * gateway response for one message doesn't hold a database connection open
 * for the whole batch.
 */
export function triageMessageRoutes(app: Express): void {
  app.post('/clinical/triage-messages', authenticate, requireAccountCapability('clinical'), requirePaidSubscription, async (req, res) => {
    const { messageIds } = (req.body ?? {}) as { messageIds?: string[] };
    if (!configuredProviders().length) return res.status(503).json({ error: 'AI service is not configured' });

    const messages = await withActor(req.actor, (tx) =>
      Array.isArray(messageIds) && messageIds.length > 0
        ? tx
            .query(
              `SELECT id, subject, content, patient_id FROM public.portal_messages
                WHERE physician_id = $1 AND sender_type = 'patient' AND triaged_at IS NULL
                  AND id = ANY($2)`,
              [req.actor.userId, messageIds],
            )
            .then((r) => r.rows)
        : tx
            .query(
              `SELECT id, subject, content, patient_id FROM public.portal_messages
                WHERE physician_id = $1 AND sender_type = 'patient' AND triaged_at IS NULL
                LIMIT 20`,
              [req.actor.userId],
            )
            .then((r) => r.rows),
    );

    let processed = 0;

    for (const m of messages) {
      try {
        const parsed = await triageMessage(m.subject, m.content, {
          log: req.log,
          beforeSend: provider => withActor(req.actor, tx => tx.query(
            'SELECT public.log_phi_disclosure($1, $2, $3, $4)',
            [req.actor.userId, m.patient_id, 'ai:triage-message', JSON.stringify({ provider })],
          )),
        });
        await withActor(req.actor, (tx) =>
          tx.query(
            `UPDATE public.portal_messages
                SET category = $1, urgency = $2, suggested_reply = $3, triaged_at = now()
              WHERE id = $4`,
            [parsed.category, parsed.urgency, parsed.suggested_reply, m.id],
          ),
        );
        processed++;
      } catch {
        req.log.warn('ai_triage_message_failed');
      }
    }

    return res.json({ processed });
  });
}
