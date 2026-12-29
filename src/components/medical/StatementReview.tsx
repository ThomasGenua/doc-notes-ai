import { useState, useMemo, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { formatCents } from '@/lib/ohip';
import { readBank, reconcile, rosterReview, rosterFile, rosterHeaders } from '@/lib/statementReview';
import type { OntarioDeposits } from '@/lib/api/database.types';

function Import({ header, load }: { header: string; load: (raw: string) => void }) {
  const ui = useUiTranslation(),
    [error, fail] = useState(false),
    serial = useRef(0);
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
  return (
    <details className="rounded-lg bg-muted p-3 text-sm">
      <summary className="cursor-pointer font-semibold">{ui('Match bank deposits')}</summary>
      <Import
        header="date,reference,amount"
        load={(v) => {
          select(null);
          set(v ? readBank(v, data.today) : []);
        }}
      />
      {!!credits.length && (
        <div className="my-2 max-h-64 divide-y overflow-auto">
          <p>{ui('Exact matches within 30 days, up to two reports. Review each match.')}</p>
          {review.rows.map((r) => (
            <div key={r.reference} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                {r.day} · {r.reference} · {formatCents(r.amount)}
              </span>
              {r.keys.length ? (
                <Button type="button" size="sm" variant="outline" onClick={() => select(r)}>
                  {ui('Review')} · {r.keys.length}
                </Button>
              ) : r.ambiguous ? (
                ui('Multiple possibilities')
              ) : (
                ui('No match')
              )}
            </div>
          ))}
          <strong>
            {ui('Unmatched reports aged 14 days or more')} · {review.missing.length}
          </strong>
          {review.missing.map((r) => (
            <p key={r.key}>
              {r.day} · {r.reference} · {formatCents(r.amount)}
            </p>
          ))}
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
