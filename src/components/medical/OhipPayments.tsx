import { useState } from 'react';
import { CalendarClock, ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { formatCents } from '@/lib/ohip';
import type {
  OntarioFollowupStage,
  OntarioPayment,
  OntarioPaymentRow,
  OntarioPayments,
} from '@/lib/api/database.types';
import { OhipWorksheet } from './OhipWorksheet';
import { OhipPaymentForm } from './OhipPaymentForm';

const selectStyle = 'block h-10 w-full rounded-md border bg-background px-2';
type Target = Pick<OntarioPaymentRow, 'noteId' | 'batchId'>;
type ReviewProps = { target: Target; data: OntarioPayment; reload: () => void };

function Inquiry({ target, data, reload }: ReviewProps) {
  const ui = useUiTranslation(),
    client = useWorkflowClient(data.stamp);
  const [stage, setStage] = useState<OntarioFollowupStage>('planned');
  const [nextDay, setDate] = useState(''),
    [reference, setReference] = useState('');
  const [confirmed, confirm] = useState(false);
  const previous = data.history[0];
  const changed = previous && previous.report !== (data.advice[0]?.reference ?? null);
  const canClose = previous && (previous.stage !== 'closed' || changed);
  const valid =
    (stage === 'closed' ? canClose : nextDay >= data.today) &&
    (stage !== 'sent' || /^[A-Za-z0-9][A-Za-z0-9._/-]{0,63}$/.test(reference.trim()));
  const labels = {
    planned: ui('Review scheduled'),
    sent: ui('External inquiry recorded'),
    closed: ui('Closed'),
  };
  async function save() {
    if (!valid || !confirmed) return;
    const result = await client.run('ohip/follow-up', {
      ...target,
      stamp: data.stamp,
      confirmed,
      stage,
      nextDay: stage === 'closed' ? undefined : nextDay,
      reference: stage === 'sent' ? reference : undefined,
    });
    if (result) reload();
  }
  return (
    <section className="space-y-2">
      {changed && (
        <p role="status" className="font-medium">
          {ui('New report since last review')}
        </p>
      )}
      {!!data.history.length && (
        <details open className="rounded-md bg-muted p-3">
          <summary className="cursor-pointer font-medium">{ui('Inquiry history')}</summary>
          <ol className="divide-y">
            {data.history.map((entry, i) => (
              <li key={i} className="flex flex-wrap gap-x-3 gap-y-1 break-words py-2 text-xs">
                <time dateTime={entry.recorded}>{new Date(entry.recorded).toLocaleString()}</time>
                <strong>{labels[entry.stage]}</strong>
                {entry.reference && <span>{entry.reference}</span>}
                {entry.nextDay && (
                  <span>
                    {ui('Due')} {entry.nextDay}
                  </span>
                )}
                <span>{entry.report ?? ui('Awaiting payment')}</span>
              </li>
            ))}
          </ol>
        </details>
      )}
      <details className="rounded-md border p-3">
        <summary className="cursor-pointer font-semibold">{ui('Track a payment inquiry')}</summary>
        <fieldset className="mt-2 min-w-0 space-y-3" disabled={client.busy}>
          <p className="text-sm text-muted-foreground">
            {ui('This log stays in the clinic. It sends nothing and leaves payment totals unchanged.')}
          </p>
          <div className="grid gap-3 sm:grid-cols-2" onChange={() => confirm(false)}>
            <label>
              {ui('Follow-up action')}
              <select
                className={selectStyle}
                value={stage}
                onChange={(e) => setStage(e.target.value as OntarioFollowupStage)}
              >
                <option value="planned">{ui('Schedule review')}</option>
                <option value="sent">{ui('Log an external inquiry')}</option>
                {canClose && <option value="closed">{ui('Close inquiry')}</option>}
              </select>
            </label>
            {stage !== 'closed' && (
              <label>
                {ui('Next review date')}
                <Input
                  type="date"
                  min={data.today}
                  value={nextDay}
                  onChange={(e) => setDate(e.target.value)}
                />
              </label>
            )}
            {stage === 'sent' && (
              <div className="sm:col-span-2">
                <label>
                  {ui('Inquiry reference')}
                  <Input
                    maxLength={64}
                    autoComplete="off"
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                  />
                </label>
                <p className="mt-1 text-xs">{ui('Use a reference without patient or bank details.')}</p>
              </div>
            )}
          </div>
          <label className="flex gap-2">
            <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
            {ui('I checked the file and the follow-up action.')}
          </label>
          <Button disabled={!valid || !confirmed} onClick={save}>
            {ui('Save follow-up')}
          </Button>
          {client.error && <p role="alert">{client.error}</p>}
        </fieldset>
      </details>
    </section>
  );
}

function PaymentDetail({ target, data, reload, done }: ReviewProps & { done: () => void }) {
  const ui = useUiTranslation();
  const latest = data.advice[0];
  const revisable = !latest || latest.lines.some((line) => line.status !== 'rejected');
  return (
    <div className="space-y-3 rounded-md border p-3">
      <p className="break-words font-medium">
        {data.patient} · {data.day} · {data.file} · {data.upload}
      </p>
      <div className="divide-y rounded-md bg-muted px-3">
        {data.items.map((item, i) => {
          const line = latest?.lines[i];
          const difference = line && line.status !== 'rejected' ? item.feeCents - line.paidCents : 0;
          return (
            <div key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 tabular-nums">
              <strong>
                {item.feeCode} × {item.services}
              </strong>
              <span>
                {formatCents(item.feeCents)} → {line ? formatCents(line.paidCents) : '—'}
              </span>
              {line?.status === 'rejected' && <span>{ui('Rejected')}</span>}
              {line?.reason && <span>{line.reason}</span>}
              {!!difference && (
                <span className="ml-auto font-medium">
                  {difference > 0 ? ui('Shortfall') : ui('Overpayment')} · {formatCents(Math.abs(difference))}
                </span>
              )}
            </div>
          );
        })}
      </div>
      {data.advice.map((a) => (
        <details key={a.reference} className="break-words text-sm">
          <summary className="cursor-pointer">
            {ui('Report reference')} · {a.reference} · {a.day}
          </summary>
          {a.lines.map((line, i) => (
            <p key={i}>
              {line.feeCode} ·{' '}
              {line.status === 'paid'
                ? ui('Paid')
                : line.status === 'rejected'
                  ? ui('Rejected')
                  : ui('Adjusted')}{' '}
              · {formatCents(line.paidCents)} {line.reason}
            </p>
          ))}
        </details>
      ))}
      <Inquiry target={target} data={data} reload={reload} />
      {revisable && (
        <OhipPaymentForm
          {...target}
          stamp={data.stamp}
          today={data.today}
          items={data.items}
          previous={latest}
          revision={!!latest}
          done={done}
        />
      )}
      {latest && revisable && (
        <OhipWorksheet adjustments batch={{ id: target.batchId, name: data.file }} done={done} />
      )}
    </div>
  );
}

export function PaymentRow({
  row,
  today,
  reload,
  done,
}: {
  row: OntarioPaymentRow;
  today: string;
  reload: () => void;
  done: () => void;
}) {
  const ui = useUiTranslation(),
    client = useWorkflowClient(row.batchId + row.noteId);
  const [data, set] = useState<OntarioPayment | null>(null);
  const target = { noteId: row.noteId, batchId: row.batchId };
  async function toggle() {
    set(data ? null : await client.run<OntarioPayment>('ohip/payment', target));
  }
  return (
    <div className="min-w-0 py-1">
      <button
        type="button"
        disabled={client.busy}
        aria-expanded={!!data}
        onClick={toggle}
        className="flex w-full items-center gap-2 rounded-md p-2 text-left hover:bg-muted"
      >
        <span className="min-w-0 flex-1 space-y-1 break-words">
          <span className="block font-semibold">
            {row.patient} · {row.day}
          </span>
          <span className="block text-xs text-muted-foreground">
            {row.file} · #{row.position} · {ui('Days since upload')} {row.age}{' '}
            {row.report && ' · ' + row.report}
          </span>
          {row.changed && (
            <span className="block font-medium text-primary">{ui('New report since last review')}</span>
          )}
          {row.nextDay && (
            <span className={row.nextDay <= today ? 'block font-semibold text-primary' : 'block'}>
              {ui('Due')} {row.nextDay}
            </span>
          )}
          {row.closed && <span className="block text-xs">{ui('Closed')}</span>}
        </span>
        <span className="text-right tabular-nums">
          {row.pending && (
            <span className="block">
              {ui('Awaiting payment')} · {formatCents(row.billed)}
            </span>
          )}
          {!!row.short && (
            <span className="block">
              {ui('Shortfall')} · {formatCents(row.short)}
            </span>
          )}
          {!!row.excess && (
            <span className="block">
              {ui('Overpayment')} · {formatCents(row.excess)}
            </span>
          )}
          {!!row.rejected && (
            <span className="block">
              {ui('Rejected')} · {formatCents(row.rejected)}
            </span>
          )}
          {!row.pending && !row.short && !row.excess && !row.rejected && (
            <span>
              {ui('Paid')} · {formatCents(row.paid ?? 0)}
            </span>
          )}
        </span>
        {data ? <ChevronDown className="size-4 shrink-0" /> : <ChevronRight className="size-4 shrink-0" />}
      </button>
      {client.error && <p role="alert">{client.error}</p>}
      {data && <PaymentDetail key={data.stamp} target={target} data={data} reload={reload} done={done} />}
    </div>
  );
}

export function OhipPayments({
  done,
  reminders: due,
  onReminders,
}: {
  done: () => void;
  reminders: number;
  onReminders: (count: number) => void;
}) {
  const ui = useUiTranslation(),
    client = useWorkflowClient('ohip-payments');
  const [filter, setFilter] = useState('open'),
    [minAge, setAge] = useState(0);
  const [search, setSearch] = useState(''),
    [offset, setOffset] = useState(0);
  const [data, set] = useState<OntarioPayments | null>(null);
  const filters = {
    open: ui('Needs attention'),
    due: ui('Due or changed'),
    tracked: ui('Open inquiries'),
    unplanned: ui('No follow-up yet'),
    upcoming: ui('Upcoming reviews'),
    awaiting: ui('Awaiting payment'),
    short: ui('Shortfall'),
    excess: ui('Overpayment'),
    closed: ui('Closed'),
    all: ui('All submitted claims'),
  };
  async function load(start = 0, view = filter, age = minAge) {
    set(null);
    const result = await client.run<OntarioPayments>('ohip/payments', {
      filter: view,
      minAge: age,
      search,
      offset: start,
    });
    if (result) {
      onReminders(result.reminders);
      setOffset(start);
      set(result);
    }
  }
  return (
    <details
      className="min-w-0 space-y-3 rounded-lg border bg-card p-3"
      onToggle={(e) => {
        if (e.currentTarget === e.target && e.currentTarget.open && !data && !client.busy) void load();
      }}
    >
      <summary className="flex cursor-pointer items-center gap-2 font-medium">
        <CalendarClock className="size-4" />
        {ui('OHIP payment follow-up across all dates')}
        {due > 0 && (
          <span className="ml-auto rounded-full bg-primary/10 px-2 py-1 text-xs font-semibold text-primary">
            {ui('Due or changed')} · {due}
          </span>
        )}
      </summary>
      <p className="text-sm text-muted-foreground">
        {ui('Each row is one claim in a submitted file. Shortfalls exclude rejected services.')}
      </p>
      <fieldset className="grid min-w-0 gap-2 sm:grid-cols-2" disabled={client.busy}>
        <label>
          {ui('Filter')}
          <select
            className={selectStyle}
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              void load(0, e.target.value);
            }}
          >
            {Object.entries(filters).map(([key, label]) => (
              <option value={key} key={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {ui('Days since upload')}
          <select
            className={selectStyle}
            value={minAge}
            onChange={(e) => {
              const age = Number(e.target.value);
              setAge(age);
              void load(0, filter, age);
            }}
          >
            {[0, 7, 14, 30, 60, 90].map((n) => (
              <option key={n} value={n}>
                {n}+
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap items-end gap-2 sm:col-span-2">
          <label className="grow">
            {ui('Find a patient, fee, reason code or reference')}
            <Input
              type="search"
              autoComplete="off"
              maxLength={100}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                set(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void load();
                }
              }}
            />
          </label>
          <Button variant="outline" onClick={() => load()}>
            <RefreshCw className="size-4" />
            {ui('Search')}
          </Button>
        </div>
      </fieldset>
      {client.error && <p role="alert">{client.error}</p>}
      {data && (
        <>
          <dl className="grid grid-cols-2 gap-2 rounded-lg bg-muted p-3 sm:grid-cols-4">
            {[
              [ui('OHIP claims'), String(data.count)],
              [ui('Awaiting payment'), formatCents(data.awaiting)],
              [ui('Shortfall'), formatCents(data.short)],
              [ui('Overpayment'), formatCents(data.excess)],
            ].map(([key, value]) => (
              <div key={key}>
                <dt className="text-xs text-muted-foreground">{key}</dt>
                <dd className="font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          {!data.items.length && <p role="status">{ui('No matching visits')}</p>}
          <div className="divide-y">
            {data.items.map((row) => (
              <PaymentRow
                key={row.batchId + row.noteId}
                row={row}
                today={data.today}
                reload={() => load(data.items.length === 1 ? Math.max(0, offset - 25) : offset)}
                done={done}
              />
            ))}
          </div>
          {(offset > 0 || data.count > 25) && (
            <div className="flex items-center gap-2">
              <Button
                disabled={offset === 0}
                variant="outline"
                onClick={() => load(Math.max(0, offset - 25))}
              >
                {ui('Previous page')}
              </Button>
              <span>
                {Math.min(data.count, offset + 1)}–{Math.min(data.count, offset + 25)} / {data.count}
              </span>
              <Button
                disabled={offset + 25 >= data.count}
                variant="outline"
                onClick={() => load(offset + 25)}
              >
                {ui('Next page')}
              </Button>
            </div>
          )}
        </>
      )}
    </details>
  );
}
