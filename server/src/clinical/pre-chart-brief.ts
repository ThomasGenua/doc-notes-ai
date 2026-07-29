import type { FastifyInstance } from 'fastify';
import { withActor } from '../db.js';

const GATEWAY = process.env.AI_GATEWAY_URL ?? 'https://ai.gateway.lovable.dev/v1/chat/completions';

const SYSTEM = `You are a clinical pre-charting assistant. Given a patient's chart context for an upcoming appointment, write ONE concise paragraph (4-6 sentences) summarizing what the clinician needs to know before walking in: active problems, key meds, recent labs/vitals trends, allergies, last visit's plan, and anything outstanding. Be specific, no filler.`;

/**
 * Doesn't fit the generic AI registry: the prompt is built from server-side
 * chart reads rather than client-supplied text, and results are cached. Ported
 * from pre-chart-brief/index.ts, which already carried the ownership check
 * this route reproduces (an appointment belongs to the requesting physician)
 * and the disclosure-before-send discipline from the audit hardening.
 */
export async function preChartBriefRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', app.authenticate);

  app.post('/clinical/pre-chart-brief', async (request, reply) => {
    const { appointmentId, force } = (request.body ?? {}) as {
      appointmentId?: string;
      force?: boolean;
    };
    if (!appointmentId) return reply.status(400).send({ error: 'appointmentId is required' });

    const apiKey = process.env.AI_GATEWAY_API_KEY;
    if (!apiKey) return reply.status(503).send({ error: 'AI service is not configured' });

    const result = await withActor(request.actor, async (tx) => {
      if (!force) {
        const cached = await tx.query(
          `SELECT brief, generated_at FROM public.appointment_briefs
            WHERE appointment_id = $1 AND physician_id = $2`,
          [appointmentId, request.actor.userId],
        );
        if (cached.rows[0]) {
          return { cached: true, brief: cached.rows[0].brief, generated_at: cached.rows[0].generated_at };
        }
      }

      // Ownership check happens as part of the SELECT scope (physician_id is
      // implicitly the caller's, since RLS/authz already restrict what this
      // actor's transaction can see) rather than a separate query — matches
      // the pattern used throughout authz/policies.ts.
      const appt = await tx.query(
        `SELECT * FROM public.appointments WHERE id = $1 AND physician_id = $2`,
        [appointmentId, request.actor.userId],
      );
      if (!appt.rows[0]) return { error: 'not_found' as const };
      const patientId = appt.rows[0].patient_id;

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

      // Record the disclosure before making it — this assembles the patient's
      // problems, medications, labs, vitals and recent notes into a single
      // payload for a third-party processor.
      try {
        await tx.query(`SELECT public.log_phi_disclosure($1, $2, $3, $4)`, [
          request.actor.userId,
          patientId,
          'ai:pre-chart-brief',
          JSON.stringify({
            provider: `google/gemini-2.5-flash via ${new URL(GATEWAY).host}`,
            appointment_id: appointmentId,
            sections: ['problems', 'medications', 'labs', 'vitals', 'notes'],
          }),
        ]);
      } catch (err) {
        request.log.error({ err }, 'pre-chart-brief: disclosure audit failed, refusing to send');
        return { error: 'audit_failed' as const };
      }

      const aiResp = await fetch(GATEWAY, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'google/gemini-2.5-flash',
          messages: [
            { role: 'system', content: SYSTEM },
            {
              role: 'user',
              content: `Appointment: ${appt.rows[0].appointment_type || 'visit'}${
                appt.rows[0].notes ? ` — ${appt.rows[0].notes}` : ''
              }\n\nChart:\n${JSON.stringify(ctx, null, 2)}`,
            },
          ],
        }),
      });

      if (!aiResp.ok) return { error: `gateway_${aiResp.status}` as const };

      const data = (await aiResp.json()) as any;
      const brief = data.choices?.[0]?.message?.content?.trim() || 'No brief generated.';

      await tx.query(
        `INSERT INTO public.appointment_briefs (appointment_id, patient_id, physician_id, brief, generated_at)
         VALUES ($1, $2, $3, $4, now())
         ON CONFLICT (appointment_id) DO UPDATE SET brief = EXCLUDED.brief, generated_at = EXCLUDED.generated_at`,
        [appointmentId, patientId, request.actor.userId, brief],
      );

      return { cached: false, brief };
    });

    if ('error' in result) {
      if (result.error === 'not_found') return reply.status(404).send({ error: 'Appointment not found' });
      if (result.error === 'audit_failed') {
        return reply.status(500).send({ error: 'Unable to record disclosure; request refused' });
      }
      return reply.status(502).send({ error: 'AI service error' });
    }

    return reply.send(result);
  });
}
