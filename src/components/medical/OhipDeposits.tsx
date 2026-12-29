import { BankReview, type BankData } from './StatementReview';
import { useState } from 'react';
import { Landmark } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { formatCents } from '@/lib/ohip';
import type { OntarioDeposits, OntarioMovement } from '@/lib/api/database.types';

function Movement({ item }: { item: OntarioMovement }) {
  return (
    <span className="flex min-w-0 flex-1 flex-wrap gap-x-3">
      <span className="break-all font-medium">{item.reference}</span>
      <span>
        {item.day} · × {item.count}
      </span>
      <span className="ml-auto tabular-nums">{formatCents(item.amount)}</span>
    </span>
  );
}

function Match({ data, reload, bank }: { data: OntarioDeposits; reload: () => void; bank: BankData }) {
  const ui = useUiTranslation(),
    client = useWorkflowClient('ohip-deposit');
  const [selected, set] = useState<string[]>([]);
  const [day, setDay] = useState(data.today),
    [reference, setReference] = useState('');
  const [actual, setActual] = useState(''),
    [reason, setReason] = useState('');
  const [confirmed, confirm] = useState(false);
  const reports = data.reports.filter((r) => selected.includes(r.key));
  const expected = reports.reduce((sum, r) => sum + r.amount, 0);
  const valid = /^-?\d{1,12}$/.test(actual);
  const difference = valid ? Number(actual) - expected : null;
  const duplicate =
    data.statement?.posted.some((p) => p.reference.toLowerCase() === reference.trim().toLowerCase()) ||
    data.history.some((p) => !p.reversed && p.reference.toLowerCase() === reference.trim().toLowerCase());
  async function save() {
    if (
      await client.run('ohip/deposit', {
        confirmed,
        day,
        reference,
        actual: Number(actual),
        reports: selected,
        reason: difference ? reason : undefined,
      })
    ) {
      bank.set(bank.credits.filter((c) => c.reference.toLowerCase() !== reference.trim().toLowerCase()));
      reload();
    }
  }
  return (
    <fieldset className="min-w-0 space-y-3" disabled={client.busy}>
      <BankReview
        data={data}
        bank={bank}
        select={(row) => {
          confirm(false);
          set(row?.keys ?? []);
          setDay(row?.day ?? data.today);
          setActual(row ? String(row.amount) : '');
          setReference(row?.reference ?? '');
          setReason('');
        }}
      />
      {!data.reports.length ? (
        <p>{ui('No unmatched payments')}</p>
      ) : (
        <>
          <div className="space-y-3" onChange={() => confirm(false)}>
            <p className="text-sm">
              {ui('Choose the reports on one statement. Adjustments show only the change in payment.')}
            </p>
            <div className="max-h-60 divide-y overflow-auto rounded-md border px-3">
              {data.reports.map((r) => (
                <label key={r.key} className="flex gap-2 py-2">
                  <input
                    type="checkbox"
                    checked={selected.includes(r.key)}
                    disabled={selected.length >= 100 && !selected.includes(r.key)}
                    onChange={(e) =>
                      set(e.target.checked ? [...selected, r.key] : selected.filter((key) => key !== r.key))
                    }
                  />
                  <Movement item={r} />
                </label>
              ))}
            </div>
            {data.more && <p role="status">{ui('Showing the oldest 500 unmatched reports.')}</p>}
            <div className="grid gap-2 sm:grid-cols-3">
              <label>
                {ui('Deposit date')}
                <Input type="date" value={day} max={data.today} onChange={(e) => setDay(e.target.value)} />
              </label>
              <label>
                {ui('Deposit reference')}
                <Input
                  maxLength={64}
                  autoComplete="off"
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                />
              </label>
              <label>
                {ui('Bank amount in CAD cents')}
                <Input
                  inputMode="text"
                  maxLength={13}
                  value={actual}
                  onChange={(e) => setActual(e.target.value)}
                />
              </label>
            </div>
            <p className="text-xs text-muted-foreground">
              {ui('Use a reference without patient or bank details.')}
            </p>
            <div
              className="flex flex-wrap gap-3 rounded-md bg-muted p-3 font-medium tabular-nums"
              aria-live="polite"
            >
              <span>
                {ui('Report total')} · {formatCents(expected)}
              </span>
              {difference !== null && (
                <span>
                  {ui('Difference')} · {formatCents(difference)}
                </span>
              )}
            </div>
            {duplicate && (
              <p role="alert" className="text-destructive">
                {ui('Reference already in use')}
              </p>
            )}
            {!!difference && (
              <label className="block">
                {ui('Reason for difference')}
                <Input maxLength={160} value={reason} onChange={(e) => setReason(e.target.value)} />
              </label>
            )}
          </div>
          <label className="flex gap-2">
            <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
            {ui('I checked the bank statement and report totals.')}
          </label>
          <Button
            disabled={
              !confirmed ||
              duplicate ||
              !reports.length ||
              !day ||
              day > data.today ||
              reports.some((r) => r.day > day) ||
              !/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,63}$/.test(reference.trim()) ||
              !valid ||
              (!!difference && !reason.trim())
            }
            onClick={save}
          >
            {ui('Record deposit')}
          </Button>
          {client.error && <p role="alert">{client.error}</p>}
        </>
      )}
    </fieldset>
  );
}

function Posted({ row, reload }: { row: OntarioDeposits['history'][number]; reload: () => void }) {
  const ui = useUiTranslation(),
    client = useWorkflowClient(row.id);
  const [reason, setReason] = useState('');
  const [undo, setUndo] = useState(false);
  return (
    <details className="border-t py-2">
      <summary className="cursor-pointer break-words">
        {row.reference} · {row.day} · {formatCents(row.actual)}
        {row.reversed
          ? ' · ' + ui('Reversed')
          : row.reason && ' · ' + ui('Difference') + ' ' + formatCents(row.actual - row.expected)}
      </summary>
      <div className="space-y-2 py-2 pl-3">
        {row.reports.map((item, index) => (
          <Movement key={index} item={item} />
        ))}
        <p>
          {ui('Report total')} · {formatCents(row.expected)}
        </p>
        {row.reason && (
          <p className="break-words">
            {ui('Reason for difference')} · {row.reason}
          </p>
        )}
        {row.reversed ? (
          <p className="break-words">
            {ui('Reversed')} · {new Date(row.reversed).toLocaleString()} · {row.reversal}
          </p>
        ) : !undo ? (
          <Button variant="outline" size="sm" onClick={() => setUndo(true)}>
            {ui('Reverse match')}
          </Button>
        ) : (
          <fieldset className="space-y-2" disabled={client.busy}>
            <label>
              {ui('Reason for reversal')}
              <Input maxLength={160} value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="destructive"
                disabled={!reason.trim()}
                onClick={async () => {
                  if (await client.run('ohip/reverse-deposit', { id: row.id, reason, confirmed: true }))
                    reload();
                }}
              >
                {ui('Release reports for matching')}
              </Button>
              <Button variant="outline" onClick={() => setUndo(false)}>
                {ui('Cancel')}
              </Button>
            </div>
            {client.error && <p role="alert">{client.error}</p>}
          </fieldset>
        )}
      </div>
    </details>
  );
}

export function OhipDeposits() {
  const ui = useUiTranslation(),
    client = useWorkflowClient('ohip-deposits');
  const [data, set] = useState<OntarioDeposits | null>(null);
  const [bank, store] = useState<{ scope: string; credits: BankData['credits'] } | null>(null);
  const [offset, setOffset] = useState(0);
  async function load(start = 0) {
    set(null);
    const result = await client.run<OntarioDeposits>('ohip/deposits', { offset: start, statement: true });
    if (result) {
      if (!result.statement || result.statement.scope !== bank?.scope) store(null);
      setOffset(start);
      set(result);
    }
  }
  return (
    <details
      className="min-w-0 space-y-3 rounded-lg border bg-card p-3"
      onToggle={(e) => {
        if (e.target !== e.currentTarget) return;
        if (!e.currentTarget.open) {
          client.invalidate();
          set(null);
          store(null);
          return;
        }
        if (e.currentTarget.open && !data && !client.busy) void load();
      }}
    >
      <summary className="flex cursor-pointer items-center gap-2 font-medium">
        <Landmark className="size-4" />
        {ui('Bank deposits across all dates')}
      </summary>
      <Button size="sm" variant="outline" disabled={client.busy} onClick={() => load()}>
        {ui('Refresh')}
      </Button>
      {client.error && <p role="alert">{client.error}</p>}
      {data && (
        <>
          <div className="flex flex-wrap gap-3 rounded-md bg-muted p-3 tabular-nums">
            <span>
              {ui('Deposited')} · {formatCents(data.totals.actual)}
            </span>
            <span>
              {ui('Report total')} · {formatCents(data.totals.expected)}
            </span>
            <span>
              {ui('Difference')} × {data.totals.differences} ·{' '}
              {formatCents(data.totals.actual - data.totals.expected)}
            </span>
          </div>
          <Match
            data={data}
            bank={{
              credits: bank && bank.scope === data.statement?.scope ? bank.credits : [],
              set: (credits) =>
                store(credits.length && data.statement ? { credits, scope: data.statement.scope } : null),
            }}
            reload={() => load()}
          />
          {!!data.history.length && <h4 className="font-medium">{ui('Deposit history')}</h4>}
          {data.history.map((row) => (
            <Posted key={row.id} row={row} reload={() => load()} />
          ))}
          <div className="flex gap-2">
            {!!offset && (
              <Button variant="outline" onClick={() => load(offset - 25)}>
                {ui('Newer')}
              </Button>
            )}
            {data.older && (
              <Button variant="outline" onClick={() => load(offset + 25)}>
                {ui('Older')}
              </Button>
            )}
          </div>
        </>
      )}
    </details>
  );
}
