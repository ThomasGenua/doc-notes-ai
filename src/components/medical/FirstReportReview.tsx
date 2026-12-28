import { PartnerPilotReport } from './PartnerPilotReport';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import type { ClinicBilling, VisitAccountRow } from '@/lib/api/database.types';
import { firstReportCsv, firstReportSummary } from '@/lib/firstReports';
import { downloadOhipFile, formatCents } from '@/lib/ohip';

export type ReportFilter = {
  channel: NonNullable<VisitAccountRow['firstReport']>['channel'];
  status: 'pending' | 'rejected';
};

export function ReportFilterLabel({ filter }: { filter: ReportFilter }) {
  const ui = useUiTranslation();
  return (
    <>
      {filter.channel === 'ohip' ? ui('Local OHIP') : ui('Partner claims')} ·{' '}
      {filter.status === 'pending' ? ui('Awaiting first report') : ui('First report with rejections')}
    </>
  );
}

function rate(count: number, decided: number) {
  return decided ? `${count}/${decided} · ${Math.round((count / decided) * 1000) / 10}%` : '—';
}

export function FirstReportReview({
  board,
  range,
  onFilter,
}: {
  board: ClinicBilling;
  range: { from: string; through: string };
  onFilter: (filter: ReportFilter) => void;
}) {
  const ui = useUiTranslation();
  const summary = firstReportSummary(board);
  if (!summary?.totals.length) return null;
  const channelName = (channel: ReportFilter['channel']) =>
    channel === 'ohip' ? ui('Local OHIP') : ui('Partner claims');
  return (
    <details className="space-y-3 rounded-lg border p-3">
      <summary className="cursor-pointer font-medium">{ui('First report and current payments')}</summary>
      <p className="text-xs text-muted-foreground">
        {ui(
          'Your fee-for-service visits in this date range. Each visit counts once. Rates exclude pending reports. Any rejected service counts as a rejection.',
        )}
      </p>
      {summary.totals.map((r) => (
        <section key={r.channel} className="space-y-2 rounded-lg bg-muted/50 p-3">
          <h4 className="font-semibold">{channelName(r.channel)}</h4>
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            {[
              [ui('No rejections on first report'), rate(r.decided - r.rejected, r.decided)],
              [ui('Paid as billed on first report'), rate(r.paidAsBilled, r.decided)],
              [ui('Awaiting first report'), r.pending],
              [ui('Paid on first report'), r.decided ? formatCents(r.firstCents) : '—'],
              [ui('Current payments'), r.decided ? formatCents(r.currentCents) : '—'],
              [ui('Payment change'), r.decided ? formatCents(r.currentCents - r.firstCents) : '—'],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="flex flex-wrap gap-2">
            {(['rejected', 'pending'] as const).map(
              (status) =>
                r[status] > 0 && (
                  <Button
                    className="h-auto whitespace-normal"
                    size="sm"
                    variant="outline"
                    key={status}
                    onClick={() => onFilter({ channel: r.channel, status })}
                  >
                    {status === 'rejected' ? ui('First report with rejections') : ui('Awaiting first report')}{' '}
                    ({r[status]})
                  </Button>
                ),
            )}
          </div>
        </section>
      ))}
      {new Set(summary.months.map((r) => r.month)).size > 1 && (
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs tabular-nums">
            <thead>
              <tr>
                <th scope="col" className="text-left">
                  {ui('Service month')}
                </th>
                <th scope="col">{ui('First report with rejections')}</th>
                <th scope="col">{ui('Awaiting first report')}</th>
                <th scope="col">{ui('Payment change')}</th>
              </tr>
            </thead>
            <tbody>
              {summary.months.map((r) => (
                <tr className="border-t" key={r.month + r.channel}>
                  <th scope="row" className="py-2 text-left font-medium">
                    {r.month} · {channelName(r.channel)}
                  </th>
                  <td>{rate(r.rejected, r.decided)}</td>
                  <td>{r.pending}</td>
                  <td>{r.decided ? formatCents(r.currentCents - r.firstCents) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {ui(
          'Amounts in CAD include corrections and reversals. The export contains monthly counts and amounts in cents.',
        )}
      </p>
      <PartnerPilotReport board={board} range={range} key={board.practiceId + range.from + range.through} />
      <Button
        variant="outline"
        size="sm"
        className="h-auto whitespace-normal"
        onClick={() => downloadOhipFile('billing-outcomes.csv', firstReportCsv(summary.months, range))}
      >
        <Download />
        {ui('Export monthly outcomes')}
      </Button>
    </details>
  );
}
