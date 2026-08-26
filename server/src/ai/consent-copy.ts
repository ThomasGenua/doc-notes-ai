export const AI_CONSENT_NOTICE_VERSION = '2026-08-24';

export type ConsentKind = 'in-canada' | 'cross-border';

export function consentNotice(kind: ConsentKind): string {
  if (kind === 'in-canada') {
    return (
      "I have obtained the patient's consent to record this encounter and send " +
      'the recording to an AI service hosted in Canada for transcription and note drafting.'
    );
  }
  return (
    "I have obtained the patient's consent to record this encounter and send " +
    "the recording — the patient's voice and what was said — to an AI service " +
    'that processes data outside Canada, for transcription and note drafting.'
  );
}
