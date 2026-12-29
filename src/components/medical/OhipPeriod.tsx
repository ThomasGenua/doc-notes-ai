import { RosterReview } from './StatementReview';
import { useState } from 'react';
import { Landmark } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { downloadOhipFile, formatCents as cad } from '@/lib/ohip';
import { periodCsv, torontoMonth } from '@/lib/ohipPeriod';
import type { OntarioPeriod, OntarioProgram, OntarioSummary } from '@/lib/api/database.types';

function exportMonth(summary: OntarioSummary, version?: number) {
  downloadOhipFile(
    'ohip-' + summary.month + '-' + (version ?? 'preview') + '.csv',
    periodCsv(summary, version),
  );
}
function ProgramEntries({
  data,
  change,
}: {
  data: OntarioPeriod;
  change: (action: string, values: Record<string, unknown>) => Promise<void>;
}) {
  const ui = useUiTranslation();
  const [program, setProgram] = useState<OntarioProgram>('capitation');
  const [reference, ref] = useState(''),
    [paidOn, date] = useState(''),
    [expected, expect] = useState(''),
    [actual, paid] = useState('');
  const [checked, confirm] = useState(false),
    [remove, reverse] = useState('');
  const labels = {
    capitation: ui('Capitation'),
    premium: ui('Premium'),
    shadow: ui('Shadow billing'),
    incentive: ui('Incentive'),
  };
  const valid =
    [expected, actual].every((v) => /^\d{1,9}$/.test(v)) &&
    Number(expected) + Number(actual) > 0 &&
    paidOn.startsWith(data.summary.month + '-') &&
    /^[A-Za-z0-9._/-]{1,48}$/.test(reference);
  return (
    <details className="rounded-md border p-3">
      <summary className="cursor-pointer font-medium">
        {ui('Other payment programs')} · {data.statements.length}
      </summary>
      <p className="my-2 text-xs text-muted-foreground">
        {ui(
          'Record statement amounts separately. Exclude claim payments already listed above and patient identifiers.',
        )}
      </p>
      <ul className="divide-y">
        <RosterReview key={data.summary.month}/>
        {data.summary.programs.map((p) => (
          <li key={p.program} className="flex flex-wrap justify-between gap-2 py-1">
            <strong>{labels[p.program]}</strong>
            <span>
              {ui('Expected')} {cad(p.expected)} · {ui('Paid')} {cad(p.actual)} · Δ{' '}
              {cad(p.actual - p.expected)}
            </span>
          </li>
        ))}
      </ul>
      {data.statements.map((row) => (
        <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-1 text-xs">
          <span>
            {row.paidOn} · {labels[row.program]} · {row.reference} · {cad(row.expected)} → {cad(row.actual)}
          </span>
          {remove === row.id ? (
            <div>
              <Button
                size="sm"
                variant="destructive"
                onClick={() => change('reverse-statement', { id: row.id })}
              >
                {ui('Confirm reversal')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => reverse('')}>
                {ui('Cancel')}
              </Button>
            </div>
          ) : (
            <Button size="sm" variant="outline" onClick={() => reverse(row.id)}>
              {ui('Reverse')}
            </Button>
          )}
        </div>
      ))}
      <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3" onChange={() => confirm(false)}>
        <label>
          {ui('Program')}
          <select
            className="block h-10 w-full rounded-md border bg-background"
            value={program}
            onChange={(e) => setProgram(e.target.value as OntarioProgram)}
          >
            {(Object.keys(labels) as OntarioProgram[]).map((k) => (
              <option value={k} key={k}>
                {labels[k]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {ui('Statement date')}
          <Input
            value={paidOn}
            type="date"
            min={data.summary.month + '-01'}
            max={data.today}
            onChange={(e) => date(e.target.value)}
          />
        </label>
        <label>
          {ui('Statement reference')}
          <Input value={reference} maxLength={48} onChange={(e) => ref(e.target.value)} />
        </label>
        <label>
          {ui('Expected cents')}
          <Input
            inputMode="numeric"
            value={expected}
            maxLength={9}
            onChange={(e) => expect(e.target.value)}
          />
        </label>
        <label>
          {ui('Payment in cents')}
          <Input inputMode="numeric" value={actual} maxLength={9} onChange={(e) => paid(e.target.value)} />
        </label>
      </div>
      <label className="my-2 block">
        <input
          type="checkbox"
          disabled={!valid}
          checked={checked}
          onChange={(e) => confirm(e.target.checked)}
        />{' '}
        {ui('I verified these amounts against the statement.')}
      </label>
      <Button
        size="sm"
        disabled={!valid || !checked}
        onClick={() =>
          change('statement', {
            program,
            paidOn,
            reference,
            expected: Number(expected),
            actual: Number(actual),
          })
        }
      >
        {ui('Record statement')}
      </Button>
    </details>
  );
}
function Projection({ data }: { data: OntarioPeriod }) {
  const ui = useUiTranslation();
  const [cost, setCost] = useState('');
  return (
    <>
      <details className="rounded-md border p-3">
        <summary className="cursor-pointer font-medium">
          {ui('Estimated receipts over 30 days')} · {data.today}
        </summary>
        <p className="my-2 text-xs text-muted-foreground">
          {ui(
            'Uploads in the last year. Range compares older and newer first reports. At least ten examples are required.',
          )}
        </p>
        {data.forecast.length === 0 && <p>{ui('No matching visits')}</p>}
        {data.forecast.map((b) => (
          <p className="py-1 tabular-nums" key={b.from}>
            {ui('Days since upload')} {b.from} · {cad(b.balance)} →{' '}
            <strong>{b.estimate === null ? '—' : cad(b.estimate)}</strong>
            {b.range && ' (' + b.range.map(cad).join(' – ') + ')'} · {ui('Observations')} {b.samples}
          </p>
        ))}
      </details>
      <details className="rounded-md border p-3">
        <summary className="cursor-pointer font-medium">{ui('Visit mix and margin')}</summary>
        <p className="my-2 text-xs text-muted-foreground">
          {ui(
            'Recorded payments less the hourly cost for scheduled minutes. Review time uses measured approvals only.',
          )}
        </p>
        <label>
          {ui('Cost per hour in CAD')}
          <Input
            type="number"
            min={0}
            max={100000}
            step="0.01"
            className="w-36"
            value={cost}
            onChange={(e) => setCost(e.target.value)}
          />
        </label>
        {data.visits.map((r) => (
          <article className="border-b py-2 last:border-0" key={r.category}>
            <h5 className="font-semibold">
              {r.category} · {r.visits} · {ui('{count} min', { count: r.minutes })}
            </h5>
            <p>
              {ui('Payments recorded')} {cad(r.paid)} · {ui('Estimated margin')}{' '}
              {cost && Number(cost) >= 0 && Number(cost) <= 100000 && r.minutes
                ? cad(r.paid - Math.round((Number(cost) * 100 * r.minutes) / 60))
                : '—'}
            </p>
            <p className="text-xs">
              {ui('Review time')} · {ui('{count} min', { count: Math.round(r.reviewMs / 6000) / 10 })} ·{' '}
              {r.reviewed}/{r.visits}
            </p>
          </article>
        ))}
      </details>
    </>
  );
}
export function OhipPeriod({ practiceId }: { practiceId: string }) {
  const ui = useUiTranslation(),
    client = useWorkflowClient(practiceId);
  const [month, setMonth] = useState(() => torontoMonth()),
    [data, set] = useState<OntarioPeriod | null>(null),
    [checked, confirm] = useState(false);
  const target = { practiceId, month };
  async function refresh() {
    set(null);
    confirm(false);
    set(await client.run<OntarioPeriod>('ohip/period', target));
  }
  async function change(action: string, values: Record<string, unknown>) {
    confirm(false);
    const result = await client.run('ohip/' + action, { ...target, ...values, confirmed: true });
    if (result) await refresh();
    else set(null);
  }
  const summary = data?.summary,
    bank = summary?.bank;
  return (
    <details
      className="rounded-lg border p-3"
      onToggle={(e) => {
        if (e.currentTarget !== e.target) return;
        if (e.currentTarget.open) void refresh();
        else {
          client.invalidate();
          set(null);
        }
      }}
    >
      <summary className="cursor-pointer font-semibold">
        <Landmark className="mr-2 inline size-4" />
        {ui('Month-end review')}
      </summary>
      <fieldset disabled={client.busy} className="mt-3 min-w-0 space-y-3">
        <div className="flex flex-wrap items-end gap-2">
          <label>
            {ui('Month')}
            <Input
              type="month"
              max={torontoMonth()}
              min="2000-01"
              value={month}
              onChange={(e) => {
                setMonth(e.target.value);
                set(null);
                confirm(false);
              }}
            />
          </label>
          <Button variant="outline" disabled={!month} onClick={refresh}>
            {ui('Refresh')}
          </Button>
          {summary && (
            <Button
              variant="outline"
              onClick={() => exportMonth(summary, data?.current ? data.history[0]?.version : undefined)}
            >
              {ui('Export summary CSV')}
            </Button>
          )}
        </div>
        {client.busy && <p role="status">{ui('Loading…')}</p>}
        {client.error && <p role="alert">{client.error}</p>}
        {summary && data && bank && (
          <>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="rounded-lg bg-muted/60 p-3">
                <h5 className="font-semibold">{ui('By report date')}</h5>
                <p>
                  {ui('First payments')} · {cad(bank.first)}
                </p>
                <p>
                  {ui('Adjustments')} · {cad(bank.adjustments)}
                </p>
                <p className={bank.openReports ? 'font-semibold text-amber-700 dark:text-amber-300' : ''}>
                  {ui('Unmatched movements')} · {bank.openReports} · {cad(bank.unmatched)}
                </p>
              </div>
              <div className="rounded-lg bg-muted/60 p-3">
                <h5 className="font-semibold">{ui('By deposit date')}</h5>
                <p>
                  {ui('Deposited')} · {cad(bank.deposits)}
                </p>
                <p>
                  {ui('Expected')} · {cad(bank.allocated)}
                </p>
                <p className={bank.variances ? 'font-semibold text-amber-700 dark:text-amber-300' : ''}>
                  {ui('Difference')} · {bank.variances} · {cad(bank.deposits - bank.allocated)}
                </p>
              </div>
            </div>
            <p>
              {ui('By service date')} · {summary.services.visits} · {ui('Payments recorded')}{' '}
              {cad(summary.services.paid)} · {ui('Awaiting payment')} {cad(summary.services.pending)} ·{' '}
              {ui('Rejected')} {summary.services.corrections}
            </p>
            <ProgramEntries data={data} change={change} />
            <Projection data={data} />
            {data.history.length > 0 && (
              <div className="space-y-1">
                <p role="status" className="font-medium">
                  {data.current ? ui('Review current') : ui('Figures changed since review')}
                </p>
                {data.history.map((h) => (
                  <Button
                    key={h.version}
                    size="sm"
                    variant="outline"
                    onClick={() => exportMonth(h.snapshot, h.version)}
                  >
                    {ui('Export summary CSV')} · {ui('Version')} {h.version} ·{' '}
                    {new Date(h.reviewedAt).toLocaleDateString()}
                  </Button>
                ))}
              </div>
            )}
            {!data.current && month < data.today.slice(0, 7) && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label>
                  <input type="checkbox" checked={checked} onChange={(e) => confirm(e.target.checked)} />{' '}
                  {ui('I reviewed this month, including unmatched payments and differences.')}
                </label>
                <Button
                  disabled={!checked}
                  onClick={() => change('close-period', { approval: data.approval })}
                >
                  {ui('Save month-end review')}
                </Button>
              </div>
            )}
          </>
        )}
      </fieldset>
    </details>
  );
}
