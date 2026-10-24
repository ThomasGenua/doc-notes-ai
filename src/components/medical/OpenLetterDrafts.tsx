import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { apiPost } from '@/lib/api/client';
import { letterAddressee, workNotePurpose } from '@/lib/chartLetters';
import { formatClinicTime } from '@/lib/clinicTime';
import { useUiTranslation } from '@/hooks/useUiTranslation';

interface OpenDraft {
  id: string;
  patient_id: string;
  patient_name: string;
  kind: 'referral_letter' | 'work_note';
  title: string;
  recipient?: string | null;
  purpose?: string | null;
  updated_at: string;
}

/**
 * Letter drafts updated today. Separate from the documentation check:
 * opening a row only navigates, and an empty or failed read never clears the day.
 */
export function OpenLetterDrafts({ onOpenDraft }: {
  onOpenDraft?: (kind: 'referral_letter' | 'work_note', patientId: string, draftId: string) => void;
}) {
  const ui = useUiTranslation();
  const [epoch, setEpoch] = useState(0);
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<OpenDraft[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void (async () => {
      const result = await apiPost<{ items: OpenDraft[] }>('/clinical/letters/draft-today', {});
      if (cancelled) return;
      if (result.error || !result.data) {
        setItems(null);
        setError(true);
      } else {
        setItems(result.data.items);
        setError(false);
      }
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [epoch]);

  return <Card>
    <CardHeader className="flex flex-row items-center justify-between gap-2">
      <CardTitle className="text-base">{ui('Unsaved letters from today')}</CardTitle>
      <Button type="button" variant="outline" size="sm" disabled={loading} onClick={() => setEpoch(value => value + 1)}>
        {ui('Refresh unsaved letters')}
      </Button>
    </CardHeader>
    <CardContent className="space-y-2">
      <p className="text-xs text-muted-foreground">{ui('These drafts were updated today and are still open. Opening one does not save or send it.')}</p>
      <p className="text-xs text-muted-foreground">{ui('This list is not part of the documentation check above.')}</p>
      {loading ? <p role="status">{ui('Checking unsaved letters…')}</p>
        : error || !items ? <p role="alert">{ui('Unsaved letters could not be checked. Do not treat that as none. Refresh to retry.')}</p>
          : <>
            {!items.length && <p>{ui('No unsaved letters were updated today.')}</p>}
            <ul className="space-y-2">{items.map(item => {
              const name = letterAddressee(item);
              const purpose = workNotePurpose(item);
              return <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>
                  <span translate="no">{item.patient_name}</span>
                  {' · '}{item.kind === 'work_note' ? ui('Work or school note') : ui('Referral letter')}
                  {item.title ? <> · <span translate="no">{item.title}</span></> : null}
                  {name ? <> · {ui('To {name}', { name })}</> : null}
                  {purpose === 'work' ? <> · {ui('For work')}</> : null}
                  {purpose === 'school' ? <> · {ui('For school')}</> : null}
                  {purpose === 'other' ? <> · {ui('For usual activities')}</> : null}
                  {' · '}{formatClinicTime(new Date(item.updated_at), 'PP p')}
                </span>
                {onOpenDraft && <Button type="button" size="sm" variant="outline" onClick={() => onOpenDraft(item.kind, item.patient_id, item.id)}>{ui('Open draft')}</Button>}
              </li>;
            })}</ul>
          </>}
    </CardContent>
  </Card>;
}
