import { practiceBoundary } from './us-boundary.js';
import { practiceCodingJurisdiction } from './practiceJurisdiction.js';
import { withActor, type Actor } from '../db.js';
import { gatewayResidesInCanada } from './boundary.js';
import type { ConsentKind } from './consent-copy.js';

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

/**
 * A named patient must have an active append-only grant, not just a flag on
 * this request. The newest event is authoritative: a withdrawal supersedes a
 * grant, and a notice for a different processing boundary is not silently
 * reused after the deployment changes gateways.
 *
 * A null id means there is nothing here to check, not that the request is
 * allowed. Whether a caller may decline to name a patient is a question about
 * what they are sending, and only the route knows that: an encounter function
 * always has a patient and is refused without one (ai/routes.ts), while
 * dictation into a scratchpad genuinely has no chart to read
 * (ai/transcribe.ts). Deciding it here would answer both with one rule and get
 * one of them wrong — which is how the gap started, with the check documented
 * as applying "when a patient is named" and every /ai function inheriting that.
 */
export async function patientConsentRefusal(
  actor: Actor,
  patientId: string | null,
): Promise<string | null> {
  if (!patientId) return null;
  // Do not let an unscoped deployment reuse another physician's consent.
  const owned = await withActor(actor, async tx => (await tx.query(
    'SELECT id FROM public.patients WHERE id = $1 AND physician_id = $2 AND archived_at IS NULL',
    [patientId, actor.userId],
  )).rowCount);
  if (!owned) return 'Patient is not available in your active charts';
  const latest = await withActor(actor, async (tx) => {
    const { rows } = await tx.query<{ action: string; consent_kind: string | null; notice_version: string }>(
      `SELECT action, consent_kind, notice_version
         FROM public.patient_ai_consent_events
        WHERE patient_id = $1
        ORDER BY occurred_at DESC, created_at DESC, id DESC
        LIMIT 1`,
      [patientId],
    );
    return rows[0] ?? null;
  });
  const country = await practiceCodingJurisdiction(actor);
  const boundary = practiceBoundary(country);
  if (latest?.action === 'granted' && latest.consent_kind === boundary.consentKind
      && (country !== 'US' || latest.notice_version === boundary.consentNoticeVersion)) return null;
  if (latest?.action === 'withdrawn') {
    return (
      'This patient withdrew consent for AI processing of their encounter. ' +
      'Record a new grant on the chart before sending audio or a transcript to the gateway.'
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
    'Record it on the chart before sending audio or a transcript to the gateway.'
  );
}
