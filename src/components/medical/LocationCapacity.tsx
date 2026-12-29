import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { useUiLanguage, useUiTranslation } from '@/hooks/useUiTranslation';
import type { LocationReport } from '@/lib/api/database.types';
import { formatCents } from '@/lib/ohip';

export function LocationCapacity() {
  const ui = useUiTranslation(),
    language = useUiLanguage(),
    client = useWorkflowClient('locations');
  const [rows, set] = useState<LocationReport[]>();
  return (
    <details
      className="space-y-2 rounded-lg border p-3"
      onToggle={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.currentTarget.open) void load();
        else {
          client.invalidate();
          set(undefined);
        }
      }}
    >
      <summary className="cursor-pointer font-semibold">{ui('Location capacity · 90 days')}</summary>
      <p>
        {ui(
          'Shared schedules and Ontario payments use separate permissions. Completion more than 10 minutes late may reflect delayed charting.',
        )}
      </p>
      <Button
        size="sm"
        variant="outline"
        aria-label={ui('Refresh') + ' · ' + ui('Location capacity · 90 days')}
        onClick={load}
        disabled={client.busy}
      >
        {ui('Refresh')}
      </Button>
      {client.error && <p role="alert">{client.error}</p>}
      <div className="grid gap-3 lg:grid-cols-2">
        {rows?.map((row) => (
          <div key={row.id} className="space-y-1 rounded border p-3">
            <strong>{row.name}</strong>
            <p>
              {ui('Staff')} {row.staff ?? '—'} · {ui('Clinicians')} {row.clinicians} · {ui('Appointments')}{' '}
              {row.visits}
            </p>
            <p>
              {ui('Cancelled')} {row.cancellations} · {ui('No-show')} {row.missed} · {ui('Late completions')}{' '}
              {row.late}
            </p>
            {row.paid !== null && (
              <p>
                {ui('Payments recorded')} {formatCents(Number(row.paid))}
              </p>
            )}
            {row.cancellations_by_hour?.map((c) => (
              <p key={c.weekday + '-' + c.hour}>
                {ui('Cancelled')} ·{' '}
                {new Date(2024, 0, c.weekday).toLocaleDateString(language, { weekday: 'long' })} ·{' '}
                {String(c.hour).padStart(2, '0')}:00 · {c.cancelled}/{c.visits}
              </p>
            ))}
            {!!row.patterns.length && (
              <strong>{ui('Recurring gaps · verify breaks before offering slots')}</strong>
            )}
            {row.patterns.map((p) => (
              <p key={p.weekday + '-' + p.hour}>
                {new Date(2024, 0, p.weekday).toLocaleDateString(language, { weekday: 'long' })} ·{' '}
                {String(p.hour).padStart(2, '0')}:00 · ×{p.gaps} ·{' '}
                {ui('{count} minutes', { count: p.minutes })}
              </p>
            ))}
          </div>
        ))}
      </div>
    </details>
  );
  async function load() {
    set((await client.run<{ rows: LocationReport[] }>('clinic-outcomes/locations', {}))?.rows);
  }
}
