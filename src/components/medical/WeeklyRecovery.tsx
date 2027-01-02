import { useState } from 'react';
import { ChartColumn, Plug } from 'lucide-react';
import type { CentreOverview, RecoveryWeek } from '@/lib/api/database.types';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { Button } from '@/components/ui/button';
import { cad, downloadReport, recoveryCsv } from '@/lib/recoveryWeeks';
import { centrePath, useReport } from './useClinicReport';
import { control, ReportPanel, Metric, tiles } from './ReportPanel';
import { HypeSetup } from './HypeSetup';

type Props = { onWeek: (from: string, through: string) => void };
export function WeeklyRecovery(props: Props) {
  const ui = useUiTranslation();
  return (
    <div className="mt-4">
      <ReportPanel icon={ChartColumn} title={ui('Weekly OHIP recovery')}>
        <BillingTools {...props} />
      </ReportPanel>
    </div>
  );
}
function BillingTools({ onWeek }: Props) {
  const ui = useUiTranslation(),
    { data, status } = useReport<CentreOverview>(centrePath('overview'), {});
  if (!data?.ontario) return status;
  return (
    <>
      <div className="flex justify-between flex-wrap items-center gap-2">
        <strong translate="no">{data.clinic.name}</strong>
        {status}
      </div>
      {data.manager && (
        <ReportPanel icon={Plug} title={ui('HYPE setup and reconciliation')}>
          <HypeSetup practiceId={data.clinic.id} />
        </ReportPanel>
      )}
      {data.clinic.role === 'owner' && <p>{ui('Includes your records and clinicians who opted in.')}</p>}
      <Report key={data.clinic.id} practiceId={data.clinic.id} onWeek={onWeek} />
    </>
  );
}
function Report({ practiceId, onWeek }: Props & { practiceId: string }) {
  const ui = useUiTranslation(),
    [weeks, setWeeks] = useState(4),
    [through, end] = useState('');
  const { data, status } = useReport<{ weeks: RecoveryWeek[] }>(centrePath('weekly'), {
    practiceId,
    weeks,
    ...(through ? { through } : {}),
  });
  const list = data?.weeks ?? [];
  const sum = (field: 'outstanding' | 'recovered' | 'missing' | 'unsigned' | 'conflicts' | 'rejected') =>
    list.reduce((n, w) => n + w[field], 0);
  const headers = [
    ui('Service week'),
    ui('Visits'),
    ui('Unsigned'),
    ui('Missing billing decision'),
    ui('Check duplicate claims'),
    ui('Rejected'),
    ui('Partner claims'),
    ui('Outstanding'),
    ui('Recovered'),
  ];
  return (
    <>
      <div className="flex items-end gap-3 flex-wrap">
        <label>
          {ui('Weeks')}{' '}
          <select className={control} value={weeks} onChange={(e) => setWeeks(Number(e.target.value))}>
            {[1, 4, 13, 26, 52].map((w) => (
              <option key={w}>{w}</option>
            ))}
          </select>
        </label>
        <label>
          {ui('Through')}{' '}
          <input type="date" className={control} value={through} onChange={(e) => end(e.target.value)} />
        </label>
        {status}
      </div>
      {list.length > 0 && (
        <>
          <div className="flex flex-wrap gap-2 items-center justify-between">
            <p className="text-muted-foreground">
              {list.at(-1)?.start} – {list[0].finish} · {ui('Clinicians')} {list[0].clinicians}
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                downloadReport('ohip-' + list[0].finish + '.csv', recoveryCsv(list), 'text/csv;charset=utf-8')
              }
            >
              {ui('Download CSV')}
            </Button>
          </div>
          <div className={tiles}>
            <Metric label={ui('Unsigned')} value={sum('unsigned')} />
            <Metric
              label={ui('Missing billing decision')}
              value={sum('missing')}
              attention={sum('missing') > 0}
            />
            <Metric label={ui('Check duplicate claims')} value={sum('conflicts')} />
            <Metric label={ui('Rejected')} value={sum('rejected')} />
            <Metric label={ui('Outstanding')} value={cad(sum('outstanding'))} />
            <Metric label={ui('Recovered')} value={cad(sum('recovered'))} />
          </div>
          <p className="text-xs text-muted-foreground">
            {ui(
              'Service weeks through the selected date. Conflicting claims and missing decisions have no dollar value.',
            )}{' '}
            {ui('Receipts above the initial paid balance on tracked claims')}
          </p>
          <div
            className="overflow-auto max-h-96"
            role="region"
            aria-label={ui('Weekly OHIP recovery')}
            tabIndex={0}
          >
            <table className="w-full text-right tabular-nums text-sm">
              <thead className="sticky top-0 bg-muted">
                <tr>
                  {headers.map((h) => (
                    <th className="p-2 font-medium text-xs first:text-left" key={h} scope="col">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list.map((w) => (
                  <tr className="border-b hover:bg-muted/40" key={w.start}>
                    <th scope="row" className="p-2 text-left">
                      <button
                        className="underline text-primary whitespace-nowrap"
                        type="button"
                        onClick={() => onWeek(w.start, w.finish)}
                      >
                        {w.start} – {w.finish}
                      </button>
                    </th>
                    {[
                      w.visits,
                      w.unsigned,
                      w.missing,
                      w.conflicts,
                      w.rejected,
                      w.submissions,
                      cad(w.outstanding),
                      cad(w.recovered),
                    ].map((v, i) => (
                      <td className="p-2" key={i}>
                        {v}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">
            {ui('Choose a week to review your own visits below.')}
          </p>
        </>
      )}
    </>
  );
}
