import { withActor, type Actor, type Executor } from '../db.js';
import { gatewayResidesInCanada } from './boundary.js';
import type { ConsentKind, ConsentPurpose } from './consent-copy.js';

export function consentKindForCurrentGateway(): ConsentKind {
  return gatewayResidesInCanada() ? 'in-canada' : 'cross-border';
}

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

type ConsentUse = ConsentPurpose | 'note-content';

export async function latestConsentFor(tx: Executor, patientId: string, purpose: ConsentUse) {
  const { rows } = await tx.query<{ action: string; consent_kind: string | null }>(
    `SELECT action, consent_kind
       FROM public.patient_ai_consent_events
      WHERE patient_id = $1
        AND (action = 'withdrawn' OR $2 = 'note-content'
             OR (notice_version LIKE 'written-note-%') = ($2 = 'written-note'))
      ORDER BY occurred_at DESC, created_at DESC, id DESC
      LIMIT 1`,
    [patientId, purpose],
  );
  return rows[0] ?? null;
}

/**
 * A named patient must have an active append-only grant, not just a flag on
 * this request. The newest event is authoritative: a withdrawal supersedes a
 * grant, and a notice for a different processing boundary is not silently
 * reused after the deployment changes gateways.
 */
export async function patientConsentRefusal(
  actor: Actor,
  patientId: string | null,
  purpose: ConsentUse = 'recording',
): Promise<string | null> {
  if (!patientId) return null;
  const latest = await withActor(actor, tx => latestConsentFor(tx, patientId, purpose));
  const requiredKind = consentKindForCurrentGateway();
  if (latest?.action === 'granted' && latest.consent_kind === requiredKind) return null;
  if (latest?.action === 'withdrawn') {
    return (
      'This patient withdrew consent for AI processing of their encounter. ' +
      'Record a new grant before sending encounter content.'
    );
  }
  if (latest?.action === 'granted') {
    return (
      'The recorded AI consent does not match this deployment\'s current processing boundary. ' +
      'Show the current notice and record a new grant before sending encounter content.'
    );
  }
  return (
    'This patient has no recorded consent for AI processing of their encounter. ' +
    'Confirm the appropriate notice before sending encounter content.'
  );
}
