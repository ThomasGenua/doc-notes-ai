import type { AiBoundary } from '@/lib/api/client';

export type ConsentKind = 'in-canada' | 'cross-border';

export function consentKindOf(boundary: AiBoundary | null): ConsentKind {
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
  if (kind === 'in-canada') {
    return (
      "I have obtained the patient's express verbal consent to record this encounter and use an AI scribe. " +
      'This encounter is processed by GPTDoc services hosted in Canada. ' +
      'Audio is used for transcription and is deleted after transcription completes.'
    );
  }
  return (
    "I have obtained the patient's express verbal consent to record this encounter and send " +
    "the recording — the patient's voice and what was said — to an AI service " +
    'that processes data outside Canada, for transcription and note drafting.'
  );
}
