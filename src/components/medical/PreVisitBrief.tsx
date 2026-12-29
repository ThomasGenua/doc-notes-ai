import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { apiPost } from '@/lib/api/client';
import type { PreVisitData } from '@/lib/api/database.types';
import { formatClinicTime } from '@/lib/clinicTime';
import { useUiTranslation } from '@/hooks/useUiTranslation';
const day = (at: string) => formatClinicTime(new Date(at), 'yyyy-MM-dd');
export function PreVisitBrief({ appointmentId, patientId }: { appointmentId: string; patientId: string }) {
  const ui = useUiTranslation(),
    [data, setData] = useState<PreVisitData | null>(null),
    [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false);
  async function read() {
    setFailed(false);
    setBusy(true);
    try {
      const { data: r } = await apiPost<PreVisitData>('/clinical/connected/morning-list/brief', {
        appointmentId,
        patientId,
      });
      if (r?.appointmentId === appointmentId && r.patientId === patientId) setData(r);
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  const c = data?.chart;
  const kinds: Record<string, string> = {
    lab: ui('Lab result'),
    prescription: ui('Prescription'),
    referral: ui('Referral'),
    investigation: ui('Expected result'),
    'follow-up': ui('Follow-up'),
    result: ui('Result'),
    addendum: ui('Addendum'),
  };
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={busy}
        aria-expanded={!!data}
        onClick={() => (data ? setData(null) : void read())}
      >
        {busy ? ui('Loading…') : data ? ui('Close') : ui('Pre-visit brief')}
      </Button>
      {failed && <p role="alert">{ui('Current source unavailable or changed. Refresh the list.')}</p>}
      {c && data && (
        <section className="space-y-2 rounded-lg border bg-muted/25 p-3 text-sm">
          <p>
            {ui('Checked at')} {formatClinicTime(new Date(data.checked), 'yyyy-MM-dd HH:mm zzz')}
          </p>
          <p>
            <b>{ui('Allergies')}</b> ·{' '}
            <span translate="no">{c.allergies?.join(' · ') || ui('Not recorded')}</span>
          </p>
          <p>
            <b>{ui('Medications')}</b> ·{' '}
            <span translate="no">{c.medications?.join(' · ') || ui('Not recorded')}</span>
          </p>
          {c.signedAt ? (
            <>
              <h4 className="font-semibold">
                {ui('Previous signed note')} · {day(c.signedAt)}
              </h4>
              {c.plan && (
                <p translate="no" className="whitespace-pre-wrap">
                  {c.plan}
                </p>
              )}
              {c.followUp && (
                <p>
                  {ui('Follow-up')} · {c.followUp}
                </p>
              )}
              {c.notes && (
                <details open={!c.plan}>
                  <summary className="cursor-pointer">{ui('Full note')}</summary>
                  <p translate="no" className="max-h-48 overflow-auto whitespace-pre-wrap">
                    {c.notes}
                  </p>
                </details>
              )}
              {c.addenda?.map((a, i) => (
                <p key={i}>
                  {ui('Addendum')} · {day(a.at)} ·{' '}
                  <span translate="no">
                    {a.reason} · {a.body}
                  </span>
                </p>
              ))}
            </>
          ) : (
            <p>{ui('No previous signed note')}</p>
          )}
          <div className="grid gap-4 md:grid-cols-2">
            {[true, false].map((pending) => {
              const items = data.changes.items.filter((i) => i.pending === pending);
              return (
                <div key={String(pending)}>
                  <h4 className="font-semibold">
                    {pending
                      ? ui('Open items')
                      : c.signedAt
                        ? ui('Since last signed note')
                        : ui('Recent records')}
                  </h4>
                  {!items.length && <p>{ui('No matching items in these GPTDoc records.')}</p>}
                  <ul className="divide-y">
                    {items.map((i) => (
                      <li key={i.kind + i.id} className="break-words py-1">
                        {kinds[i.kind]} · {day(i.at)}{' '}
                        {i.due && (
                          <>
                            {' '}
                            · {ui('Due')} {i.due}
                          </>
                        )}
                        <div translate="no">
                          <b>{i.label}</b> · {i.detail}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
          {data.changes.partial && <p>{ui('Up to 20 per list. Open the chart for more.')}</p>}
        </section>
      )}
    </>
  );
}
