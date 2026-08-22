import { withActor, type Actor } from '../db.js';

/**
 * Encounter-content functions: the recording, the transcript, or a note
 * derived from them. Opening a chart is not consent to send any of that to
 * a third-party model.
 */
export function requestConsentRefusal(
  body: Record<string, unknown>,
  requiresEncounterConsent: boolean,
): string | null {
  if (!requiresEncounterConsent) return null;
  if (body.aiConsent !== true) {
    return (
      'This call sends encounter content to an AI processor. ' +
      "Record the patient's consent first (aiConsent)."
    );
  }
  return null;
}

export function transcribeConsentRefusal(form: FormData): string | null {
  const raw = form.get('aiConsent');
  if (raw === 'true' || raw === '1') return null;
  return (
    'Transcription sends the recording to an AI processor. ' +
    "Record the patient's consent first (aiConsent)."
  );
}

/**
 * A named patient must have a stored consent timestamp, not just a flag on
 * this request. The flag can be forged; the column is written through RLS
 * as the clinician and is audited.
 */
export async function patientConsentRefusal(
  actor: Actor,
  patientId: string | null,
): Promise<string | null> {
  if (!patientId) return null;
  const consented = await withActor(actor, async (tx) => {
    const { rows } = await tx.query<{ at: Date | null }>(
      `SELECT ai_processing_consented_at AS at FROM public.patients WHERE id = $1`,
      [patientId],
    );
    return rows[0]?.at ?? null;
  });
  if (consented) return null;
  return (
    'This patient has no recorded consent for AI processing of their encounter. ' +
    'Record it on the chart before sending audio or a transcript to the gateway.'
  );
}
