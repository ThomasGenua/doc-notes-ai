/** In-memory only. A refresh drops it; the draft itself stays on the server. */
export interface LetterHandoff {
  patientId: string;
  kind: 'referral_letter' | 'work_note';
  draftId?: string;
  letterId?: string;
}

let pending: LetterHandoff | null = null;

export function setLetterHandoff(value: LetterHandoff): void { pending = value; }

export function takeLetterHandoff(kind: LetterHandoff['kind']): LetterHandoff | null {
  if (!pending || pending.kind !== kind) return null;
  const value = pending;
  pending = null;
  return value;
}
