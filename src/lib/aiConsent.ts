import type { AiBoundary } from '@/lib/api/client';

import type { AiProcessingConsentKind } from './api/database.types';

export type ConsentKind = AiProcessingConsentKind;

export function consentKindOf(boundary: AiBoundary | null): ConsentKind {
  if (boundary?.consentKind === 'us-practice') return 'us-practice';
  return boundary?.residesInCanada ? 'in-canada' : 'cross-border';
}

/**
 * The notice the clinician is confirming they obtained.
 *
 * Two versions, because "we process in Canada" and "this leaves the country"
 * are different disclosures. The default (no boundary loaded, or the previous application platform
 * gateway) is the cross-border text — that is the honest fallback.
 */
export function consentNotice(kind: ConsentKind): string {
  if (kind === 'us-practice') return 'Review the current US practice provider notice before recording consent.';
  if (kind === 'in-canada') {
    return (
      'I acknowledge that this encounter is processed by GPTDoc services hosted in Canada. ' +
      'Audio is used for transcription and is deleted after transcription completes.'
    );
  }
  return (
    "I have obtained the patient's consent to record this encounter and send " +
    "the recording — the patient's voice and what was said — to an AI service " +
    'that processes data outside Canada, for transcription and note drafting.'
  );
}
