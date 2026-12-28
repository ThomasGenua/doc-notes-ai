import { useState } from 'react';
import { useUiLanguage, useUiTranslation } from '@/hooks/useUiTranslation';
import { apiPost } from '@/lib/api/client';
import { Button } from '@/components/ui/button';
import { formatUiClinicDayTime } from '@/lib/clinicTime';
import { DESK_CALL_REASONS } from '@/lib/officeStaff';
type Data = {
  audits?: Array<{
    id: string;
    visit: string;
    line: number;
    version: number;
    due: string;
    seen: string | null;
  }>;
  team?: { id: string; count: number; unseen: number; oldest: string }[];
  followups?: Array<{
    note: string;
    version: number;
    patient: string;
    reason: string;
    seen: boolean | string | null;
  }>;
  exceptions?: Array<{ id: string; scheduled_at: string; patient: string; stage: string }>;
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
  const language = useUiLanguage();
  const [selected, setSelected] = useState(clinicians[0]?.id ?? '');
  const [result, setResult] = useState<Data | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [confirm, setConfirm] = useState('');
  async function load(
    handled?: string,
    acknowledge?: { note: string; version: number },
    provider = selected,
    audit?: { id: string; version: number },
  ) {
    setBusy(true);
    setFailed(false);
    setConfirm('');
    setResult(null);
    try {
      const response = await apiPost<Data>('/front-desk/reception', {
        practiceId,
        clinicianId: provider,
        team: true,
        handled,
        acknowledge,
        audit,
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
            {!!result.team?.length && (
              <div className="space-y-2 rounded-md border p-2">
                <h3 className="font-semibold">{ui('My billing assignments')}</h3>
                {result.team.map((t) => (
                  <button
                    className="flex w-full flex-wrap items-center justify-between gap-2 rounded-md p-2 text-left hover:bg-muted aria-pressed:bg-muted"
                    key={t.id}
                    aria-pressed={selected === t.id}
                    onClick={() => {
                      setSelected(t.id);
                      void load(undefined, undefined, t.id);
                    }}
                  >
                    <strong>{clinicians.find((c) => c.id === t.id)?.name}</strong>
                    <span>
                      {ui('Open')} {t.count} · {ui('Unacknowledged')} {t.unseen} · {ui('Oldest')} {t.oldest}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {result.calls.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center gap-3 border-t py-2">
                <a className="underline" href={'tel:' + c.phone}>
                  {c.phone}
                </a>
                <span>
                  {ui(DESK_CALL_REASONS[c.reason] ?? 'Asked for a call back')} ·{' '}
                  {formatUiClinicDayTime(new Date(c.created_at), language)}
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
            {!!result.exceptions?.length && (
              <h3 className="font-semibold">{ui('Tomorrow’s health card exceptions')}</h3>
            )}
            {result.exceptions?.map((a) => (
              <p key={a.id}>
                {new Date(a.scheduled_at).toLocaleTimeString([], {
                  timeZone: 'America/Toronto',
                  hour: '2-digit',
                  minute: '2-digit',
                })}{' '}
                · {a.patient} · {a.stage}
              </p>
            ))}
            {!!result.audits?.length && <h4 className="font-semibold">{ui('Audit follow-up')}</h4>}
            {result.audits?.map((a) => (
              <div
                key={a.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded border p-2"
              >
                <span>
                  {a.visit}/{a.line} · {ui('Due')} {a.due}
                </span>
                {a.seen ? (
                  ui('Acknowledged')
                ) : (
                  <Button
                    disabled={busy}
                    onClick={() => load(undefined, undefined, selected, { id: a.id, version: a.version })}
                  >
                    {ui('Acknowledge')}
                  </Button>
                )}
              </div>
            ))}
            {!!result.followups?.length && (
              <h3 className="font-semibold">{ui('Assigned billing reviews')}</h3>
            )}
            {result.followups?.map((f) => (
              <div className="flex flex-wrap items-center gap-2" key={f.note}>
                {f.patient} · {f.reason}
                {f.seen ? (
                  ui('Acknowledged')
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => load(undefined, { note: f.note, version: f.version })}
                  >
                    {ui('Acknowledge')}
                  </Button>
                )}
              </div>
            ))}
            {result.accounts.map((a) => (
              <div key={a.id} className="border-t py-2">
                {a.patient} · {a.day} · {a.kind} · {a.stage} · {a.reference ?? a.id}
              </div>
            ))}
            {!result.calls.length &&
              !result.accounts.length &&
              !result.audits?.length &&
              !result.followups?.length &&
              !result.exceptions?.length && <p>{ui('No matching items')}</p>}
            {result.more && <p>{ui('Up to 50 recent items per source.')}</p>}
          </>
        )}
      </fieldset>
    </details>
  );
}
