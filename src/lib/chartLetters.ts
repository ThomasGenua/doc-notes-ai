import { apiPost } from '@/lib/api/client';

export interface ChartLetter {
  id: string; patient_id: string; patient_name: string;
  kind: 'referral_letter' | 'work_note' | 'completed_form'; title: string; text: string;
  file_name: string; recipient: string; content_hash: string; created_at: string;
}
export type LetterSummary = Pick<ChartLetter, 'id' | 'kind' | 'title' | 'created_at' | 'content_hash'>;
export interface LetterSnapshot {
  patientId: string; kind: ChartLetter['kind']; title: string; text: string; fileName: string; recipient: string;
  documentLanguage?: 'en' | 'fr';
  contactId?: string | null;
  attachmentIds?: string[];
  fields?: Record<string, unknown>;
  sourceNoteId?: string | null;
  derivedFromId?: string | null;
  templateId?: string | null;
  templateVersion?: number | null;
  templateName?: string;
  applySignature?: boolean;
  draftId?: string | null;
}

/** Keep the same request ID after an ambiguous response; never reuse it for an edit. */
export function letterSnapshotSaver() {
  const attempts = new Map<string, { id: string; row?: ChartLetter; pending?: Promise<ChartLetter> }>();
  return async (snapshot: LetterSnapshot): Promise<ChartLetter> => {
    const key = JSON.stringify(snapshot);
    const attempt = attempts.get(key) ?? { id: crypto.randomUUID() };
    attempts.set(key, attempt);
    if (attempt.row) return attempt.row;
    if (attempt.pending) return attempt.pending;
    attempt.pending = (async () => {
      const result = await apiPost<ChartLetter>('/clinical/letters/save', { id: attempt.id, ...snapshot });
      if (result.error || !result.data) throw new Error(result.error?.message ?? 'Letter save could not be confirmed');
      attempt.row = result.data;
      return result.data;
    })().finally(() => { attempt.pending = undefined; });
    return attempt.pending;
  };
}
