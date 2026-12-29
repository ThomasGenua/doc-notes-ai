import { useEffect, useState, useMemo, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { formatCents } from '@/lib/ohip';
import { readBank, reconcile, rosterReview, rosterFile, rosterHeaders } from '@/lib/statementReview';
import type { OntarioDeposits } from '@/lib/api/database.types';

function Import({ header, load }: { header: string; load: (raw: string) => void }) {
  const ui = useUiTranslation(),
    [error, fail] = useState(false),
    serial = useRef(0);
  useEffect(
    () => () => {
      serial.current++;
    },
    [],
  );
  return (
    <div className="grid gap-2">
      <p>{ui('Local CSV in CAD. Use anonymous references only.')}</p>
      <code className="break-all">{header}</code>
      <input
        aria-label={ui('Import CSV')}
        type="file"
        accept=".csv,text/csv"
        onChange={async (e) => {
          const file = e.target.files?.[0],
            n = ++serial.current;
          e.target.value = '';
          fail(false);
          load('');
          if (!file) return;
          try {
            if (file.size > 500000) throw Error();
            const value = await file.text();
            if (n === serial.current) {
              if (!value) throw Error();
              load(value);
            }
          } catch {
            if (n === serial.current) fail(true);
          }
        }}
      />
      {error && (
        <p role="alert">{ui('Check headers, dates, amounts and duplicate references. Limit 2,000 rows.')}</p>
      )}
    </div>
  );
}
export type BankData = {
  credits: ReturnType<typeof readBank>;
  set: (credits: ReturnType<typeof readBank>) => void;
};
type Credit = ReturnType<typeof reconcile>['rows'][number];
export function BankReview({
  data,
  select,
  bank,
}: {
  bank: BankData;
  data: OntarioDeposits;
  select: (row: Credit | null) => void;
}) {
  const ui = useUiTranslation();
  const { credits, set } = bank;
  const review = useMemo(() => reconcile(credits, data), [credits, data]);
  const labels = {
    all: ui('All'),
    suggested: ui('Suggested matches'),
    manual: ui('Manual review'),
    posted: ui('Previously recorded'),
    conflict: ui('Reference conflict'),
  };
  type Filter = keyof typeof labels;
  const [filter, show] = useState<Filter>('all');
  const [offset, page] = useState(0);
  const filtered = filter === 'all' ? review.rows : review.rows.filter((r) => r.status === filter);
  function reset() {
    select(null);
    set([]);
    show('all');
    page(0);
  }
  return (
    <details className="rounded-lg bg-muted p-3 text-sm">
      <summary className="cursor-pointer font-semibold">{ui('Match bank deposits')}</summary>
      <Import
        header="date,reference,amount"
        load={(v) => {
          reset();
          if (v) set(readBank(v, data.today));
        }}
      />
      {!!credits.length && (
        <div className="my-3 space-y-3">
          <p>{ui('Exact matches within 30 days, up to two reports. Review each match.')}</p>
          {review.incomplete && (
            <p className="font-medium" role="status">
              {ui('Incomplete ledger. Check all references and match manually.')}
            </p>
          )}
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
            {(Object.keys(labels) as Filter[]).map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={filter === key}
                className={
                  'rounded-md border bg-background p-2 text-left ' +
                  (filter === key ? 'border-primary ring-1 ring-primary' : '')
                }
                onClick={() => {
                  select(null);
                  show(key);
                  page(0);
                }}
              >
                <span className="block text-xs">
                  {labels[key]} · {review.counts[key]}
                </span>
                <strong className="block break-all tabular-nums">{formatCents(review.totals[key])}</strong>
              </button>
            ))}
          </div>
          <div className="max-h-72 divide-y overflow-auto">
            {filtered.length === 0 && <p>{ui('No matching items')}</p>}
            {filtered.slice(offset, offset + 25).map((r) => (
              <div key={r.reference} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <p className="break-all">
                    {r.day} · {r.reference} · {formatCents(r.amount)}
                  </p>
                  {r.status === 'conflict' && r.prior && (
                    <p className="font-medium text-destructive">
                      {labels.conflict} · {ui('Deposited')} {r.prior.day} · {formatCents(r.prior.actual)}
                    </p>
                  )}
                  {r.status === 'posted' && <p className="text-muted-foreground">{labels.posted}</p>}
                  {r.status === 'manual' && (
                    <p>
                      {review.incomplete
                        ? labels.manual
                        : r.ambiguous
                          ? ui('Multiple possibilities')
                          : ui('No match')}
                    </p>
                  )}
                </div>
                {r.status === 'suggested' ? (
                  <Button type="button" size="sm" variant="outline" onClick={() => select(r)}>
                    {ui('Review')} · {r.keys.length}
                  </Button>
                ) : (
                  r.status === 'manual' &&
                  data.reports.length > 0 && (
                    <Button type="button" size="sm" variant="outline" onClick={() => select(r)}>
                      {ui('Use bank row')}
                    </Button>
                  )
                )}
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {filtered.length > 25 && (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={offset === 0}
                  onClick={() => page(offset - 25)}
                >
                  {ui('Previous')}
                </Button>
                <span>
                  {offset + 1}–{Math.min(offset + 25, filtered.length)} / {filtered.length}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={offset + 25 >= filtered.length}
                  onClick={() => page(offset + 25)}
                >
                  {ui('Next')}
                </Button>
              </>
            )}
            <Button type="button" variant="ghost" size="sm" onClick={reset}>
              {ui('Clear statement')}
            </Button>
          </div>
          <details>
            <summary className="cursor-pointer font-semibold">
              {ui('Unmatched reports aged 14 days or more')} · {review.missing.length}
            </summary>
            <div className="max-h-56 overflow-auto">
              {review.missing.map((r) => (
                <p className="break-all" key={r.key}>
                  {r.day} · {r.reference} · {formatCents(r.amount)}
                </p>
              ))}
            </div>
          </details>
        </div>
      )}
    </details>
  );
}
export function RosterReview() {
  const ui = useUiTranslation();
  const [expected, plan] = useState<ReturnType<typeof rosterFile>>(),
    [paid, posted] = useState<ReturnType<typeof rosterFile>>();
  const result = useMemo(
    () => (expected && paid ? rosterReview(expected, paid) : undefined),
    [expected, paid],
  );
  const t = result?.totals;
  return (
    <details className="rounded-lg border p-3">
      <summary className="cursor-pointer font-semibold">{ui('FHO roster reconciliation')}</summary>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="min-w-0">
          <strong>
            {ui('Expected')} · {expected?.length ?? '—'}
          </strong>
          <Import
            header={rosterHeaders.expected}
            load={(v) => plan(v ? rosterFile(v, 'expected') : undefined)}
          />
        </div>
        <div className="min-w-0">
          <strong>
            {ui('Paid')} · {paid?.length ?? '—'}
          </strong>
          <Import header={rosterHeaders.paid} load={(v) => posted(v ? rosterFile(v, 'paid') : undefined)} />
        </div>
      </div>
      <p>
        {ui(
          'One row per roster token. Enter gross capitation, outside-use deductions and preventive incentives separately.',
        )}
      </p>
      {t && (
        <div className="max-h-56 overflow-auto">
          <p>
            {ui('Expected')} {formatCents(t.expected)} · {ui('Net')} {formatCents(t.actual)} ·{' '}
            {ui('Deductions')} {formatCents(t.deductions)} · {ui('Incentives')} {formatCents(t.incentives)}
          </p>
          <strong>
            {ui('Capitation differences and outside use')} · {result.exceptions.length}
          </strong>
          {result.exceptions.map((r) => (
            <p key={r.token}>
              {r.token} · {r.missing && ui('No match')} {ui('Expected')} {formatCents(r.target)} ·{' '}
              {ui('Paid')} {formatCents(r.received)} · {ui('Difference')} {formatCents(r.variance)} ·{' '}
              {ui('Deductions')} {formatCents(r.other)} · {ui('Net')} {formatCents(r.net)}
            </p>
          ))}
        </div>
      )}
    </details>
  );
}
