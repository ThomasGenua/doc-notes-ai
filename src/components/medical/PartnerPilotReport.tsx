import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { downloadOhipFile, formatCents } from '@/lib/ohip';
import { firstReportCsv, firstReportSummary } from '@/lib/firstReports';
import { timeReturn } from '@/lib/practiceValue';
import type { ClinicBilling } from '@/lib/api/database.types';

export function PartnerPilotReport({
  board,
  range,
}: {
  board: ClinicBilling;
  range: { from: string; through: string };
}) {
  const ui = useUiTranslation();
  const [usual, baseline] = useState(''),
    [assisted, actual] = useState(''),
    [rate, hourly] = useState(''),
    [costs, expense] = useState('');
  const summary = firstReportSummary(board);
  const partner = summary?.totals.find((r) => r.channel === 'partner');
  if (!board.partner || !partner || !summary) return null;
  const time = [usual, assisted].every((v) => /^\d{1,6}(?:\.\d{1,2})?$/.test(v))
    ? (Number(usual) - Number(assisted)).toFixed(2)
    : '';
  const roi = timeReturn(time, rate, costs);
  const recovered = board.items
    .filter((r) => r.firstReport?.channel === 'partner')
    .reduce((n, r) => n + (r.recovered ?? 0), 0);
  function download() {
    if (!summary || !roi) return;
    // Keep the shareable report strictly numeric and separate from partner commissions.
    const file = firstReportCsv(
      summary.months.filter((r) => r.channel === 'partner'),
      range,
    );
    const figures = [
      'receipts_after_review_cents,usual_minutes,partner_minutes,hourly_cents,cost_cents,net_time_value_cents,return_percent',
      [
        recovered,
        Number(usual),
        Number(assisted),
        Math.round(Number(rate) * 100),
        Math.round(Number(costs) * 100),
        roi.netCents,
        roi.percent,
      ].join(','),
    ];
    downloadOhipFile('partner-pilot.csv', file + '\r\n' + figures.join('\r\n') + '\r\n');
  }
  return (
    <details className="space-y-2 rounded-md border p-3">
      <summary className="cursor-pointer font-medium">
        {board.partner} · {ui('Pilot comparison')}
      </summary>
      <p>
        {range.from} – {range.through} · {ui('Partner claims')} {partner.decided + partner.pending} ·{' '}
        {ui('Receipts above the initial paid balance on tracked claims')} {formatCents(recovered)}
      </p>
      <p className="text-xs text-muted-foreground">
        {ui(
          'Use measured totals for the same visits. Payment changes are excluded from the time return. Nothing is sent to the partner.',
        )}
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        {(
          [
            [ui('Usual workflow minutes'), usual, baseline],
            [ui('Partner workflow minutes'), assisted, actual],
            [ui('Cost per hour in CAD'), rate, hourly],
            [ui('Pilot cost in CAD'), costs, expense],
          ] as const
        ).map(([label, value, set]) => (
          <label key={label}>
            {label}
            <Input value={value} inputMode="decimal" onChange={(e) => set(e.target.value)} />
          </label>
        ))}
      </div>
      {roi && (
        <div className="flex flex-wrap items-center gap-3">
          <strong>
            Δ {ui('{count} min', { count: time })} · {formatCents(roi.netCents)} · {roi.percent}%
          </strong>
          <Button variant="outline" size="sm" onClick={download}>
            {ui('Export summary CSV')}
          </Button>
        </div>
      )}
    </details>
  );
}
