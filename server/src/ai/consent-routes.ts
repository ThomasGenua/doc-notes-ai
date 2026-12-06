import { z } from 'zod';
import { Router, type Express } from 'express';
import { withActor } from '../db.js';
import { authenticate, limiter, requireRecordAccess } from '../middleware.js';
import { practiceBoundary } from './us-boundary.js';
import { practiceCodingJurisdiction } from './practiceJurisdiction.js';

type ConsentAction = 'granted' | 'withdrawn';

interface ConsentEvent {
  id: string;
  patient_id: string;
  recorded_by: string | null;
  action: ConsentAction;
  consent_kind: 'in-canada' | 'cross-border' | 'us-practice' | null;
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
    limiter(60, 60_000),
    async (request, response) => {
      const patientId = request.params.patientId as string;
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
        return rows;
      });

      if (!result) return void response.status(404).json({ error: 'Patient not found' });
      const latest = result[0] ?? null;
      const country = await practiceCodingJurisdiction(request.actor);
      const boundary = practiceBoundary(country);
      const requiredKind = boundary.consentKind;
      return void response.json({
        active: latest?.action === 'granted' && latest.consent_kind === requiredKind && (country !== 'US' || latest.notice_version === boundary.consentNoticeVersion),
        requiredKind,
        latest,
        history: result,
      });
    },
  );

  router.post(
    '/patients/:patientId/ai-consent',
    authenticate,
    limiter(20, 60_000),
    async (request, response) => {
      const patientId = request.params.patientId as string;
      const body = request.body as
        | { action?: unknown; expectedKind?: unknown; expectedNoticeVersion?: unknown; recordingVisitId?: unknown }
        | undefined;
      const action = body?.action;
      if (action !== 'granted' && action !== 'withdrawn') {
        return void response.status(400).json({ error: 'action must be granted or withdrawn' });
      }

      const boundary = practiceBoundary(await practiceCodingJurisdiction(request.actor));
      const kind = boundary.consentKind;
      const notice = boundary.consentNotice;
      if (
        action === 'granted'
        && (body?.expectedKind !== kind || body.expectedNoticeVersion !== boundary.consentNoticeVersion)
      ) {
        return void response.status(409).json({
          error: 'The AI processing notice changed. Reload the current notice before recording consent.',
        });
      }

      const visitId = body?.recordingVisitId;
      if (visitId !== undefined && (action !== 'granted' || !z.uuid().safeParse(visitId).success)) {
        return void response.status(400).json({error:'Invalid recording visit.'});
      }
      const event = await withActor(request.actor, async (tx) => {
        const patient = await tx.query(
          `SELECT id FROM public.patients WHERE id = $1 AND physician_id = $2`,
          [patientId, request.actor.userId],
        );
        if (!patient.rows[0]) return null;

        if (visitId !== undefined) {
          const practice = await tx.query("SELECT id FROM private.preferred_practice($1) WHERE country='US' AND member_role IN ('owner','admin','provider')", [request.actor.userId]);
          if (!practice.rowCount) return null;
          await tx.query(`INSERT INTO public.audit_logs(physician_id,actor_id,patient_id,record_id,table_name,action,new_values)
            VALUES ($1,$1,$2,$3,'visit_recording_consent','create',$4::jsonb)`,
            [request.actor.userId,patientId,visitId,JSON.stringify({ practice_id:practice.rows[0].id, notice_version:'us-recording-v1' })]);
        }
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
            boundary.consentNoticeVersion,
            notice,
            boundary.gatewayHost || null,
            boundary.acknowledged,
          ],
        );

        await tx.query(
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

  router.post('/patients/:patientId/note-document-access', authenticate, requireRecordAccess, limiter(60, 60_000), async (req,res) => {
    const input = z.object({ noteId:z.uuid().nullable(), method:z.enum(['print','download']), document:z.enum(['note','visit-summary']) }).strict().safeParse(req.body);
    if (!input.success || !z.uuid().safeParse(req.params.patientId).success) return void res.sendStatus(400);
    const {noteId,method,document} = input.data;
    const recorded = await withActor(req.actor, async tx => {
      const result = await tx.query(`INSERT INTO public.audit_logs(physician_id,actor_id,patient_id,record_id,table_name,action,new_values)
        SELECT $1,$1,pt.id,$3,'patient_notes','export',$4::jsonb FROM public.patients pt JOIN private.preferred_practice($1) p ON p.country='US'
        WHERE pt.id=$2 AND pt.physician_id=$1 AND p.member_role IN ('owner','admin','provider')
          AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM public.patient_notes n WHERE n.id=$3 AND n.patient_id=pt.id AND n.physician_id=$1))`,
        [req.actor.userId,req.params.patientId,noteId,JSON.stringify({method,document})]);
      return result.rowCount === 1;
    });
    if (!recorded) return void res.sendStatus(404);
    res.json({recorded:true});
  });
  app.use(router);
}
