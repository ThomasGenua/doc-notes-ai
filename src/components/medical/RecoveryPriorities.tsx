import { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import type { ClinicBilling } from '@/lib/api/database.types';
import { rankRecovery, recoveryPriorities, type Priority, type PrioritySort } from '@/lib/recoveryPriorities';

export function RecoveryPriorities({
  board,
  open,
  dollars,
}: {
  board: ClinicBilling;
  open: (note: string) => void;
  dollars: (cents: number) => string;
}) {
  const ui = useUiTranslation();
  const [sort, order] = useState<PrioritySort>('balance');
  const [category, filter] = useState<Priority['category'] | 'all'>('all');
  const [unassigned, show] = useState(false);
  const items = recoveryPriorities(board.items);
  if (!items.length) return null;
  const labels = {
    all: ui('All'),
    rejected: ui('Rejected'),
    short: ui('Payment difference'),
    waiting: ui('Awaiting payment'),
  };
  const visible = rankRecovery(
    items.filter(
      (i) => (category === 'all' || category === i.category) && (!unassigned || !i.row.assignedTo),
    ),
    sort,
  );
  const estimated = visible.filter((i) => i.estimate != null);
  const urgent = items.filter((i) => i.row.daysLeft != null && i.row.daysLeft <= 14);
  return (
    <details className="min-w-0 rounded-lg border p-3">
      <summary className="cursor-pointer font-semibold">
        {ui('Recovery priorities')} · {items.length}
        {urgent.length > 0 && (
          <span className="ml-2 text-destructive">
            {ui('Overdue or due in 14 days')} · {urgent.length}
          </span>
        )}
      </summary>
      <div className="mt-3 space-y-3">
        {board.more && <p role="alert">{ui('Partial list. Narrow the date range.')}</p>}
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid min-w-0 gap-1">
            {ui('Filter')}
            <select
              value={category}
              className="rounded border bg-background p-2"
              onChange={(e) => filter(e.target.value as typeof category)}
            >
              {Object.entries(labels).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="grid min-w-0 gap-1">
            {ui('Sort by')}
            <select
              value={sort}
              className="rounded border bg-background p-2"
              onChange={(e) => order(e.target.value as PrioritySort)}
            >
              <option value="balance">{ui('Outstanding balance')}</option>
              <option value="estimate">{ui('Estimated recovery')}</option>
              <option value="deadline">{ui('Due date')}</option>
            </select>
          </label>
          <label className="flex items-center gap-2 py-2">
            <input type="checkbox" checked={unassigned} onChange={(e) => show(e.target.checked)} />
            {ui('Unassigned only')}
          </label>
        </div>
        <div className="grid gap-2 sm:grid-cols-2" role="status">
          <div className="rounded bg-muted/50 p-3">
            <p className="text-xs text-muted-foreground">
              {ui('Outstanding balance')} · {visible.length}
            </p>
            <strong className="text-lg tabular-nums">
              {dollars(visible.reduce((n, i) => n + i.balance, 0))}
            </strong>
          </div>
          <div className="rounded bg-muted/50 p-3">
            <p className="text-xs text-muted-foreground">
              {ui('Estimated recovery')} · {estimated.length} / {visible.length}
            </p>
            <strong className="text-lg tabular-nums">
              {estimated.length ? dollars(estimated.reduce((n, i) => n + i.estimate!, 0)) : '—'}
            </strong>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          {ui(
            'Based on last year’s adjudicated single-line corrections with the same fee and reason. Review against the chart. Payment is uncertain.',
          )}
        </p>
        {!visible.length && <p>{ui('No matching visits')}</p>}
        <div className="max-h-80 divide-y overflow-auto">
          {visible.map(({ row, category: kind, balance, estimate }) => {
            const staff = board.staff?.find((m) => m.id === row.assignedTo);
            return (
              <div key={row.noteId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <Button
                    className="h-auto max-w-full whitespace-normal break-words p-0 text-left"
                    variant="link"
                    type="button"
                    onClick={() => open(row.noteId!)}
                  >
                    <span translate="no">
                      {row.patient} · {row.day}
                    </span>
                    <ArrowUpRight className="ml-1 size-4" aria-hidden />
                  </Button>
                  <p className="text-xs text-muted-foreground">
                    {labels[kind]} · {row.localRevision ? ui('OHIP') : ui('Partner claims')}
                    {row.due && (
                      <span
                        className={
                          row.daysLeft != null && row.daysLeft <= 14 ? 'font-semibold text-destructive' : ''
                        }
                      >
                        {' '}
                        · {ui('Due')} {row.due}
                      </span>
                    )}
                  </p>
                  {row.assignedTo && (
                    <p className="text-xs">
                      {ui('Assigned to')} · {staff?.name ?? ui('Review required')}
                    </p>
                  )}
                </div>
                <div className="tabular-nums sm:text-right">
                  <strong>{dollars(balance)}</strong>
                  {estimate != null && row.correction && (
                    <p className="text-xs">
                      {ui('Estimate')} · {dollars(estimate)} · {ui('Paid')} {row.correction.success}/
                      {row.correction.sample}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </details>
  );
}
