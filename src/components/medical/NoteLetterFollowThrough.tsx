import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { apiPost } from '@/lib/api/client';
import { letterAddressee, referralFollowUpPhrases, workNoteAbsence, workNotePurpose, workNoteSeenDay, type LetterSummary } from '@/lib/chartLetters';
import { formatClinicTime, formatDocumentCalendarDate } from '@/lib/clinicTime';
import { setLetterHandoff } from '@/lib/letterHandoff';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import type { Translate } from '@/lib/uiMessages';

type LetterKind = 'referral_letter' | 'work_note';

interface NoteDraft {
  id: string;
  kind: LetterKind;
  title: string;
  recipient?: string | null;
  updated_at: string;
  seen_on?: string | null;
  excused_from?: string | null;
  excused_to?: string | null;
  return_on?: string | null;
  purpose?: string | null;
}

interface NoteDocuments {
  drafts: NoteDraft[];
  saved: LetterSummary[];
  moreDrafts?: boolean;
  moreSaved?: boolean;
}

/**
 * Letters that name this note as their source. The list has no letter body
 * and no note text. Opening a row only navigates. A failed read is not "none".
 */
export function NoteLetterFollowThrough({ patientId, noteId, onOpenLetter, onStartReferral, onStartWorkNote }: {
  patientId: string;
  noteId: string;
  onOpenLetter?: (kind: LetterKind) => void;
  /** Starts a letter from this signed note. It does not save or send one. */
  onStartReferral?: () => void;
  onStartWorkNote?: () => void;
}) {
  const ui = useUiTranslation();
  const [epoch, setEpoch] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [documents, setDocuments] = useState<NoteDocuments | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const result = await apiPost<NoteDocuments>('/clinical/letters/draft-for-note', { patientId, noteId });
        if (cancelled) return;
        const documents = readDocuments(result.data);
        if (result.error || !documents) {
          setDocuments(null);
          setError(true);
        } else {
          setDocuments(documents);
          setError(false);
        }
      } catch {
        if (!cancelled) {
          setDocuments(null);
          setError(true);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [patientId, noteId, epoch]);

  const openDraft = (item: NoteDraft) => {
    setLetterHandoff({ patientId, kind: item.kind, draftId: item.id });
    onOpenLetter?.(item.kind);
  };
  const openSaved = (item: LetterSummary) => {
    if (item.kind !== 'referral_letter' && item.kind !== 'work_note') return;
    setLetterHandoff({ patientId, kind: item.kind, letterId: item.id });
    onOpenLetter?.(item.kind);
  };

  return <section className="space-y-3" aria-label={ui('Documents from this note')}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-medium">{ui('Documents from this note')}</h3>
      <Button type="button" variant="outline" size="sm" disabled={loading} onClick={() => setEpoch(value => value + 1)}>
        {ui('Refresh documents from this note')}
      </Button>
    </div>
    <p className="text-xs text-muted-foreground">{ui('These documents were started from this note. Opening one does not save or send it.')}</p>
    <p className="text-xs text-muted-foreground">{ui('Chart-wide letters stay in Finish this visit.')}</p>
    <p className="text-xs text-muted-foreground">{ui('A saved copy is not a sent referral.')}</p>
    {(onStartReferral || onStartWorkNote) && (
      <div className="flex flex-wrap gap-2">
        {onStartReferral && <Button type="button" size="sm" onClick={onStartReferral}>{ui('Prepare referral letter')}</Button>}
        {onStartWorkNote && <Button type="button" size="sm" variant="outline" onClick={onStartWorkNote}>{ui('Prepare work or school note')}</Button>}
      </div>
    )}
    {onStartReferral && <p className="text-xs text-muted-foreground">{ui('From this signed note. The plan is not copied. The assessment is included only if you tick it on the letter.')}</p>}
    {onStartWorkNote && <p className="text-xs text-muted-foreground">{ui('From this signed note. Only the seen-on day is used. Findings, assessment, and plan are not copied.')}</p>}
    {loading ? <p role="status">{ui('Checking documents from this note…')}</p>
      : error || !documents ? <p role="alert">{ui('Documents from this note could not be checked. Do not treat that as none.')}</p>
        : <>
          {!documents.drafts.length && !documents.saved.length && <p>{ui('No letter has been started from this note.')}</p>}
          {documents.drafts.length > 0 && <div className="space-y-2">
            <h4 className="text-sm font-medium">{ui('Drafts from this note')}</h4>
            <ul className="space-y-2">{documents.drafts.map(item => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>{describe(item, item.updated_at, ui)}</span>
              {onOpenLetter && <Button type="button" size="sm" variant="outline" onClick={() => openDraft(item)}>{ui('Open draft')}</Button>}
            </li>)}</ul>
          </div>}
          {documents.saved.length > 0 && <div className="space-y-2">
            <h4 className="text-sm font-medium">{ui('Saved copies from this note')}</h4>
            <ul className="space-y-2">{documents.saved.map(item => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>{describe(item, item.created_at, ui)}{followUp(item, ui)}</span>
              {onOpenLetter && <Button type="button" size="sm" variant="outline" onClick={() => openSaved(item)}>{ui('Open saved copy')}</Button>}
            </li>)}</ul>
          </div>}
          {(documents.moreDrafts || documents.moreSaved) && <p className="text-sm">{ui('More documents from this note remain. This list may be incomplete.')}</p>}
        </>}
  </section>;
}

function readDocuments(value: NoteDocuments | null | undefined): NoteDocuments | null {
  if (!value || !Array.isArray(value.drafts) || !Array.isArray(value.saved)) return null;
  const drafts: NoteDraft[] = [];
  for (const item of value.drafts) {
    const row = readRow(item);
    if (!row || typeof item.updated_at !== 'string') return null;
    drafts.push({ ...row, updated_at: item.updated_at });
  }
  const saved: LetterSummary[] = [];
  for (const item of value.saved) {
    const row = readRow(item);
    if (!row || typeof item.created_at !== 'string' || typeof item.content_hash !== 'string' && item.content_hash != null) return null;
    saved.push({
      ...row,
      content_hash: typeof item.content_hash === 'string' ? item.content_hash : '',
      created_at: item.created_at,
      referral_id: nullableString(item.referral_id),
      referral_sent_at: nullableString(item.referral_sent_at),
      referral_report_received_at: nullableString(item.referral_report_received_at),
      referral_acknowledged_at: nullableString(item.referral_acknowledged_at),
      referral_provider_confirmed_at: nullableString(item.referral_provider_confirmed_at),
      referral_recipient_confirmed_at: nullableString(item.referral_recipient_confirmed_at),
    });
  }
  return { drafts, saved, moreDrafts: value.moreDrafts === true, moreSaved: value.moreSaved === true };
}

function readRow(item: { id?: unknown; kind?: unknown; title?: unknown; recipient?: unknown; seen_on?: unknown; excused_from?: unknown; excused_to?: unknown; return_on?: unknown; purpose?: unknown; text?: unknown; fields?: unknown; notes?: unknown } | null): {
  id: string; kind: LetterKind; title: string; recipient: string | null; seen_on: string | null;
  excused_from: string | null; excused_to: string | null; return_on: string | null; purpose: string | null;
} | null {
  if (!item || typeof item.id !== 'string' || (item.kind !== 'referral_letter' && item.kind !== 'work_note')) return null;
  if ('text' in item && item.text != null && item.text !== '') return null;
  if ('fields' in item && item.fields != null) return null;
  if ('notes' in item && item.notes != null) return null;
  if (item.title != null && typeof item.title !== 'string') return null;
  return {
    id: item.id,
    kind: item.kind,
    title: typeof item.title === 'string' ? item.title : '',
    recipient: nullableString(item.recipient),
    seen_on: nullableString(item.seen_on),
    excused_from: nullableString(item.excused_from),
    excused_to: nullableString(item.excused_to),
    return_on: nullableString(item.return_on),
    purpose: nullableString(item.purpose),
  };
}

function nullableString(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

function describe(item: Pick<LetterSummary, 'kind' | 'title' | 'recipient' | 'seen_on' | 'excused_from' | 'excused_to' | 'return_on' | 'purpose'>, when: string, ui: Translate): string {
  const name = letterAddressee(item);
  const purpose = workNotePurpose(item);
  const seen = workNoteSeenDay({ kind: item.kind, seen_on: item.seen_on });
  const absence = workNoteAbsence(item);
  const parts = [
    item.kind === 'work_note' ? ui('Work or school note') : item.kind === 'completed_form' ? ui('Completed form') : ui('Referral letter'),
    item.title,
    name ? ui('To {name}', { name }) : '',
    purpose === 'work' ? ui('For work') : purpose === 'school' ? ui('For school') : purpose === 'other' ? ui('For usual activities') : '',
    seen ? ui('Seen {date}', { date: formatDocumentCalendarDate(seen) }) : '',
    absence ? ui('Excused {from} to {to}', { from: formatDocumentCalendarDate(absence.from), to: formatDocumentCalendarDate(absence.to) }) : '',
    absence?.returnOn ? ui('Return {date}', { date: formatDocumentCalendarDate(absence.returnOn) }) : '',
    formatClinicTime(new Date(when), 'PP p'),
  ].filter(Boolean);
  return parts.join(' · ');
}

function followUp(item: LetterSummary, ui: Translate): string {
  const phrases = referralFollowUpPhrases(item).map(phrase => {
    switch (phrase) {
      case 'Not sent': return ui('Not sent');
      case 'Marked sent by hand': return ui('Marked sent by hand');
      case 'Provider accepted the transmission': return ui('Provider accepted the transmission');
      case 'Recipient confirmed receipt': return ui('Recipient confirmed receipt');
      case 'Report arrived': return ui('Report arrived');
      case 'Report reviewed': return ui('Report reviewed');
      default: return '';
    }
  }).filter(Boolean);
  return phrases.length ? ` · ${phrases.join(' · ')}` : '';
}
