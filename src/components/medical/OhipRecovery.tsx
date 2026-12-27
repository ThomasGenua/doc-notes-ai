import { useRef, useState } from 'react';
import { ChartNoAxesColumn, ChevronRight, Download, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import type {
  OntarioImportLine,
  OntarioPayments,
  OntarioRecovery,
  OntarioRemittanceLines,
  OntarioReviewStage,
} from '@/lib/api/database.types';
import { formatClinicTime } from '@/lib/clinicTime';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { downloadOhipFile, formatCents } from '@/lib/ohip';
import { recoveryBands, recoveryCsv } from '@/lib/ohipRecovery';
import { OhipReviewPlanner } from './OhipReviewPlanner';
import { PaymentRow } from './OhipPayments';

type Selection = { label: string } & (
  | {
      kind: 'payments';
      filter: 'awaiting' | 'short' | 'excess' | 'variance' | 'all' | 'due' | 'unplanned' | 'upcoming';
      minAge?: number;
      maxAge?: number;
      pattern?: { feeCode: string; reason: string };
    }
  | { kind: 'imports'; filter: 'unmatched' | 'ambiguous' | 'resolved' }
);
type Page = { selection: Selection; offset: number } & (
  | { kind: 'payments'; result: OntarioPayments }
  | { kind: 'imports'; result: OntarioRemittanceLines }
);

function ImportRow({
  row,
  busy,
  update,
}: {
  row: OntarioImportLine;
  busy: boolean;
  update: (stage: OntarioReviewStage) => void;
}) {
  const ui = useUiTranslation();
  const [next, choose] = useState<OntarioReviewStage | null>(null);
  const stages = {
    new: ui('New'),
    checking: ui('Under review'),
    resolved: ui('Reviewed externally'),
    reopened: ui('Reopened'),
  };
  const time = (date: string) => formatClinicTime(new Date(date), 'yyyy-MM-dd HH:mm');
  return (
    <article className="space-y-2 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-semibold">
            {row.feeCode} · {row.serviceDate} · {stages[row.stage]}
          </p>
          <p className="text-xs text-muted-foreground">
            {row.kind === 'ra' ? ui('Remittance advice') : ui('Batch edit report')} · {row.period.slice(0, 4)}
            -{row.period.slice(4)} {row.position && ' · #' + row.position}
            {' · '}
            {ui('Imported')} {time(row.receivedAt)}
          </p>
        </div>
        <span className="tabular-nums">
          {ui('Submitted')} {formatCents(row.submittedCents)}
          {row.kind === 'ra' && (
            <>
              {' '}
              · {ui('Paid')} {formatCents(row.paidCents)}
            </>
          )}
        </span>
      </div>
      {row.history.length > 0 && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">
            {ui('Review history')} ({row.history.length})
          </summary>
          <ol>
            {row.history.map((entry) => (
              <li key={entry.at}>
                {time(entry.at)} · {stages[entry.stage]}
              </li>
            ))}
          </ol>
        </details>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {next ? (
          <>
            <p className="w-full">
              {stages[next]} ·{' '}
              {ui('This saves a review only. It leaves the report, claim and payment unchanged.')}
            </p>
            <Button size="sm" disabled={busy} onClick={() => update(next)}>
              {next === 'resolved' ? ui('I verified this line externally') : ui('Save review')}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => choose(null)}>
              {ui('Cancel')}
            </Button>
          </>
        ) : row.stage === 'resolved' ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => choose('reopened')}>
            {ui('Reopen')}
          </Button>
        ) : (
          <>
            {row.stage !== 'checking' && (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => choose('checking')}>
                {ui('Start review')}
              </Button>
            )}
            <Button size="sm" variant="outline" disabled={busy} onClick={() => choose('resolved')}>
              {ui('Mark reviewed externally')}
            </Button>
          </>
        )}
      </div>
    </article>
  );
}

export function OhipRecovery({
  practiceId,
  done,
  onReminders,
}: {
  practiceId: string;
  done: () => void;
  onReminders?: (count: number) => void;
}) {
  const ui = useUiTranslation(),
    client = useWorkflowClient(practiceId);
  const [data, setData] = useState<OntarioRecovery | null>(null);
  const [page, setPage] = useState<Page | null>(null);
  const [saved, setSaved] = useState<{ count: number; nextDay: string } | null>(null);
  const results = useRef<HTMLDivElement>(null);
  const amounts = { awaiting: ui('Awaiting payment'), short: ui('Shortfall'), excess: ui('Overpayment') };
  const categories = ['awaiting', 'short', 'excess'] as const;
  const imports = {
    unmatched: ui('Unmatched'),
    ambiguous: ui('Ambiguous'),
    resolved: ui('Reviewed externally'),
  };
  const work = {
    due: ui('Due or changed'),
    unplanned: ui('No follow-up yet'),
    upcoming: ui('Upcoming reviews'),
  };
  const movements = {
    first: ui('First payments'),
    increase: ui('Upward revisions'),
    decrease: ui('Downward revisions'),
  };
  async function load() {
    setSaved(null);
    setPage(null);
    setData(null);
    const fresh = await client.run<OntarioRecovery>('ohip/recovery', { practiceId });
    if (fresh) setData(fresh);
    return fresh;
  }
  async function show(selection: Selection, offset = 0) {
    setSaved(null);
    setPage(null);
    if (selection.kind === 'payments') {
      const { filter, minAge, maxAge, pattern } = selection;
      const result = await client.run<OntarioPayments>('ohip/payments', {
        practiceId,
        filter,
        minAge,
        maxAge,
        pattern,
        offset,
      });
      if (result) setPage({ kind: 'payments', selection, offset, result });
    } else {
      const result = await client.run<OntarioRemittanceLines>('ohip/remittance-lines', {
        practiceId,
        filter: selection.filter,
        offset,
      });
      if (result) setPage({ kind: 'imports', selection, offset, result });
    }
    results.current?.focus();
  }
  async function refreshFollowups(count?: number, nextDay?: string) {
    const previous = page;
    const fresh = await load();
    if (count && nextDay) setSaved({ count, nextDay });
    if (!fresh) return;
    onReminders?.(fresh.followUps.due);
    if (!count && previous) {
      await show(
        previous.selection,
        previous.result.items.length === 1 ? Math.max(0, previous.offset - 25) : previous.offset,
      );
    }
  }
  async function update(row: OntarioImportLine, stage: OntarioReviewStage) {
    if (!page) return;
    const saved = await client.run('ohip/review-line', {
      practiceId,
      lineId: row.lineId,
      version: row.version,
      stage,
      confirmed: true,
    });
    if (saved && (await load())) {
      const lastOnPage = page.result.items.length === 1 && stage !== 'checking';
      await show(page.selection, lastOnPage ? Math.max(0, page.offset - 25) : page.offset);
    }
  }
  const bands = data ? recoveryBands(data) : [];
  return (
    <details
      className="min-w-0 space-y-4 rounded-lg border bg-card p-3 text-sm"
      onToggle={(event) => {
        if (event.currentTarget !== event.target) return;
        if (event.currentTarget.open) void load();
        else {
          client.invalidate();
          setData(null);
          setPage(null);
        }
      }}
    >
      <summary className="flex cursor-pointer items-center gap-2 font-medium">
        <ChartNoAxesColumn className="size-4 text-primary" />
        {ui('OHIP revenue recovery')}
      </summary>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-prose text-xs text-muted-foreground">
          {ui(
            'Your local submissions at this practice across all dates, including closed inquiries. Active charts only.',
          )}{' '}
          {data?.today}
        </p>
        <div className="flex flex-wrap gap-1">
          <Button variant="outline" size="sm" disabled={client.busy} onClick={() => load()}>
            <RefreshCw className="mr-1 size-3.5" />
            {ui('Refresh')}
          </Button>
          {data && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => downloadOhipFile(`ohip-recovery-${data.today}.csv`, recoveryCsv(data))}
            >
              <Download className="mr-1 size-3.5" />
              {ui('Export summary CSV')}
            </Button>
          )}
        </div>
      </div>
      {data && (
        <>
          <div className="grid gap-2 sm:grid-cols-3">
            {categories.map((filter) => {
              const total = bands.reduce((sum, b) => sum + b[filter], 0);
              return (
                <button
                  type="button"
                  key={filter}
                  className="rounded-lg border bg-muted/30 p-3 text-left enabled:hover:border-primary disabled:text-muted-foreground"
                  disabled={client.busy || !total}
                  onClick={() => show({ kind: 'payments', filter, label: amounts[filter] })}
                >
                  <span className="flex items-center justify-between gap-1">
                    {amounts[filter]}
                    {total > 0 && <ChevronRight className="size-4" />}
                  </span>
                  <span className="block break-all text-xl font-semibold tabular-nums">
                    {formatCents(total)}
                  </span>
                </button>
              );
            })}
          </div>
          <section className="space-y-2">
            <h4 className="font-medium">{ui('Payment reviews')}</h4>
            <div className="flex flex-wrap gap-2">
              {(['due', 'unplanned', 'upcoming'] as const).map((filter) => (
                <Button
                  key={filter}
                  variant={page?.selection.filter === filter ? 'default' : 'outline'}
                  size="sm"
                  disabled={client.busy || !data.followUps[filter]}
                  onClick={() => show({ kind: 'payments', filter, label: work[filter] })}
                >
                  {work[filter]} · {data.followUps[filter]}
                </Button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              {ui('Choose submissions without a follow-up to schedule several reviews at once.')}
            </p>
          </section>
          <section className="space-y-1">
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs tabular-nums">
                <thead>
                  <tr className="text-muted-foreground">
                    <th className="text-left font-normal">{ui('Days since upload')}</th>
                    <th className="p-1 font-normal">{ui('Submissions')}</th>
                    {categories.map((key) => (
                      <th className="p-1 font-normal" key={key}>
                        {amounts[key]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {bands.map((b) => (
                    <tr key={b.minAge} className="border-t">
                      <th className="text-left">
                        <button
                          type="button"
                          disabled={client.busy || !b.count}
                          className="flex items-center gap-1 py-2 enabled:text-primary enabled:underline disabled:text-muted-foreground"
                          onClick={() =>
                            show({
                              kind: 'payments',
                              filter: 'variance',
                              minAge: b.minAge,
                              maxAge: b.maxAge,
                              label: ui('Days since upload') + ' · ' + b.label,
                            })
                          }
                        >
                          {b.label}
                          {b.count > 0 && <ChevronRight className="size-3.5" />}
                        </button>
                      </th>
                      <td className="p-1">{b.count}</td>
                      {categories.map((key) => (
                        <td key={key} className="p-1">
                          {formatCents(b[key])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">
              {ui('Rejected services are excluded. Each submission with a balance counts once.')}
            </p>
          </section>
          <section className="space-y-2 rounded-md bg-muted/40 p-3">
            <h4 className="font-medium">{ui('Payments recorded in the last 7 days')}</h4>
            <p className="text-xs text-muted-foreground">
              {data.week.from} – {data.today} ·{' '}
              {ui('Local entries by recording date in Toronto. Verify deposits separately.')}
            </p>
            <dl className="grid gap-2 sm:grid-cols-3">
              {(['first', 'increase', 'decrease'] as const).map((key) => (
                <div key={key} className="flex flex-wrap justify-between gap-x-2 sm:block">
                  <dt className="text-xs text-muted-foreground">{movements[key]}</dt>
                  <dd className="font-semibold tabular-nums">{formatCents(data.week[key])}</dd>
                </div>
              ))}
            </dl>
          </section>
          <section className="space-y-2">
            <h4 className="font-medium">{ui('Imported lines for review')}</h4>
            <p className="text-xs text-muted-foreground">
              {ui(
                'Only imports linked to this practice. Earlier reports remain in reconciliation. Imported lines are excluded from these totals.',
              )}
            </p>
            <div className="flex flex-wrap gap-2">
              {(['unmatched', 'ambiguous', 'resolved'] as const).map((filter) => (
                <Button
                  key={filter}
                  size="sm"
                  variant="outline"
                  disabled={client.busy || !data.imports[filter]}
                  onClick={() => show({ kind: 'imports', filter, label: imports[filter] })}
                >
                  {imports[filter]} · {data.imports[filter]}
                </Button>
              ))}
            </div>
          </section>
          <section className="space-y-1">
            <h4 className="font-medium">{ui('Recurring rejections')}</h4>
            <p className="text-xs text-muted-foreground">
              {ui(
                'Top 10 fee and reason pairs on at least two claims in the last 365 days. Includes corrected claims.',
              )}
            </p>
            {!data.patterns.length && <p className="text-sm">{ui('No recurring rejections')}</p>}
            {data.patterns.map(({ feeCode, reason, claims, latest }) => (
              <button
                key={feeCode + reason}
                type="button"
                disabled={client.busy}
                className="flex w-full flex-wrap items-center gap-2 rounded-md px-2 py-2 text-left hover:bg-muted"
                onClick={() =>
                  show({
                    kind: 'payments',
                    filter: 'all',
                    pattern: { feeCode, reason },
                    label: feeCode + ' · ' + reason,
                  })
                }
              >
                <span className="font-semibold">
                  {feeCode} · {reason}
                </span>
                <span>
                  {ui('Claims')} · {claims}
                </span>
                <span className="ml-auto text-xs text-muted-foreground">
                  {ui('Latest report')} {latest}
                </span>
                <ChevronRight className="size-4" />
              </button>
            ))}
          </section>
        </>
      )}
      <div ref={results} tabIndex={-1} className="scroll-mt-20 focus:outline-none" aria-busy={client.busy}>
        {client.busy && <p role="status">{ui('Loading…')}</p>}
        {client.error && (
          <p role="alert" className="text-destructive">
            {client.error}
          </p>
        )}
        {saved && (
          <p role="status" className="rounded-md bg-primary/10 p-2 font-medium">
            {ui('Reminders scheduled')} · {saved.count} · {saved.nextDay}
          </p>
        )}
        {page && (
          <div className="space-y-2 border-t pt-2">
            <div className="flex items-center justify-between">
              <h4 className="font-semibold">
                {page.selection.label} · {page.result.count}
              </h4>
              <Button size="sm" variant="ghost" disabled={client.busy} onClick={() => setPage(null)}>
                {ui('Close')}
              </Button>
            </div>
            {page.selection.filter === 'unplanned' && (
              <label className="flex flex-wrap items-center gap-2 text-sm">
                {ui('Days since upload')}
                <select
                  className="h-9 rounded-md border bg-background px-2"
                  value={page.selection.minAge ?? 0}
                  disabled={client.busy}
                  onChange={(event) =>
                    show({
                      kind: 'payments',
                      filter: 'unplanned',
                      label: work.unplanned,
                      minAge: Number(event.currentTarget.value),
                    })
                  }
                >
                  {[0, 7, 14, 30, 60, 90].map((age) => (
                    <option key={age} value={age}>
                      {age}+
                    </option>
                  ))}
                </select>
              </label>
            )}
            {page.kind === 'payments' && !page.result.items.length && (
              <p role="status">{ui('No matching visits')}</p>
            )}
            <div className="divide-y">
              {page.kind === 'payments' &&
              page.selection.filter === 'unplanned' &&
              page.result.items.length > 0 ? (
                <OhipReviewPlanner
                  practiceId={practiceId}
                  page={page.result}
                  client={client}
                  done={done}
                  scheduled={refreshFollowups}
                  reload={() => refreshFollowups()}
                />
              ) : page.kind === 'payments' ? (
                page.result.items.map((row) => (
                  <PaymentRow
                    key={row.noteId + row.batchId}
                    row={row}
                    today={page.result.today}
                    done={done}
                    reload={() => refreshFollowups()}
                  />
                ))
              ) : (
                page.result.items.map((row) => (
                  <ImportRow
                    key={row.lineId + row.version}
                    row={row}
                    busy={client.busy}
                    update={(stage) => update(row, stage)}
                  />
                ))
              )}
            </div>
            {(page.offset > 0 || page.result.count > 25) && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button
                  variant="outline"
                  disabled={client.busy || !page.offset}
                  onClick={() => show(page.selection, page.offset - 25)}
                >
                  {ui('Previous page')}
                </Button>
                <span>
                  {page.offset + 1}–{page.offset + page.result.items.length} / {page.result.count}
                </span>
                <Button
                  variant="outline"
                  disabled={client.busy || page.offset + 25 >= page.result.count}
                  onClick={() => show(page.selection, page.offset + 25)}
                >
                  {ui('Next page')}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </details>
  );
}
