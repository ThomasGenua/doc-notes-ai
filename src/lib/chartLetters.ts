import { apiPost } from '@/lib/api/client';
import { isCalendarDay } from '@/lib/workNote';
import { clinicDayOfNote } from '@/lib/workNoteVisit';

export interface ChartLetter {
  id: string; patient_id: string; patient_name: string;
  kind: 'referral_letter' | 'work_note' | 'completed_form' | 'lab_requisition'; title: string; text: string;
  file_name: string; recipient: string; content_hash: string; created_at: string;
  source_note_id?: string | null;
}
export interface LetterSummary {
  id: string;
  kind: ChartLetter['kind'];
  title: string;
  created_at: string;
  content_hash: string;
  /** The seen-on day stored with a work note, YYYY-MM-DD. Not the letter text. */
  seen_on?: string | null;
  /** Absence days the clinician entered on a work note. Not the reason. */
  excused_from?: string | null;
  excused_to?: string | null;
  return_on?: string | null;
  /** Employer, school, or specialist. Blank when the letter names nobody. */
  recipient?: string | null;
  /** work, school, or other. Only a work note has one. */
  purpose?: string | null;
  /** Set when a work note's seen-on date was taken from a signed note. Never the note text. */
  source_note_id?: string | null;
  /** Clinic instant of that note. The list uses only its day, never the note text. */
  source_note_created_at?: string | null;
  referral_id?: string | null;
  referral_sent_at?: string | null;
  referral_report_received_at?: string | null;
  referral_acknowledged_at?: string | null;
  referral_provider_confirmed_at?: string | null;
  referral_recipient_confirmed_at?: string | null;
}

/** Labels for the chart list. Times only — never the report summary or the letter text. */
export function referralFollowUpPhrases(row: LetterSummary): string[] {
  if (!row.referral_id) return [];
  const phrases: string[] = [];
  if (row.referral_provider_confirmed_at) phrases.push('Provider accepted the transmission');
  else if (row.referral_sent_at) phrases.push('Marked sent by hand');
  else phrases.push('Not sent');
  if (row.referral_recipient_confirmed_at) phrases.push('Recipient confirmed receipt');
  if (row.referral_acknowledged_at) phrases.push('Report reviewed');
  else if (row.referral_report_received_at) phrases.push('Report arrived');
  return phrases;
}

/** The addressee stored on the letter. Blank means the list names nobody. */
export function letterAddressee(row: { recipient?: string | null }): string | null {
  const name = row.recipient?.trim() ?? '';
  return name || null;
}

/** Work, school, or other activities. A referral letter has no purpose here. */
export function workNotePurpose(row: { kind?: string | null; purpose?: string | null }): 'work' | 'school' | 'other' | null {
  if (row.kind !== 'work_note') return null;
  if (row.purpose === 'work' || row.purpose === 'school' || row.purpose === 'other') return row.purpose;
  return null;
}

/** The seen-on day a work note was written with. Other saved fields stay off the list. */
export function workNoteSeenDay(row: Pick<LetterSummary, 'kind' | 'seen_on'>): string | null {
  if (row.kind !== 'work_note' || !isCalendarDay(row.seen_on)) return null;
  return row.seen_on;
}

/**
 * The absence a work note attests, when both days are real and in order.
 * The return day is included only when it is after that absence. The reason is not here.
 */
export function workNoteAbsence(row: Pick<LetterSummary, 'kind' | 'excused_from' | 'excused_to' | 'return_on'>): { from: string; to: string; returnOn: string | null } | null {
  if (row.kind !== 'work_note' || !isCalendarDay(row.excused_from) || !isCalendarDay(row.excused_to) || row.excused_from > row.excused_to) return null;
  const returnOn = isCalendarDay(row.return_on) && row.return_on > row.excused_to ? row.return_on : null;
  return { from: row.excused_from, to: row.excused_to, returnOn };
}

/**
 * The chart list may say that a work note's date came from a signed note.
 * It never names the note, and it never includes the note's wording.
 */
export function workNoteSourcePhrase(row: Pick<LetterSummary, 'kind' | 'source_note_id'>): string[] {
  if (row.kind !== 'work_note' || !row.source_note_id) return [];
  return ['Date from a signed note'];
}

/** Clinic day of the signed note, when the list was given that instant and nothing else. */
export function workNoteSourceDay(row: Pick<LetterSummary, 'kind' | 'source_note_id' | 'source_note_created_at'>): string | null {
  if (!workNoteSourcePhrase(row).length || !row.source_note_created_at) return null;
  const day = clinicDayOfNote(row.source_note_created_at);
  return day || null;
}

/**
 * A referral letter may name the signed note it was started from.
 * The phrase is the link only. It does not include the note.
 */
export function referralSourcePhrase(row: Pick<LetterSummary, 'kind' | 'source_note_id'>): string[] {
  if (row.kind !== 'referral_letter' || !row.source_note_id) return [];
  return ['Started from a signed note'];
}

/** Clinic day of that note, when the list was given the instant and nothing else. */
export function referralSourceDay(row: Pick<LetterSummary, 'kind' | 'source_note_id' | 'source_note_created_at'>): string | null {
  if (!referralSourcePhrase(row).length || !row.source_note_created_at) return null;
  const day = clinicDayOfNote(row.source_note_created_at);
  return day || null;
}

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
