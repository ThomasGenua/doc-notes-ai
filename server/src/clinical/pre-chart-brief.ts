import type { Express } from 'express';
import { authenticate } from '../middleware.js';
import { withActor } from '../db.js';
import { dataBoundaryRefusal } from '../ai/boundary.js';
import { consentKindForCurrentGateway } from '../ai/consent.js';
import { cacheIsForPatient } from './brief-freshness.js';

const GATEWAY = process.env.AI_GATEWAY_URL ?? 'https://ai.gateway.lovable.dev/v1/chat/completions';

const SYSTEM = `You are a clinical pre-charting assistant. Given a patient's chart context for an upcoming appointment, write ONE concise paragraph (4-6 sentences) summarizing what the clinician needs to know before walking in: active problems, key meds, recent labs/vitals trends, allergies, last visit's plan, and anything outstanding. Be specific, no filler.`;

/**
 * Doesn't fit the generic AI registry: the prompt is built from server-side
 * chart reads rather than client-supplied text, and results are cached. Ported
 * from pre-chart-brief/index.ts, which already carried the ownership check
 * this route reproduces (an appointment belongs to the requesting physician)
 * and the disclosure-before-send discipline from the audit hardening.
 */
export function preChartBriefRoutes(app: Express): void {
  app.post('/clinical/pre-chart-brief', authenticate, async (req, res) => {
    const { appointmentId, force } = (req.body ?? {}) as {
      appointmentId?: string;
      force?: boolean;
    };
    if (!appointmentId) return res.status(400).json({ error: 'appointmentId is required' });

    const apiKey = process.env.AI_GATEWAY_API_KEY;
    if (!apiKey) return res.status(503).json({ error: 'AI service is not configured' });

    // Everything up to and including the disclosure record runs in one
    // transaction that COMMITS before any PHI leaves. The AI call is
    // deliberately outside it — see the comment above the fetch below.
    const prepared = await withActor(req.actor, async (tx) => {
      // The appointment is loaded BEFORE the cache is consulted, and that
      // ordering is the fix rather than an incidental tidy-up.
      //
      // The cache is keyed on the appointment. Reading it first — as this route
      // used to — serves whatever brief was stored against that appointment,
      // whoever it was written about. An appointment reassigned to a different
      // patient therefore returned the previous patient's chart summary under
      // the new patient's name, at the moment the clinician was walking in.
      const apptEarly = await tx.query<{ patient_id: string }>(
        `SELECT patient_id FROM public.appointments WHERE id = $1 AND physician_id = $2`,
        [appointmentId, req.actor.userId],
      );
      if (!apptEarly.rows[0]) return { kind: 'not_found' as const };
      const currentPatientId = apptEarly.rows[0].patient_id;

      if (!force) {
        const cached = await tx.query<{
          brief: string;
          generated_at: Date;
          patient_id: string | null;
        }>(
          `SELECT brief, generated_at, patient_id FROM public.appointment_briefs
            WHERE appointment_id = $1 AND physician_id = $2`,
          [appointmentId, req.actor.userId],
        );
        const row = cached.rows[0];
        // A brief about another patient is discarded, not shown with a warning.
        // There is no label that makes a summary of somebody else's chart
        // acceptable here.
        if (row && cacheIsForPatient(row, currentPatientId)) {
          return {
            kind: 'cached' as const,
            brief: row.brief,
            generated_at: row.generated_at,
          };
        }
      }

      const boundary = dataBoundaryRefusal();
      if (boundary) return { kind: 'boundary_refused' as const, error: boundary };

      // The appointment's own fields, for the prompt. Ownership was already
      // established above; the patient comes from that same read rather than
      // being derived a second time, so the cache check and the generation can
      // never disagree about who this brief is for.
      const appt = await tx.query(
        `SELECT * FROM public.appointments WHERE id = $1 AND physician_id = $2`,
        [appointmentId, req.actor.userId],
      );
      if (!appt.rows[0]) return { kind: 'not_found' as const };
      const patientId = currentPatientId;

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
        // ORDER BY before LIMIT. Without one Postgres may return any twenty
        // rows, and two runs against an unchanged chart could summarise
        // different problems — which makes the brief unreproducible and makes
        // "nothing changed" unprovable.
        tx.query(
          `SELECT problem_name, icd_code, status, severity FROM public.patient_problems
            WHERE patient_id = $1 ORDER BY created_at DESC, id LIMIT 20`,
          [patientId],
        ),
        tx.query(
          `SELECT medication_name, dosage, frequency, status FROM public.prescriptions
            WHERE patient_id = $1 ORDER BY created_at DESC, id LIMIT 20`,
          [patientId],
        ),
        tx.query(
          `SELECT test_name, value, unit, is_abnormal, test_date FROM public.lab_results
            WHERE patient_id = $1 ORDER BY test_date DESC NULLS LAST, id LIMIT 10`,
          [patientId],
        ),
        tx.query(
          `SELECT blood_pressure_systolic, blood_pressure_diastolic, heart_rate, weight, recorded_at
             FROM public.vitals WHERE patient_id = $1 ORDER BY recorded_at DESC, id LIMIT 3`,
          [patientId],
        ),
        tx.query(
          `SELECT chief_complaint, diagnosis, treatment_plan, created_at FROM public.patient_notes
            WHERE patient_id = $1 ORDER BY created_at DESC, id LIMIT 2`,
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

      // Record the disclosure before making it — this assembles the patient's
      // problems, medications, labs, vitals and recent notes into a single
      // payload for a third-party processor.
      try {
        await tx.query(`SELECT public.log_phi_disclosure($1, $2, $3, $4)`, [
          req.actor.userId,
          patientId,
          'ai:pre-chart-brief',
          JSON.stringify({
            provider: `google/gemini-2.5-flash via ${new URL(GATEWAY).host}`,
            appointment_id: appointmentId,
            sections: ['problems', 'medications', 'labs', 'vitals', 'notes'],
          }),
        ]);
      } catch (err) {
        req.log.error({ err }, 'pre-chart-brief: disclosure audit failed, refusing to send');
        return { kind: 'audit_failed' as const };
      }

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
    if (prepared.kind === 'audit_failed') {
      return res.status(500).json({ error: 'Unable to record disclosure; request refused' });
    }

    // The disclosure is durable before this point, and the transaction that
    // wrote it is closed. Both properties matter and neither held when this
    // fetch lived inside the transaction:
    //
    //   1. A throw here — connection reset, timeout, malformed JSON — used to
    //      roll the transaction back, destroying the disclosure record for a
    //      request whose payload had very likely already reached the provider.
    //      An unlogged PHI disclosure is exactly what log_phi_disclosure()
    //      exists to make impossible, and "the network failed" is not a
    //      reason to believe nothing was transmitted.
    //   2. A pooled connection was pinned for the whole duration of an AI
    //      inference call. Twenty concurrent briefs exhausted the pool
    //      (db.ts, max: 20) and blocked every other query in the process.
    //
    // ai/routes.ts already had this shape; these two clinical routes did not.
    const aiResp = await fetch(GATEWAY, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'google/gemini-2.5-flash',
        messages: [
          { role: 'system', content: SYSTEM },
          {
            role: 'user',
            content: `Appointment: ${prepared.appointmentType || 'visit'}${
              prepared.appointmentNotes ? ` — ${prepared.appointmentNotes}` : ''
            }\n\nChart:\n${JSON.stringify(prepared.ctx, null, 2)}`,
          },
        ],
      }),
    });

    if (!aiResp.ok) return res.status(502).json({ error: 'AI service error' });

    const data = (await aiResp.json()) as any;
    const brief = data.choices?.[0]?.message?.content?.trim() || 'No brief generated.';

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
