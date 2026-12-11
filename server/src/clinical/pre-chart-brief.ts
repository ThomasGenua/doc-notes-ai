import { ChatError } from '../ai/chat.js';
import { requireAccountCapability } from '../authz/accountCapabilities.js';
import type { Express } from 'express';
import { authenticate, requirePaidSubscription } from '../middleware.js';
import { withActor } from '../db.js';
import { dataBoundaryRefusal } from '../ai/boundary.js';
import { consentKindForCurrentGateway } from '../ai/consent.js';
import { configuredProviders } from '../ai/providers.js';
import { generateBrief } from './ai-drafts.js';

/**
 * Doesn't fit the generic AI registry: the prompt is built from server-side
 * chart reads rather than client-supplied text, and results are cached. Ported
 * from pre-chart-brief/index.ts, which already carried the ownership check
 * this route reproduces (an appointment belongs to the requesting physician)
 * and the disclosure-before-send discipline from the audit hardening.
 */
export function preChartBriefRoutes(app: Express): void {
  app.post('/clinical/pre-chart-brief', authenticate, requireAccountCapability('clinical'), requirePaidSubscription, async (req, res) => {
    const { appointmentId, force } = (req.body ?? {}) as {
      appointmentId?: string;
      force?: boolean;
    };
    if (!appointmentId) return res.status(400).json({ error: 'appointmentId is required' });

    if (!configuredProviders().length) return res.status(503).json({ error: 'AI service is not configured' });

    const prepared = await withActor(req.actor, async (tx) => {
      if (!force) {
        const cached = await tx.query(
          `SELECT brief, generated_at FROM public.appointment_briefs
            WHERE appointment_id = $1 AND physician_id = $2`,
          [appointmentId, req.actor.userId],
        );
        if (cached.rows[0]) {
          return {
            kind: 'cached' as const,
            brief: cached.rows[0].brief,
            generated_at: cached.rows[0].generated_at,
          };
        }
      }

      const boundary = dataBoundaryRefusal();
      if (boundary) return { kind: 'boundary_refused' as const, error: boundary };

      // Ownership check happens as part of the SELECT scope (physician_id is
      // implicitly the caller's, since RLS/authz already restrict what this
      // actor's transaction can see) rather than a separate query — matches
      // the pattern used throughout authz/policies.ts.
      const appt = await tx.query(
        `SELECT * FROM public.appointments WHERE id = $1 AND physician_id = $2`,
        [appointmentId, req.actor.userId],
      );
      if (!appt.rows[0]) return { kind: 'not_found' as const };
      const patientId = appt.rows[0].patient_id;

      const consent = await tx.query<{ action: string; consent_kind: string | null }>(
        `SELECT action, consent_kind
           FROM public.patient_ai_consent_events
          WHERE patient_id = $1
          ORDER BY occurred_at DESC, created_at DESC, id DESC
          LIMIT 1`,
        [patientId],
      );
      const latest = consent.rows[0];
      if (
        latest?.action !== 'granted'
        || latest.consent_kind !== consentKindForCurrentGateway()
      ) {
        return { kind: 'no_consent' as const };
      }

      const [patient, problems, meds, labs, vitals, notes] = await Promise.all([
        tx.query(
          `SELECT first_name, last_name, date_of_birth, gender, allergies, medical_history, current_medications
             FROM public.patients WHERE id = $1`,
          [patientId],
        ),
        tx.query(
          `SELECT problem_name, icd_code, status, severity FROM public.patient_problems
            WHERE patient_id = $1 LIMIT 20`,
          [patientId],
        ),
        tx.query(
          `SELECT medication_name, dosage, frequency, status FROM public.prescriptions
            WHERE patient_id = $1 LIMIT 20`,
          [patientId],
        ),
        tx.query(
          `SELECT test_name, value, unit, is_abnormal, test_date FROM public.lab_results
            WHERE patient_id = $1 ORDER BY test_date DESC LIMIT 10`,
          [patientId],
        ),
        tx.query(
          `SELECT blood_pressure_systolic, blood_pressure_diastolic, heart_rate, weight, recorded_at
             FROM public.vitals WHERE patient_id = $1 ORDER BY recorded_at DESC LIMIT 3`,
          [patientId],
        ),
        tx.query(
          `SELECT chief_complaint, diagnosis, treatment_plan, created_at FROM public.patient_notes
            WHERE patient_id = $1 ORDER BY created_at DESC LIMIT 2`,
          [patientId],
        ),
      ]);

      const ctx = {
        patient: patient.rows[0] ?? null,
        appointment_type: appt.rows[0].appointment_type,
        appointment_notes: appt.rows[0].notes,
        problems: problems.rows,
        medications: meds.rows,
        recent_labs: labs.rows,
        recent_vitals: vitals.rows,
        recent_notes: notes.rows,
      };

      return {
        kind: 'ready' as const,
        patientId,
        appointmentType: appt.rows[0].appointment_type,
        appointmentNotes: appt.rows[0].notes,
        ctx,
      };
    });

    if (prepared.kind === 'cached') {
      return res.json({ cached: true, brief: prepared.brief, generated_at: prepared.generated_at });
    }
    if (prepared.kind === 'not_found') {
      return res.status(404).json({ error: 'Appointment not found' });
    }
    if (prepared.kind === 'boundary_refused') {
      return res.status(503).json({ error: prepared.error });
    }
    if (prepared.kind === 'no_consent') {
      return res.status(403).json({
        error: 'Current patient consent is required before AI pre-chart processing.',
      });
    }
    let brief: string;
    try {
      brief = await generateBrief(prepared.appointmentType, prepared.appointmentNotes, prepared.ctx, {
        log: req.log,
        beforeSend: provider => withActor(req.actor, tx => tx.query(
          'SELECT public.log_phi_disclosure($1, $2, $3, $4)',
          [req.actor.userId, prepared.patientId, 'ai:pre-chart-brief', JSON.stringify({
            provider, appointment_id: appointmentId, sections: ['problems', 'medications', 'labs', 'vitals', 'notes'],
          })],
        )),
      });
    } catch (error) {
      if (error instanceof ChatError) return res.status(error.status).json({ error: error.message });
      throw error;
    }

    await withActor(req.actor, (tx) =>
      tx.query(
        `INSERT INTO public.appointment_briefs (appointment_id, patient_id, physician_id, brief, generated_at)
         VALUES ($1, $2, $3, $4, now())
         ON CONFLICT (appointment_id) DO UPDATE SET brief = EXCLUDED.brief, generated_at = EXCLUDED.generated_at`,
        [appointmentId, prepared.patientId, req.actor.userId, brief],
      ),
    );

    return res.json({ cached: false, brief });
  });
}
