import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { apiPost } from '@/lib/api/client';
import { letterAddressee, referralFollowUpPhrases, referralSourceDay, referralSourcePhrase, workNoteAbsence, workNotePurpose, workNoteSeenDay, workNoteSourceDay, workNoteSourcePhrase, type ChartLetter, type LetterSummary } from '@/lib/chartLetters';
import type { Translate } from '@/lib/uiMessages';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { formatClinicTime, formatDocumentCalendarDate } from '@/lib/clinicTime';
import { setLetterHandoff } from '@/lib/letterHandoff';
import { LetterReleaseCard } from './LetterReleaseCard';
import { LinkedReferral } from './LinkedReferral';
import { unsavedWork } from '@/lib/unsavedWork';

interface DraftItem {
  id: string;
  kind: 'referral_letter' | 'work_note';
  title: string;
  recipient?: string | null;
  purpose?: string | null;
  updated_at: string;
  created_at: string;
  seen_on?: string | null;
  excused_from?: string | null;
  excused_to?: string | null;
  return_on?: string | null;
  source_note_id?: string | null;
  source_note_created_at?: string | null;
}

export function ChartLetterHistory({ patientId, onOpenLetter }: { patientId: string; onOpenLetter?: (kind: 'referral_letter' | 'work_note') => void }) {
  const ui = useUiTranslation();
  const [items, setItems] = useState<LetterSummary[]>([]);
  const [drafts, setDrafts] = useState<DraftItem[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [selected, setSelected] = useState<ChartLetter | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const generation = useRef({ value: 0 });
  const patient = useRef(patientId); patient.current = patientId;
  const load = async (before: string | null = null) => {
    const request = ++generation.current.value;
    setLoading(true); setError(null);
    const [letters, openDrafts] = await Promise.all([
      apiPost<{ items: LetterSummary[]; next: string | null }>('/clinical/letters/list', { patientId, before, q: query, kind: kind || null, from: from || null, to: to || null }),
      before ? Promise.resolve({ data: { items: drafts }, error: null }) : apiPost<{ items: DraftItem[] }>('/clinical/letters/draft-list', { patientId, kind: kind || null, q: query, from: from || null, to: to || null }),
    ]);
    if (request !== generation.current.value || patient.current !== patientId) return;
    if (letters.error || !letters.data) setError(letters.error?.message ?? ui('Could not load saved letters'));
    else {
      setItems(previous => before ? [...previous, ...letters.data!.items] : letters.data!.items);
      setNext(letters.data.next);
      if (!before && openDrafts.data) setDrafts(openDrafts.data.items);
    }
    setLoading(false);
  };
  useEffect(() => {
    const counter = generation.current;
    setItems([]); setSelected(null); setNext(null); setDrafts([]);
    void load();
    return () => { counter.value++; };
    // Filters are applied by the Search button so a keystroke does not race a chart change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId]);
  const open = async (id: string) => {
    if (unsavedWork.hasDirty() && !await unsavedWork.request(() => {})) return;
    const request = ++generation.current.value;
    setLoading(true); setError(null); setSelected(null);
    const result = await apiPost<ChartLetter>('/clinical/letters/get', { patientId, id });
    if (request !== generation.current.value || patient.current !== patientId) return;
    if (result.error || !result.data) setError(result.error?.message ?? ui('Could not load saved letters'));
    else setSelected(result.data);
    setLoading(false);
  };
  const openDraft = (item: DraftItem) => {
    setLetterHandoff({ patientId, kind: item.kind, draftId: item.id });
    onOpenLetter?.(item.kind);
  };
  const newDraft = (letter: ChartLetter) => {
    if (letter.kind !== 'referral_letter' && letter.kind !== 'work_note') return;
    setLetterHandoff({ patientId, kind: letter.kind, letterId: letter.id });
    onOpenLetter?.(letter.kind);
  };
  const startForChart = (kind: 'referral_letter' | 'work_note') => {
    setLetterHandoff({ patientId, kind });
    onOpenLetter?.(kind);
  };
  return <section className="space-y-3" aria-label={ui('Saved letters')}>
    <p className="text-sm text-muted-foreground">{ui('Exact saved copies of referral letters and work or school notes. Saving is not proof of delivery.')}</p>
    {onOpenLetter && (
      <div className="space-y-2">
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" onClick={() => startForChart('referral_letter')}>{ui('Write a referral for this patient')}</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => startForChart('work_note')}>{ui('Write a work or school note for this patient')}</Button>
        </div>
        <p className="text-xs text-muted-foreground">{ui('This starts a new letter for this chart. It does not copy a note, and it does not save or send anything.')}</p>
      </div>
    )}
    <div className="flex flex-wrap gap-2">
      <Input aria-label={ui('Search letters')} value={query} onChange={event => setQuery(event.target.value)} className="max-w-xs" />
      <select aria-label={ui('Document type')} value={kind} onChange={event => setKind(event.target.value)} className="rounded border bg-background px-2 text-sm">
        <option value="">{ui('All types')}</option>
        <option value="referral_letter">{ui('Referral')}</option>
        <option value="work_note">{ui('Work or school note')}</option>
        <option value="completed_form">{ui('Completed form')}</option>
        <option value="lab_requisition">{ui('Lab requisition')}</option>
      </select>
      <Input aria-label={ui('From date')} type="date" value={from} onChange={event => setFrom(event.target.value)} className="max-w-[11rem]" />
      <Input aria-label={ui('To date')} type="date" value={to} onChange={event => setTo(event.target.value)} className="max-w-[11rem]" />
      <Button variant="outline" size="sm" disabled={loading} onClick={() => void load()}>{ui('Search letters')}</Button>
      <p className="w-full text-xs text-muted-foreground">{ui('From and to include a saved copy or a draft in that range, a work or school note whose seen-on day is in that range, and one whose absence or return day meets that range.')}</p>
      <p className="w-full text-xs text-muted-foreground">{ui('Search and document type apply to drafts and saved copies. Search uses the title and recipient, not the letter text.')}</p>
    </div>
    {error && <div role="alert" className="text-destructive">{error}</div>}
    {loading && <p role="status">{ui('Loading…')}</p>}
    <div>
      <h2 className="text-sm font-medium">{ui('Drafts')}</h2>
      {!drafts.length && !from && !to && <p className="text-sm text-muted-foreground">{ui('No saved letters yet')}</p>}
      <ul className="space-y-2">{drafts.map(item => <li key={item.id}>
        <Button variant="outline" className="h-auto whitespace-normal text-left justify-start" onClick={() => openDraft(item)}>
          {ui('Resume draft')} · {item.title || item.kind} · {formatClinicTime(new Date(item.updated_at), 'PP p')}{addresseeLine(item, ui)}{purposeLine(item, ui)}{draftSeenLine(item, ui)}{absenceLine(item, ui)}{sourceLine(item, ui)}
        </Button>
      </li>)}</ul>
    </div>
    <div>
      <h2 className="text-sm font-medium">{ui('Saved copies')}</h2>
      {!loading && !error && !items.length && <p>{ui('No saved letters yet')}</p>}
      <ul className="space-y-2">{items.map(item => <li key={item.id}>
        <Button variant="outline" className="h-auto whitespace-normal text-left justify-start w-full" disabled={loading} onClick={() => void open(item.id)}>
          {item.title} · {formatClinicTime(new Date(item.created_at), 'PP p')}{addresseeLine(item, ui)}{purposeLine(item, ui)}{seenLine(item, ui)}{absenceLine(item, ui)}{followUpLine(item, ui)}{sourceLine(item, ui)}
        </Button>
      </li>)}</ul>
    </div>
    {next && <Button variant="outline" disabled={loading} onClick={() => void load(next)}>{ui('Load more')}</Button>}
    {selected && selected.kind !== 'completed_form' && <>
      <LetterReleaseCard key={selected.id} document={{ text: selected.text, patientId: selected.patient_id, patientName: selected.patient_name }}
        savedDocumentId={selected.id} onTextChange={() => undefined} auditKind={selected.kind}
        subjectLine={selected.title} fileName={selected.file_name} printTitle={selected.title}
        faxSubject={selected.title} faxRecipient={selected.recipient} faxKind={selected.kind === 'referral_letter' ? 'referral' : selected.kind === 'lab_requisition' ? 'other' : 'letter'}
        emptyTitle="" emptyHint="" />
      {selected.kind !== 'lab_requisition' && <Button type="button" variant="outline" size="sm" onClick={() => newDraft(selected)}>{ui('Create a new draft from this copy')}</Button>}
      {(selected.kind === 'work_note' || selected.kind === 'referral_letter') && selected.source_note_id && (
        <p className="text-sm text-muted-foreground">{openSourceLine(items.find(item => item.id === selected.id), selected.kind, ui)}</p>
      )}
      {selected.kind === 'referral_letter' && <LinkedReferral patientId={patientId} letterId={selected.id} onUpdated={(id, followUp) => {
        setItems(current => current.map(item => item.id === id ? { ...item, ...followUp } : item));
      }} />}
    </>}
    {selected && selected.kind === 'completed_form' && <pre className="whitespace-pre-wrap rounded border p-3 text-sm">{selected.text}</pre>}
    {selected && <Button type="button" variant="outline" size="sm" onClick={() => void (async () => {
        const result = await apiPost<{ pdfBase64: string; fileName: string }>('/clinical/letters/pdf', { patientId, id: selected.id });
        if (!result.data) return;
        const bytes = Uint8Array.from(atob(result.data.pdfBase64), char => char.charCodeAt(0));
        const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
        const link = document.createElement('a'); link.href = url; link.download = result.data.fileName; link.click(); URL.revokeObjectURL(url);
      })()}>{ui('Download PDF')}</Button>}
  </section>;
}

function addresseeLine(item: { recipient?: string | null }, ui: Translate): string {
  const name = letterAddressee(item);
  if (!name) return '';
  return ` · ${ui('To {name}', { name })}`;
}

function purposeLine(item: { kind?: string | null; purpose?: string | null }, ui: Translate): string {
  switch (workNotePurpose(item)) {
    case 'work': return ` · ${ui('For work')}`;
    case 'school': return ` · ${ui('For school')}`;
    case 'other': return ` · ${ui('For usual activities')}`;
    default: return '';
  }
}

function seenLine(item: LetterSummary, ui: Translate): string {
  const day = workNoteSeenDay(item);
  if (!day) return '';
  return ` · ${ui('Seen {date}', { date: formatDocumentCalendarDate(day) })}`;
}

function draftSeenLine(item: DraftItem, ui: Translate): string {
  const day = workNoteSeenDay({ kind: item.kind, seen_on: item.seen_on });
  if (!day) return '';
  return ` · ${ui('Seen {date}', { date: formatDocumentCalendarDate(day) })}`;
}

function absenceLine(item: Pick<LetterSummary, 'kind' | 'excused_from' | 'excused_to' | 'return_on'>, ui: Translate): string {
  const absence = workNoteAbsence(item);
  if (!absence) return '';
  const range = ui('Excused {from} to {to}', { from: formatDocumentCalendarDate(absence.from), to: formatDocumentCalendarDate(absence.to) });
  if (!absence.returnOn) return ` · ${range}`;
  return ` · ${range} · ${ui('Return {date}', { date: formatDocumentCalendarDate(absence.returnOn) })}`;
}

function followUpLine(item: LetterSummary, ui: Translate): string {
  const phrases = referralFollowUpPhrases(item);
  if (!phrases.length) return '';
  return ` · ${phrases.map(phrase => translateFollowUp(phrase, ui)).join(' · ')}`;
}

function openSourceLine(item: LetterSummary | undefined, kind: 'work_note' | 'referral_letter', ui: Translate): string {
  if (kind === 'referral_letter') {
    const day = item ? referralSourceDay(item) : null;
    if (!day) return ui('Started from a signed note. The plan was not copied.');
    return ui('Started from the signed note of {date}. The plan was not copied.', { date: formatDocumentCalendarDate(day) });
  }
  const day = item ? workNoteSourceDay(item) : null;
  if (!day) return ui('Date from a signed note. None of that note is copied into this letter.');
  return ui('Date from the signed note of {date}. None of that note is copied into this letter.', { date: formatDocumentCalendarDate(day) });
}

function sourceLine(item: Pick<LetterSummary, 'kind' | 'source_note_id' | 'source_note_created_at'>, ui: Translate): string {
  if (workNoteSourcePhrase(item).length) {
    const day = workNoteSourceDay(item);
    if (!day) return ` · ${ui('Date from a signed note')}`;
    return ` · ${ui('Date from the signed note of {date}', { date: formatDocumentCalendarDate(day) })}`;
  }
  if (!referralSourcePhrase(item).length) return '';
  const day = referralSourceDay(item);
  if (!day) return ` · ${ui('Started from a signed note')}`;
  return ` · ${ui('Started from the signed note of {date}', { date: formatDocumentCalendarDate(day) })}`;
}

function translateFollowUp(phrase: string, ui: Translate): string {
  switch (phrase) {
    case 'Not sent': return ui('Not sent');
    case 'Marked sent by hand': return ui('Marked sent by hand');
    case 'Provider accepted the transmission': return ui('Provider accepted the transmission');
    case 'Recipient confirmed receipt': return ui('Recipient confirmed receipt');
    case 'Report arrived': return ui('Report arrived');
    case 'Report reviewed': return ui('Report reviewed');
    default: return phrase;
  }
}
