import { useState } from 'react';
import { ChartNoAxesCombined } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import type { ClinicalWorkload } from '@/lib/api/database.types';

export function WorkloadPanel() {
  const ui = useUiTranslation(),
    client = useWorkflowClient('workload');
  const [data, set] = useState<ClinicalWorkload | null>(null),
    [days, select] = useState(30),
    [query, search] = useState('');
  const [waiting, filter] = useState(false);
  async function load(n: number) {
    select(n);
    set(null);
    set(await client.run<ClinicalWorkload>('continuity/workload', { days: n }));
  }
  const rows = data?.referrals.filter(
    (r) =>
      (!waiting || r.outstanding > 0 || r.unreviewed > 0) &&
      [r.specialty, r.destination].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <details
      className="rounded-xl border bg-card p-4 text-sm"
      onToggle={(e) => {
        if (e.currentTarget.open) void load(days);
        else {
          client.invalidate();
          set(null);
        }
      }}
    >
      <summary className="cursor-pointer font-semibold">
        <ChartNoAxesCombined className="mr-2 inline size-4" />
        {ui('My workload and referral times')}
      </summary>
      <div className="mt-3 flex gap-2">
        {[30, 90, 365].map((n) => (
          <Button
            size="sm"
            variant={days === n ? 'default' : 'outline'}
            key={n}
            disabled={client.busy}
            onClick={() => load(n)}
          >
            {n} · {ui('Days')}
          </Button>
        ))}
      </div>
      {client.busy && <p role="status">{ui('Loading…')}</p>}
      {client.error && <p role="alert">{client.error}</p>}
      {data && (
        <div className="mt-3 space-y-3">
          <dl className="grid grid-cols-2 gap-2 lg:grid-cols-5">
            {[
              [ui('Signed visits'), data.signed],
              [ui('Outside weekday hours'), data.afterHours],
              [
                ui('Review time'),
                ui('{count} min', { count: Math.round(data.totalMs / 6000) / 10 }) +
                  ' · n = ' +
                  data.measured,
              ],
              [ui('Unsigned now'), data.unsigned],
              [ui('Overdue tasks now'), data.overdue],
            ].map(([name, n]) => (
              <div key={name} className="rounded-lg bg-muted/60 p-3">
                <dt className="text-xs">{name}</dt>
                <dd className="font-semibold tabular-nums">{n}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted-foreground">
            {ui('Weekday hours')} · 08:00–18:00 · {data.zone}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Input
              type="search"
              className="max-w-xs"
              aria-label={ui('Specialist or specialty')}
              placeholder={ui('Specialist or specialty')}
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <label>
              <input type="checkbox" checked={waiting} onChange={(e) => filter(e.target.checked)} />{' '}
              {ui('Outstanding only')}
            </label>
          </div>
          <p className="text-xs">
            {ui('Sent referrals in this period. Median days use received reports only.')}
          </p>
          <div className="max-h-72 overflow-auto">
            <table className="w-full min-w-[560px] text-left text-xs tabular-nums">
              <thead className="sticky top-0 bg-card">
                <tr>
                  {[
                    ui('Specialist or specialty'),
                    ui('Sent'),
                    ui('Awaiting report'),
                    ui('Oldest'),
                    ui('To review'),
                    ui('Median days'),
                  ].map((h) => (
                    <th key={h} className="p-2">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows?.map((r, i) => (
                  <tr className="border-t" key={i}>
                    <td className="p-2">{[r.destination, r.specialty].filter(Boolean).join(' · ') || '—'}</td>
                    {[r.sent, r.outstanding, r.oldest, r.unreviewed, r.median].map((v, j) => (
                      <td key={j} className="p-2">
                        {v ?? '—'}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.partial && <p role="status">{ui('Showing up to 100 destinations.')}</p>}
        </div>
      )}
    </details>
  );
}
