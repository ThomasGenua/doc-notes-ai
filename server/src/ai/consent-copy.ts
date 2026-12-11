export const AI_CONSENT_NOTICE_VERSION = '2026-11-17';
export const WRITTEN_NOTE_NOTICE_VERSION = 'written-note-v1';

export type ConsentKind = 'in-canada' | 'cross-border';
export type ConsentPurpose = 'recording' | 'written-note';

export function consentNotice(kind: ConsentKind, purpose: ConsentPurpose = 'recording'): string {
  if (purpose === 'written-note') {
    const location = kind === 'in-canada' ? 'in Canada' : 'outside Canada';
    return `I have the patient's consent to send this note's content to an AI service that processes data ${location} to draft a structured note. If I dictate the note, the service also transcribes my dictation.`;
  }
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
