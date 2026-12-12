import { useState } from 'react';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { apiPost } from '@/lib/api/client';
import { Button } from '@/components/ui/button';
type Data = {
  calls: Array<{ id: string; phone: string; reason: string; created_at: string }>;
  accounts: Array<{
    id: string;
    patient: string;
    stage: string;
    kind: string;
    reference: string | null;
    day: string;
  }>;
  more: boolean;
};
export function ReceptionRequests({
  practiceId,
  clinicians,
  onBook,
}: {
  practiceId: string;
  clinicians: { id: string; name: string }[];
  onBook: (id: string) => void;
}) {
  const ui = useUiTranslation();
  const [selected, setSelected] = useState(clinicians[0]?.id ?? '');
  const [result, setResult] = useState<Data | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [confirm, setConfirm] = useState('');
  async function load(handled?: string) {
    setBusy(true);
    setFailed(false);
    setConfirm('');
    setResult(null);
    try {
      const response = await apiPost<Data>('/front-desk/reception', {
        practiceId,
        clinicianId: selected,
        handled,
      });
      if (response.data) setResult(response.data);
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="rounded-lg border bg-card p-4 text-sm">
      <summary className="cursor-pointer font-medium">{ui('Phone requests and billing follow-up')}</summary>
      <fieldset className="mt-3 space-y-2" disabled={busy}>
        <div className="flex flex-wrap gap-2">
          <select
            className="rounded border bg-background p-2"
            aria-label={ui('Clinician')}
            value={selected}
            onChange={(e) => {
              setSelected(e.target.value);
              setResult(null);
              setConfirm('');
            }}
          >
            {clinicians.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <Button variant="outline" disabled={!selected} onClick={() => load()}>
            {ui('Load recent items')}
          </Button>
        </div>
        {failed && <p role="alert">{ui('Could not load requests.')}</p>}
        {result && (
          <>
            <p className="text-muted-foreground">
              {ui('Verify the caller before changing a booking. Closing a request only clears the callback.')}
            </p>
            {result.calls.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center gap-3 border-t py-2">
                <a className="underline" href={'tel:' + c.phone}>
                  {c.phone}
                </a>
                <span>
                  {c.reason} · {new Date(c.created_at).toLocaleString()}
                </span>
                {c.reason === 'book' && (
                  <Button size="sm" variant="outline" onClick={() => onBook(selected)}>
                    {ui('Book')}
                  </Button>
                )}
                {confirm === c.id ? (
                  <Button size="sm" onClick={() => load(c.id)}>
                    {ui('Confirm completion')}
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => setConfirm(c.id)}>
                    {ui('Close request')}
                  </Button>
                )}
              </div>
            ))}
            {result.accounts.map((a) => (
              <div key={a.id} className="border-t py-2">
                {a.patient} · {a.day} · {a.kind} · {a.stage} · {a.reference ?? a.id}
              </div>
            ))}
            {!result.calls.length && !result.accounts.length && <p>{ui('No matching items')}</p>}
            {result.more && <p>{ui('Up to 50 recent items per source.')}</p>}
          </>
        )}
      </fieldset>
    </details>
  );
}
