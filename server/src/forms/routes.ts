import type { Express } from 'express';
import { authenticate } from '../middleware.js';
import { withActor } from '../db.js';
import { dataBoundaryRefusal } from '../ai/boundary.js';
import { consentKindForCurrentGateway } from '../ai/consent.js';
import { resolveSources, type SourceKind, SOURCE_KINDS } from './sources.js';
import { buildFormDraftingMessage, FORM_DRAFTING_SYSTEM_PROMPT, type PromptField } from './prompt.js';
import { checkProposal, type CheckedProposal } from './evidence.js';

const GATEWAY = process.env.AI_GATEWAY_URL ?? 'https://ai.gateway.lovable.dev/v1/chat/completions';
const MODEL = 'google/gemini-2.5-flash';

/**
 * Drafting form answers from a chart.
 *
 * Does not fit the generic /ai registry for the same reason pre-chart-brief
 * does not: the prompt is built from server-side reads rather than
 * client-supplied text, and the response is validated against those reads
 * before the caller sees it. A registry entry would take the sources from the
 * request body, which is precisely what must not happen — see forms/sources.ts.
 *
 * What the browser may send: a draft id, and which records to use. What it may
 * not send, and what is therefore ignored if present: the content of those
 * records, the patient the draft is for, or which fields are factual.
 */
export function formDraftingRoutes(app: Express): void {
  app.post('/forms/draft-answers', authenticate, async (req, res) => {
    const { draftId, sources: selection, fieldIds } = (req.body ?? {}) as {
      draftId?: string;
      sources?: Array<{ id?: string; kind?: string }>;
      fieldIds?: string[];
    };

    if (typeof draftId !== 'string' || !draftId) {
      return res.status(400).json({ error: 'draftId is required' });
    }
    if (!Array.isArray(selection) || selection.length === 0) {
      return res.status(400).json({ error: 'select at least one source record' });
    }

    const cleaned: Array<{ id: string; kind: SourceKind }> = [];
    for (const item of selection) {
      if (typeof item?.id !== 'string' || !item.id) {
        return res.status(400).json({ error: 'every source needs an id' });
      }
      if (typeof item.kind !== 'string' || !(SOURCE_KINDS as readonly string[]).includes(item.kind)) {
        return res.status(400).json({ error: `unknown source kind: ${String(item.kind)}` });
      }
      cleaned.push({ id: item.id, kind: item.kind as SourceKind });
    }

    const apiKey = process.env.AI_GATEWAY_API_KEY;
    if (!apiKey) return res.status(503).json({ error: 'AI service is not configured' });

    // Everything through the disclosure runs in one transaction that COMMITS
    // before any PHI leaves. The gateway call is outside it, for the two
    // reasons documented on pre-chart-brief: a throw here must not roll back
    // the record of a disclosure that may already have been made, and a pooled
    // connection must not be pinned for the length of an inference call.
    const prepared = await withActor(req.actor, async (tx) => {
      const boundary = dataBoundaryRefusal();
      if (boundary) return { kind: 'boundary_refused' as const, error: boundary };

      // Filtered by physician explicitly, not left to RLS alone —
      // ENFORCE_DATABASE_RLS=false is a supported configuration (config.ts),
      // and under it withActor() sets no claim for a policy to key off. Every
      // sibling route (reminders.ts, telehealth.ts, pre-chart-brief.ts,
      // interop/routes.ts) already filters this way; this one did not. The
      // patient comes from the row, never from the request — the rest of the
      // authorization chain still hangs off that.
      const { rows: draftRows } = await tx.query<{
        id: string;
        patient_id: string;
        version: number;
        status: string;
        template_snapshot: unknown;
      }>(
        `SELECT id, patient_id, version, status, template_snapshot
           FROM public.form_drafts WHERE id = $1 AND physician_id = $2`,
        [draftId, req.actor.userId],
      );
      const draft = draftRows[0];
      if (!draft) return { kind: 'not_found' as const };

      const patientId = draft.patient_id;

      const { rows: consentRows } = await tx.query<{ action: string; consent_kind: string | null }>(
        `SELECT action, consent_kind
           FROM public.patient_ai_consent_events
          WHERE patient_id = $1
          ORDER BY occurred_at DESC, created_at DESC, id DESC
          LIMIT 1`,
        [patientId],
      );
      const consent = consentRows[0];
      if (consent?.action !== 'granted' || consent.consent_kind !== consentKindForCurrentGateway()) {
        return { kind: 'no_consent' as const };
      }

      const { sources, error } = await resolveSources(tx, patientId, cleaned);
      if (error) return { kind: 'source_error' as const, ...error };

      // Only factual fields, and only from the draft's own snapshot. A field id
      // the caller invented is not here, and neither is a judgment field —
      // those are never sent for drafting, so there is nothing to come back.
      const snapshot = Array.isArray(draft.template_snapshot) ? draft.template_snapshot : [];
      const factual = snapshot.filter(
        (f): f is Record<string, unknown> =>
          Boolean(f) && typeof f === 'object' && (f as Record<string, unknown>).answerKind === 'factual',
      );
      const wanted = Array.isArray(fieldIds) && fieldIds.length > 0 ? new Set(fieldIds) : null;
      const fields: PromptField[] = factual
        .filter((f) => !wanted || wanted.has(String(f.id)))
        .map((f) => ({
          id: String(f.id),
          label: String(f.label ?? ''),
          type: String(f.type ?? 'text'),
          ...(typeof f.instruction === 'string' ? { instruction: f.instruction } : {}),
          ...(Array.isArray(f.options) ? { options: f.options.map(String) } : {}),
        }));

      if (fields.length === 0) {
        return { kind: 'nothing_to_draft' as const };
      }

      // Recorded before it is made. Field labels and source ids only — the
      // audit says what left and about whom, and copying the clinical content
      // into the log would create a second copy of the chart in a place with
      // different retention.
      try {
        await tx.query(`SELECT public.log_phi_disclosure($1, $2, $3, $4)`, [
          req.actor.userId,
          patientId,
          'ai:form-draft-answers',
          JSON.stringify({
            provider: `${MODEL} via ${new URL(GATEWAY).host}`,
            draft_id: draft.id,
            field_ids: fields.map((f) => f.id),
            source_ids: sources.map((s) => s.id),
          }),
        ]);
      } catch (err) {
        req.log.error({ err }, 'form-draft-answers: disclosure audit failed, refusing to send');
        return { kind: 'audit_failed' as const };
      }

      return {
        kind: 'ready' as const,
        draftVersion: draft.version,
        status: draft.status,
        sources,
        fields,
      };
    });

    switch (prepared.kind) {
      case 'not_found':
        return res.status(404).json({ error: 'Draft not found' });
      case 'boundary_refused':
        return res.status(503).json({ error: prepared.error });
      case 'no_consent':
        return res.status(403).json({
          error: 'Current patient consent is required before sending records for drafting.',
        });
      case 'source_error':
        return res.status(prepared.status).json({ error: prepared.error });
      case 'nothing_to_draft':
        return res.status(400).json({ error: 'This form has no factual fields to draft.' });
      case 'audit_failed':
        return res.status(500).json({ error: 'Unable to record disclosure; request refused' });
      default:
        break;
    }

    const { sources, fields, draftVersion } = prepared;
    const readable = sources.filter((s) => s.content.trim().length > 0);
    const unreadable = sources
      .filter((s) => s.unreadableReason)
      .map((s) => ({ id: s.id, label: s.label, reason: s.unreadableReason }));

    if (readable.length === 0) {
      // Nothing was sent, so nothing is proposed. Reported as a result rather
      // than an error: the clinician chose these records and is owed the
      // reason none of them could be used.
      return res.json({
        draftVersion,
        proposals: fields.map((f) => ({
          fieldId: f.id,
          value: '',
          evidence: [],
          conflict: null,
          limitation: 'None of the selected records could be read.',
          rejected: [],
        })),
        unreadable,
        sources: sources.map(publicSource),
      });
    }

    let response: Response;
    try {
      response = await fetch(GATEWAY, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: MODEL,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: FORM_DRAFTING_SYSTEM_PROMPT },
            { role: 'user', content: buildFormDraftingMessage(fields, readable) },
          ],
        }),
      });
    } catch (err) {
      req.log.error({ err }, 'form-draft-answers: gateway unreachable');
      // The clinician's selections live in the draft row, which this route
      // never touched, so a failure here costs the generation and nothing else.
      return res.status(502).json({ error: 'The drafting service could not be reached. Your selections are saved; try again.' });
    }

    if (!response.ok) {
      return res.status(502).json({ error: 'The drafting service returned an error. Your selections are saved; try again.' });
    }

    const payload = (await response.json().catch(() => null)) as
      | { choices?: Array<{ message?: { content?: string } }> }
      | null;
    const content = payload?.choices?.[0]?.message?.content ?? '';

    let parsed: { proposals?: unknown } | null = null;
    try {
      parsed = JSON.parse(content) as { proposals?: unknown };
    } catch {
      return res.status(502).json({ error: 'The drafting service returned something unreadable. Your selections are saved; try again.' });
    }

    // The validation the whole feature rests on. Everything the model said is
    // checked against the records that were actually sent, before it reaches a
    // screen where it would be read as a suggestion.
    const allowed = new Set(fields.map((f) => f.id));
    const raw = Array.isArray(parsed?.proposals) ? parsed.proposals : [];
    const checked = new Map<string, CheckedProposal>();
    for (const item of raw) {
      const proposal = checkProposal((item ?? {}) as Record<string, unknown>, sources, allowed);
      if (proposal) checked.set(proposal.fieldId, proposal);
    }

    // A field the model simply did not mention is unanswered, not absent. The
    // clinician sees every field they asked about.
    const proposals = fields.map(
      (field) =>
        checked.get(field.id) ?? {
          fieldId: field.id,
          value: '',
          evidence: [],
          conflict: null,
          limitation: 'The selected records do not answer this.',
          rejected: [],
        },
    );

    return res.json({ draftVersion, proposals, unreadable, sources: sources.map(publicSource) });
  });
}

/** What the client is told about a source. Never its content — it already has none. */
function publicSource(source: {
  id: string;
  kind: string;
  label: string;
  sourceDate: string;
  version: number | null;
  signed: boolean;
  unreadableReason: string | null;
}) {
  return {
    id: source.id,
    kind: source.kind,
    label: source.label,
    sourceDate: source.sourceDate,
    version: source.version,
    signed: source.signed,
    unreadableReason: source.unreadableReason,
  };
}
