import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { apiPost } from '@/lib/api/client';
import type { ChartLetter, LetterSummary } from '@/lib/chartLetters';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { formatClinicTime } from '@/lib/clinicTime';
import { LetterReleaseCard } from './LetterReleaseCard';

export function ChartLetterHistory({ patientId }: { patientId: string }) {
  const ui = useUiTranslation();
  const [items, setItems] = useState<LetterSummary[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [selected, setSelected] = useState<ChartLetter | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const generation = useRef({ value: 0 });
  const patient = useRef(patientId); patient.current = patientId;
  const load = async (before: string | null = null) => {
    const request = ++generation.current.value;
    setLoading(true); setError(null);
    const result = await apiPost<{ items: LetterSummary[]; next: string | null }>('/clinical/letters/list', { patientId, before });
    if (request !== generation.current.value || patient.current !== patientId) return;
    if (result.error || !result.data) setError(result.error?.message ?? ui('Could not load saved letters'));
    else { setItems(previous => before ? [...previous, ...result.data!.items] : result.data!.items); setNext(result.data.next); }
    setLoading(false);
  };
  useEffect(() => {
    const counter = generation.current;
    setItems([]); setSelected(null); setNext(null);
    void load();
    return () => { counter.value++; };
    // Each request is scoped to this chart; an old response cannot enter a new one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId]);
  const open = async (id: string) => {
    const request = ++generation.current.value;
    setLoading(true); setError(null); setSelected(null);
    const result = await apiPost<ChartLetter>('/clinical/letters/get', { patientId, id });
    if (request !== generation.current.value || patient.current !== patientId) return;
    if (result.error || !result.data) setError(result.error?.message ?? ui('Could not load saved letters'));
    else setSelected(result.data);
    setLoading(false);
  };
  return <section className="space-y-3" aria-label={ui('Saved letters')}>
    <p className="text-sm text-muted-foreground">{ui('Exact saved copies of referral letters and work or school notes. Saving is not proof of delivery.')}</p>
    <Button variant="outline" size="sm" disabled={loading} onClick={() => void load()}>{ui('Refresh')}</Button>
    {error && <div role="alert" className="text-destructive">{error}</div>}
    {loading && <p role="status">{ui('Loading…')}</p>}
    {!loading && !error && !items.length && <p>{ui('No saved letters yet')}</p>}
    <ul className="space-y-2">{items.map(item => <li key={item.id}>
      <Button variant="outline" className="h-auto whitespace-normal text-left justify-start w-full" disabled={loading} onClick={() => void open(item.id)}>
        {item.title} · {formatClinicTime(new Date(item.created_at), 'PP p')}
      </Button>
    </li>)}</ul>
    {next && <Button variant="outline" disabled={loading} onClick={() => void load(next)}>{ui('Load more')}</Button>}
    {selected && <LetterReleaseCard key={selected.id} document={{ text: selected.text, patientId: selected.patient_id, patientName: selected.patient_name }}
      savedDocumentId={selected.id} onTextChange={() => undefined} auditKind={selected.kind}
      subjectLine={selected.title} fileName={selected.file_name} printTitle={selected.title}
      faxSubject={selected.title} faxRecipient={selected.recipient} faxKind={selected.kind === 'referral_letter' ? 'referral' : 'letter'}
      emptyTitle="" emptyHint="" />}
  </section>;
}
