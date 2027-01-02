import { refuseLegacyEgress } from '../ai/legacy-egress.js';
import express, { type Express } from 'express';
import { authenticate, limiter } from '../middleware.js';
import { withActor } from '../db.js';
import { dataBoundaryRefusal, gatewayUrl } from '../ai/boundary.js';
import { chatModel, gatewayApiKey } from '../ai/providers.js';
import { chatFetch } from '../ai/canada-chat.js';
import { consentKindForCurrentGateway } from '../ai/consent.js';
import { resolveSources, type SourceKind, SOURCE_KINDS } from './sources.js';
import { buildFormDraftingMessage, FORM_DRAFTING_SYSTEM_PROMPT, type PromptField } from './prompt.js';
import { checkProposal, type CheckedProposal } from './evidence.js';
import { renderApprovedForm } from './render-document.js';
import { answersForBlank, blankSha256, officialForm } from './official-forms.js';
import { approvedAnswers, fillPdfForm, MAX_FORM_BYTES, PdfFillError } from './pdf-fill.js';
import { aiAccessRefusal } from '../billing/access.js';
import { flashModel } from '../ai/models.js';

const GATEWAY = gatewayUrl();
const MODEL = flashModel();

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

    await refuseLegacyEgress(req.actor, 'legacy gateway');
    const apiKey = gatewayApiKey();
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

      const { sources, error } = await resolveSources(tx, patientId, cleaned, req.actor.userId);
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

      // A paid model call follows. Asked after everything else that can
      // refuse the request and before the disclosure, so a refused account
      // discloses nothing.
      const unpaid = await aiAccessRefusal(req.actor.userId);
      if (unpaid) return { kind: 'unpaid' as const, refusal: unpaid };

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
      case 'unpaid':
        return res.status(prepared.refusal.status).json(prepared.refusal.body);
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
      response = await chatFetch(GATEWAY, {
        method: 'POST',
        signal: AbortSignal.timeout(60_000),
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...chatModel(MODEL),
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

  app.post('/forms/document', authenticate, async (req, res) => {
    const body = (req.body ?? {}) as { draftId?: string; format?: string; saveToChart?: boolean; snapshotId?: string };
    if (!body.draftId) return res.status(400).json({ error: 'draftId is required' });
    if (body.format !== 'pdf' && body.format !== 'text') return res.status(400).json({ error: 'format must be pdf or text' });
    try {
      const result = await withActor(req.actor, async tx => {
        const draft = (await tx.query<{
          id: string; patient_id: string; physician_id: string; template_name: string; template_version: number;
          template_snapshot: unknown; answers: Record<string, { state?: string; value?: string; limitation?: string | null }>;
          status: string; approved_at: Date | null; version: number;
        }>(`SELECT d.*, p.first_name, p.last_name FROM public.form_drafts d
            JOIN public.patients p ON p.id=d.patient_id AND p.physician_id=d.physician_id
            WHERE d.id=$1 AND d.physician_id=$2`, [body.draftId, req.actor.userId])).rows[0] as (Record<string, unknown> & {
          id: string; patient_id: string; template_name: string; template_version: number; template_snapshot: unknown;
          answers: Record<string, { state?: string; value?: string; limitation?: string | null }>; status: string;
          approved_at: Date | null; version: number; first_name: string; last_name: string;
        }) | undefined;
        if (!draft) return { status: 404, body: { error: 'Draft not found' } };
        const fields = Array.isArray(draft.template_snapshot) ? draft.template_snapshot as Array<{ id: string; label: string; required?: boolean; section?: string; unit?: string }> : [];
        const approvedAt = draft.status === 'approved' && draft.approved_at ? new Date(draft.approved_at).toISOString() : null;
        const text = renderApprovedForm(draft.template_name, draft.template_version, fields, draft.answers ?? {}, `${draft.first_name} ${draft.last_name}`, approvedAt);
        if (body.saveToChart) {
          if (!approvedAt) return { status: 409, body: { error: 'Approve the form before saving it to the chart' } };
          if (!body.snapshotId || !/^[0-9a-f-]{36}$/i.test(body.snapshotId)) return { status: 400, body: { error: 'Invalid chart copy' } };
          const { letterAction } = await import('../letters/service.js');
          const saved = await letterAction(req.actor, 'save', {
            id: body.snapshotId, patientId: draft.patient_id, kind: 'completed_form', title: draft.template_name,
            text, fileName: 'completed-form.txt', recipient: '', documentLanguage: 'en',
            fields: { formDraftId: draft.id, templateVersion: draft.template_version },
          });
          return { status: 200, body: { saved } };
        }
        await tx.query(`INSERT INTO public.form_draft_exports (draft_id, physician_id, draft_version, format, answers_snapshot)
          VALUES ($1,$2,$3,$4,$5::jsonb)`, [draft.id, req.actor.userId, draft.version, body.format, JSON.stringify(draft.answers ?? {})]);
        if (body.format === 'text') return { status: 200, body: { text, draft: !approvedAt } };
        const { readPresentation } = await import('../letters/letterhead.js');
        const { composeLetterPdf } = await import('../clinical/letter-pdf.js');
        const presentation = await readPresentation(tx, req.actor.userId);
        const bytes = await composeLetterPdf({
          kind: 'completed_form', title: draft.template_name, text, patientName: `${draft.first_name} ${draft.last_name}`,
          recipient: '', documentLanguage: 'en', createdAt: approvedAt ? new Date(approvedAt) : new Date(), draft: !approvedAt,
          presentation, attachments: [], signatureApplied: false,
        });
        await tx.query(`INSERT INTO public.audit_logs (physician_id,actor_id,action,table_name,record_id,patient_id,new_values)
          VALUES ($1,$1,'export','patients',$2,$2,$3::jsonb)`,
        [req.actor.userId, draft.patient_id, JSON.stringify({ document: 'completed_form', method: 'pdf', draft_id: draft.id })]);
        return { status: 200, body: { pdfBase64: bytes.toString('base64'), fileName: 'completed-form.pdf', draft: !approvedAt } };
      });
      return res.status(result.status).json(result.body);
    } catch (error) {
      const status = typeof error === 'object' && error && 'status' in error ? Number((error as { status: number }).status) : 500;
      const message = status === 500 ? 'The document could not be produced' : (error instanceof Error ? error.message : 'The document could not be produced');
      return res.status(status).json({ error: message });
    }
  });

  /**
   * Fill the clinic's own official blank with the approved answers.
   *
   * The route is generic on purpose: `:templateId` selects a registry entry
   * (official-forms.ts), and the blank is the file the clinic uploads for this
   * request. No government PDF is shipped, fetched or cached here, and nothing
   * in the registry is described as supported or verified.
   *
   * What the browser may send: the blank, the draft id, the password for its
   * own copy of the blank, and whether to flatten. What it may not send: the
   * answers. Those are read from the draft row inside the caller's transaction,
   * so a request cannot fill a form with text the browser wrote.
   */
  app.post(
    '/forms/:templateId/pdf',
    authenticate,
    // Each request buffers a PDF and may spawn qpdf; a stuck client should not
    // be able to do that in a loop. Same shape as /transcribe-audio's limit.
    limiter(20, 60_000),
    // The global express.json() ignores multipart, so the body reaches here
    // unparsed. The limit is enforced while the upload is arriving; the exact
    // file size is checked again below.
    express.raw({ type: 'multipart/form-data', limit: MAX_FORM_BYTES + 64 * 1024 }),
    async (req, res) => {
      const entry = officialForm(String(req.params.templateId ?? ''));
      // Unknown id before anything is parsed as a draft: a form this build does
      // not know cannot be filled even by accident.
      if (!entry) return res.status(404).json({ error: 'Unknown official form' });

      const raw = req.body as unknown;
      const contentType = req.headers['content-type'];
      if (!Buffer.isBuffer(raw) || !contentType?.startsWith('multipart/form-data')) {
        return res.status(415).json({ error: 'Upload the blank as a multipart/form-data PDF' });
      }

      // Node's own multipart parser, via the undici Response implementation, the
      // same approach as /transcribe-audio.
      let upload: FormData;
      try {
        upload = await new Response(raw, { headers: { 'content-type': contentType } }).formData();
      } catch {
        return res.status(400).json({ error: 'Malformed multipart upload' });
      }

      const blank = upload.get('blank');
      if (!(blank instanceof File) || blank.size === 0) {
        return res.status(400).json({ error: 'Attach the clinic’s blank PDF as "blank"' });
      }
      // A declared type is honoured: an image renamed to .pdf is refused here
      // rather than after pdf-lib has guessed at it. pdf-fill.ts also checks the
      // %PDF- magic and the size.
      if (blank.type && blank.type !== 'application/pdf') {
        return res.status(415).json({ error: 'The blank must be uploaded as application/pdf' });
      }
      if (blank.size > MAX_FORM_BYTES) {
        return res.status(413).json({ error: 'The blank is larger than 3 MB' });
      }

      const draftId = upload.get('draftId');
      if (typeof draftId !== 'string' || !draftId) {
        return res.status(400).json({ error: 'draftId is required' });
      }
      // The password belongs to the clinic's copy of the blank. It is passed to
      // qpdf for this request and is never written to a row, a log or a file.
      const passwordValue = upload.get('password');
      const password = typeof passwordValue === 'string' && passwordValue ? passwordValue : null;
      const flattenValue = upload.get('flatten');
      const flatten = flattenValue === '1' || flattenValue === 'true';

      const bytes = Buffer.from(await blank.arrayBuffer());

      try {
        const result = await withActor(req.actor, async (tx) => {
          const draft = (
            await tx.query<{
              id: string;
              patient_id: string;
              status: string;
              approved_at: Date | null;
              version: number;
              template_snapshot: unknown;
              answers: Record<string, { state?: string; value?: string; approvedAt?: string | null }> | null;
            }>(
              `SELECT id, patient_id, status, approved_at, version, template_snapshot, answers
                 FROM public.form_drafts WHERE id = $1 AND physician_id = $2`,
              [draftId, req.actor.userId],
            )
          ).rows[0];
          if (!draft) return { status: 404, body: { error: 'Draft not found' } } as const;

          // 409, not 403: the request is allowed, the draft is just not
          // approveable-into-a-file yet.
          const answers = approvedAnswers({
            status: draft.status,
            approvedAt: draft.approved_at,
            answers: draft.answers,
          });

          const snapshot = Array.isArray(draft.template_snapshot) ? draft.template_snapshot : [];
          const { canonical } = answersForBlank(entry, snapshot, answers);
          if (Object.keys(canonical).length === 0) {
            return {
              status: 422,
              body: { error: 'The approved draft has no answers to place on a blank.' },
            } as const;
          }

          const filled = await fillPdfForm({
            blank: bytes,
            password,
            answers: canonical,
            flatten,
          });

          // Recorded before the bytes are returned, so a clinic cannot hold a
          // file the ledger does not know about. `answers_snapshot` holds the
          // values that went on the blank — the same artifact the clinician
          // downloaded — and the audit row holds the two hashes. Never the
          // password, and never the blank itself.
          await tx.query(
            `INSERT INTO public.form_draft_exports (draft_id, physician_id, draft_version, format, answers_snapshot)
             VALUES ($1,$2,$3,'pdf',$4::jsonb)`,
            [draft.id, req.actor.userId, draft.version, JSON.stringify(answers)],
          );
          await tx.query(
            `INSERT INTO public.audit_logs (physician_id,actor_id,action,table_name,record_id,patient_id,new_values)
             VALUES ($1,$1,'export','patients',$2,$2,$3::jsonb)`,
            [
              req.actor.userId,
              draft.patient_id,
              JSON.stringify({
                document: 'official_form_pdf',
                template_id: entry.id,
                draft_id: draft.id,
                draft_version: draft.version,
                blank_sha256: filled.blankSha256,
                output_sha256: filled.outputSha256,
                field_count: filled.filledFields.length,
                decrypted: filled.decrypted,
                flattened: filled.flattened,
                // No verification claim: this is a mechanism, and the registry
                // entry stays unverified until a person reviews the output.
                verified: false,
              }),
            ],
          );

          return { status: 200, body: filled } as const;
        });

        if (result.status !== 200) return res.status(result.status).json(result.body);

        const filled = result.body;
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${entry.id}-filled.pdf"`);
        // The hashes are what makes the file checkable against the ledger.
        res.setHeader('X-Form-Blank-Sha256', filled.blankSha256);
        res.setHeader('X-Form-Output-Sha256', filled.outputSha256);
        // Every registry entry is unverified in this change; the header says so
        // to any client that renders the download without reading the docs.
        res.setHeader('X-Form-Verification', 'unverified');
        return res.status(200).send(filled.bytes);
      } catch (error) {
        if (error instanceof PdfFillError) {
          return res.status(error.status).json({
            error: error.message,
            code: error.code,
            ...(error.unsupported ? { unsupported: error.unsupported } : {}),
          });
        }
        throw error;
      }
    },
  );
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
