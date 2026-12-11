import { requireAccountCapability } from '../authz/accountCapabilities.js';
import { Router, type Express } from 'express';
import { withActor } from '../db.js';
import { authenticate, limiter } from '../middleware.js';
import { boundaryPublicState } from './boundary.js';
import { consentKindForCurrentGateway, latestConsentFor } from './consent.js';

type ConsentAction = 'granted' | 'withdrawn';

interface ConsentEvent {
  id: string;
  patient_id: string;
  recorded_by: string | null;
  action: ConsentAction;
  consent_kind: 'in-canada' | 'cross-border' | null;
  notice_version: string;
  notice_text: string;
  gateway_host: string | null;
  boundary_acknowledged: boolean;
  source: 'clinician-attestation' | 'legacy-patient-column';
  occurred_at: Date;
}

/**
 * Records and reads patient AI-processing consent.
 *
 * The POST is intentionally one server transaction: append the legal history
 * event and update the patients current-state cache together, or neither.
 * The caller cannot choose the boundary, host, notice text, actor or timestamp;
 * those all come from the deployment and authenticated session.
 */
export function aiConsentRoutes(app: Express): void {
  const router = Router();

  router.get(
    '/patients/:patientId/ai-consent',
    authenticate,
    requireAccountCapability('scribe'),
    limiter(60, 60_000),
    async (request, response) => {
      const patientId = request.params.patientId as string;
      const requiredKind = consentKindForCurrentGateway();
      const result = await withActor(request.actor, async (tx) => {
        const patient = await tx.query(
          `SELECT id FROM public.patients WHERE id = $1 AND physician_id = $2`,
          [patientId, request.actor.userId],
        );
        if (!patient.rows[0]) return null;

        const { rows } = await tx.query<ConsentEvent>(
          `SELECT id, patient_id, recorded_by, action, consent_kind,
                  notice_version, notice_text, gateway_host,
                  boundary_acknowledged, source, occurred_at
             FROM public.patient_ai_consent_events
            WHERE patient_id = $1
            ORDER BY occurred_at DESC, created_at DESC, id DESC
            LIMIT 50`,
          [patientId],
        );
        const latest = rows[0] ?? null;
        const recording = latest?.notice_version.startsWith('written-note-')
          ? await latestConsentFor(tx, patientId, 'recording') : latest;
        return { latest, history: rows, recordingActive: recording?.action === 'granted' && recording.consent_kind === requiredKind };
      });

      if (!result) return void response.status(404).json({ error: 'Patient not found' });
      const { latest } = result;
      return void response.json({
        active: latest?.action === 'granted' && latest.consent_kind === requiredKind,
        requiredKind,
        ...result,
      });
    },
  );

  router.post(
    '/patients/:patientId/ai-consent',
    authenticate,
    requireAccountCapability('scribe'),
    limiter(20, 60_000),
    async (request, response) => {
      const patientId = request.params.patientId as string;
      const body = request.body as
        | { action?: unknown; purpose?: unknown; expectedKind?: unknown; expectedNoticeVersion?: unknown }
        | undefined;
      const action = body?.action;
      if (action !== 'granted' && action !== 'withdrawn') {
        return void response.status(400).json({ error: 'action must be granted or withdrawn' });
      }

      const purpose = body?.purpose ?? 'recording';
      if (purpose !== 'recording' && purpose !== 'written-note') {
        return void response.status(400).json({ error: 'Invalid consent purpose' });
      }
      const boundary = boundaryPublicState(purpose);
      const kind = boundary.consentKind;
      if (
        action === 'granted'
        && (body?.expectedKind !== kind || body.expectedNoticeVersion !== boundary.consentNoticeVersion)
      ) {
        return void response.status(409).json({
          error: 'The AI processing notice changed. Reload the current notice before recording consent.',
        });
      }

      const event = await withActor(request.actor, async (tx) => {
        const patient = await tx.query(
          `SELECT id FROM public.patients WHERE id = $1 AND physician_id = $2`,
          [patientId, request.actor.userId],
        );
        if (!patient.rows[0]) return null;

        const { rows } = await tx.query<ConsentEvent>(
          `INSERT INTO public.patient_ai_consent_events (
             physician_id, patient_id, recorded_by, action, consent_kind,
             notice_version, notice_text, gateway_host, boundary_acknowledged
           ) VALUES ($1, $2, $1, $3, $4, $5, $6, $7, $8)
           RETURNING id, patient_id, recorded_by, action, consent_kind,
                     notice_version, notice_text, gateway_host,
                     boundary_acknowledged, source, occurred_at`,
          [
            request.actor.userId,
            patientId,
            action,
            action === 'granted' ? kind : null,
            action === 'granted' ? boundary.consentNoticeVersion : 'withdrawal-v1',
            action === 'granted' ? boundary.consentNotice : 'The patient has withdrawn consent for AI processing of encounter content.',
            boundary.gatewayHost || null,
            boundary.acknowledged,
          ],
        );

        // The legacy patient columns describe recording consent. A written grant
        // must neither create that permission nor overwrite an existing one.
        if (purpose === 'recording' || action === 'withdrawn') await tx.query(
          `UPDATE public.patients
              SET ai_processing_consented_at = CASE WHEN $2 = 'granted' THEN now() ELSE NULL END,
                  ai_processing_consent_kind = CASE WHEN $2 = 'granted' THEN $3 ELSE NULL END
            WHERE id = $1 AND physician_id = $4`,
          [patientId, action, kind, request.actor.userId],
        );

        return rows[0] ?? null;
      });

      if (!event) return void response.status(404).json({ error: 'Patient not found' });
      return void response.status(201).json(event);
    },
  );

  app.use(router);
}
