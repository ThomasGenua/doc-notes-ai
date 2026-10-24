export const AI_CONSENT_NOTICE_VERSION = '2026-09-28';

export type ConsentKind = 'in-canada' | 'cross-border';

export function consentNotice(kind: ConsentKind): string {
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
