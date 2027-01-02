import { refuseLegacyEgress } from '../ai/legacy-egress.js';
import type { Express } from 'express';
import { authenticate } from '../middleware.js';
import { withActor } from '../db.js';
import { dataBoundaryRefusal, gatewayUrl } from '../ai/boundary.js';
import { chatModel, gatewayApiKey } from '../ai/providers.js';
import { chatFetch } from '../ai/canada-chat.js';
import { patientConsentRefusal } from '../ai/consent.js';
import { accountAccess, aiEntryRefusal, aiSpendRefusal } from '../billing/access.js';
import { flashModel } from '../ai/models.js';

const GATEWAY = gatewayUrl();

const SYSTEM = `You are an inbox triage assistant for a clinical practice. For a patient portal message, classify it and draft a brief, professional reply the clinician can edit.

Categories:
- clinical: symptoms, lab questions, medical concerns
- refill: medication refills/renewals
- billing: invoices, insurance, payment
- admin: appointments, paperwork, forms, general

Urgency:
- urgent: red flags, severe symptoms, possible emergency — recommend they call 911 or the office
- high: needs same-day clinician attention
- normal: standard response within 1-2 days
- low: informational/no clinical action`;

const TOOL = {
  name: 'triage',
  description: 'Triage and reply',
  parameters: {
    type: 'object',
    properties: {
      category: { type: 'string', enum: ['clinical', 'refill', 'billing', 'admin'] },
      urgency: { type: 'string', enum: ['urgent', 'high', 'normal', 'low'] },
      suggested_reply: { type: 'string', description: '2-4 sentence professional reply for clinician to edit and send' },
    },
    required: ['category', 'urgency', 'suggested_reply'],
    additionalProperties: false,
  },
};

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
  app.post('/clinical/triage-messages', authenticate, async (req, res) => {
    await refuseLegacyEgress(req.actor, 'legacy gateway');
    const boundary = dataBoundaryRefusal();
    if (boundary) return res.status(503).json({ error: boundary });

    const { messageIds } = (req.body ?? {}) as { messageIds?: string[] };
    const apiKey = gatewayApiKey();
    if (!apiKey) return res.status(503).json({ error: 'AI service is not configured' });

    // One paid model call per message below. Whether the account may make any
    // is asked once here; each call is counted where it is sent.
    const access = await accountAccess(req.actor.userId);
    const unpaid = aiEntryRefusal(access);
    if (unpaid) return res.status(unpaid.status).json(unpaid.body);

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
      const ok = await (async () => {
        // The scheduled twin (cron/routes.ts) only selects messages whose
        // patient has a current, matching-boundary consent grant on file.
        // This on-demand route selected by physician_id + triaged_at alone,
        // so a physician could reach a patient with no consent — or a
        // withdrawn one — simply by triaging on demand instead of waiting
        // for the cron job. Same check, same helper ai/routes.ts uses.
        const consentProblem = await patientConsentRefusal(req.actor, m.patient_id);
        if (consentProblem) {
          req.log.warn({ messageId: m.id }, 'triage-message: no recorded AI consent, skipping');
          return false;
        }

        // A trial that has used its allowance sends nothing further, and
        // nothing is recorded as sent.
        if (await aiSpendRefusal(req.actor.userId, access)) return false;

        // The disclosure commits in its own transaction before the message
        // text reaches the provider. Keeping the fetch inside this transaction
        // meant a throw from it — reset, timeout, malformed JSON, or the
        // JSON.parse below — rolled the disclosure back for a payload that had
        // most likely already been sent, leaving an unlogged PHI disclosure.
        // It also pinned a pooled connection for the length of an inference
        // call, one per message in this loop. See pre-chart-brief.ts for the
        // same fix and ai/routes.ts for the shape both now follow.
        try {
          await withActor(req.actor, (tx) =>
            tx.query(`SELECT public.log_phi_disclosure($1, $2, $3, $4)`, [
              req.actor.userId,
              m.patient_id,
              'ai:triage-message',
              JSON.stringify({ provider: `${flashModel()} via ${new URL(GATEWAY).host}` }),
            ]),
          );
        } catch (err) {
          req.log.error({ err, messageId: m.id }, 'triage-message: disclosure audit failed, skipping');
          return false;
        }

        const resp = await chatFetch(GATEWAY, {
          method: 'POST',
          signal: AbortSignal.timeout(60_000),
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...chatModel(flashModel()),
            messages: [
              { role: 'system', content: SYSTEM },
              { role: 'user', content: `Subject: ${m.subject}\n\nMessage:\n${m.content}` },
            ],
            tools: [{ type: 'function', function: TOOL }],
            tool_choice: { type: 'function', function: { name: TOOL.name } },
          }),
        });

        if (!resp.ok) {
          req.log.error({ status: resp.status, messageId: m.id }, 'triage-message: gateway error');
          return false;
        }

        const data = (await resp.json()) as any;
        const args = data.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments;
        if (!args) return false;

        const parsed = JSON.parse(args);
        await withActor(req.actor, (tx) =>
          tx.query(
            `UPDATE public.portal_messages
                SET category = $1, urgency = $2, suggested_reply = $3, triaged_at = now()
              WHERE id = $4`,
            [parsed.category, parsed.urgency, parsed.suggested_reply, m.id],
          ),
        );
        return true;
      })().catch((err) => {
        req.log.error({ err, messageId: m.id }, 'triage-message: unexpected error, skipping');
        return false;
      });

      if (ok) processed++;
    }

    return res.json({ processed });
  });
}
