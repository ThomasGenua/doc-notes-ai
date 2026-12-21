import { useState } from 'react';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { practiceValue, timeReturn } from '@/lib/practiceValue';
import { Input } from '@/components/ui/input';

export function PracticeValue({ total }: { total: ReturnType<typeof practiceValue> }) {
  const ui = useUiTranslation();
  const [hourly, setHourly] = useState('');
  const [cost, setCost] = useState('');
  const result = timeReturn(total.minutes, hourly, cost);
  return (
    <details className="space-y-3 rounded-lg border p-3">
      <summary className="cursor-pointer font-semibold">{ui('Review effort and return on time')}</summary>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <div>
          <dt>{ui('Active review minutes')}</dt>
          <dd className="font-semibold tabular-nums">
            {total.review || '—'} · {total.measured} / {total.signed} {ui('Notes')}
          </dd>
        </div>
        <div>
          <dt>{ui('Edited / measured notes')}</dt>
          <dd className="font-semibold tabular-nums">
            {total.editsMeasured ? total.edited + ' / ' + total.editsMeasured : '—'}
          </dd>
        </div>
        {total.unbilled != null && (
          <div>
            <dt>{ui('Signed without billing decision')}</dt>
            <dd className="font-semibold tabular-nums">{total.unbilled}</dd>
          </div>
        )}
      </dl>
      {total.minutes && (
        <div className="space-y-2">
          <p>
            {ui('Minutes saved')} · {total.minutes} · {ui('Observations')} · {total.samples}
          </p>
          <p className="text-xs text-muted-foreground">
            {ui('Use the same currency and sample for both inputs. Net value excludes payments.')}
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <label>
              {ui('Value per hour')}
              <Input
                type="number"
                min="0.01"
                step="0.01"
                value={hourly}
                onChange={(e) => setHourly(e.target.value)}
              />
            </label>
            <label>
              {ui('Cost for these observations')}
              <Input
                type="number"
                min="0.01"
                step="0.01"
                value={cost}
                onChange={(e) => setCost(e.target.value)}
              />
            </label>
          </div>
          <output className="block font-medium tabular-nums">
            {result
              ? ui('Net time value') +
                ' · ' +
                (result.netCents / 100).toFixed(2) +
                ' (' +
                result.percent +
                '%)'
              : '—'}
          </output>
        </div>
      )}
    </details>
  );
}
