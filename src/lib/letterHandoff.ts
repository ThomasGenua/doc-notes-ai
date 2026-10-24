/** In-memory only. A refresh drops it; the draft itself stays on the server. */
export interface LetterHandoff {
  patientId: string;
  kind: 'referral_letter' | 'work_note';
  draftId?: string;
  letterId?: string;
  /**
   * A signed note on this chart. A referral copies the complaint and reported
   * history only. A work note takes the clinic day only. The plan is never copied.
   */
  sourceNoteId?: string;
}

let pending: LetterHandoff | null = null;

export function setLetterHandoff(value: LetterHandoff): void { pending = value; }

export function takeLetterHandoff(kind: LetterHandoff['kind']): LetterHandoff | null {
  if (!pending || pending.kind !== kind) return null;
  const value = pending;
  pending = null;
  return value;
}
