/** Ask on every export so later edits/regeneration never inherit approval. */
export function confirmAiDraftReview(isAiDraft: boolean, signed: boolean): boolean {
  return !isAiDraft || signed || window.confirm('I have reviewed this AI draft for accuracy');
}

export const SCRIBE_CONSENT_LINE = 'AI scribe consent: Patient informed that an AI scribe would be used to draft this note and gave express verbal consent to recording. Physician to review and edit before signing.';

/** Keep the clinician's edited consent line through regeneration, exactly once. */
export function withScribeConsentLine(text: string, previous?: string): string {
  const line = previous?.split('\n').find(line => line.startsWith('AI scribe consent:')) ?? SCRIBE_CONSENT_LINE;
  const body = text.split('\n').filter(line => !line.startsWith('AI scribe consent:')).join('\n').trimEnd();
  return `${body}\n\n${line}`;
}
