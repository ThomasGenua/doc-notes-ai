import { useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import type { OntarioPaymentRow, OntarioPayments, OntarioPlanPreview } from '@/lib/api/database.types';
import type { useWorkflowClient } from '@/lib/connectedWorkflows';
import { formatCents } from '@/lib/ohip';
import { PaymentRow } from './OhipPayments';

const key = (row: Pick<OntarioPaymentRow, 'batchId' | 'noteId'>) => row.batchId + row.noteId;

export function OhipReviewPlanner({
  practiceId,
  page,
  client,
  done,
  reload,
  scheduled,
}: {
  practiceId: string;
  page: OntarioPayments;
  client: ReturnType<typeof useWorkflowClient>;
  done: () => void;
  reload: () => void;
  scheduled: (count: number, nextDay: string) => void;
}) {
  const ui = useUiTranslation();
  const [selected, select] = useState<string[]>([]);
  const [nextDay, setDay] = useState('');
  const [preview, setPreview] = useState<OntarioPlanPreview | null>(null);
  const items = page.items
    .filter((row) => selected.includes(key(row)))
    .map(({ batchId, noteId }) => ({ batchId, noteId }));
  const input = { practiceId, items, nextDay };

  async function review() {
    const result = await client.run<OntarioPlanPreview>('ohip/payment-plan', input);
    if (result) setPreview(result);
  }
  async function confirm() {
    if (!preview) return;
    const saved = await client.run<{ scheduled: number; nextDay: string }>('ohip/payment-plan', {
      ...input,
      approval: preview.approval,
      confirmed: true,
    });
    if (saved) scheduled(saved.scheduled, saved.nextDay);
    else setPreview(null);
  }

  if (preview) {
    const totals = preview.items.reduce(
      (sum, row) => ({
        awaiting: sum.awaiting + row.awaiting,
        short: sum.short + row.short,
        excess: sum.excess + row.excess,
      }),
      { awaiting: 0, short: 0, excess: 0 },
    );
    return (
      <section className="space-y-3 rounded-md border border-primary/30 p-3">
        <h5 className="flex items-center gap-2 font-semibold">
          <CalendarClock className="size-4" />
          {ui('Next review date')} · {preview.nextDay}
        </h5>
        <p className="text-xs text-muted-foreground">
          {ui('Only local reminders will be added. No messages, claims or payments will be sent.')}
        </p>
        <ul className="divide-y">
          {preview.items.map((row) => (
            <li key={key(row)} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0 break-words">
                <p className="font-medium">
                  {row.patient} · {row.day}
                </p>
                <p className="text-xs text-muted-foreground">
                  {row.file} · #{row.position}
                </p>
              </div>
              <div className="text-xs tabular-nums">
                {!!row.awaiting && (
                  <p>
                    {ui('Awaiting payment')} · {formatCents(row.awaiting)}
                  </p>
                )}
                {!!row.short && (
                  <p>
                    {ui('Shortfall')} · {formatCents(row.short)}
                  </p>
                )}
                {!!row.excess && (
                  <p>
                    {ui('Overpayment')} · {formatCents(row.excess)}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-md bg-muted p-2 font-medium tabular-nums">
          <span>
            {ui('Awaiting payment')} · {formatCents(totals.awaiting)}
          </span>
          <span>
            {ui('Shortfall')} · {formatCents(totals.short)}
          </span>
          <span>
            {ui('Overpayment')} · {formatCents(totals.excess)}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={client.busy} onClick={confirm}>
            {ui('Confirm reminders')} · {preview.items.length}
          </Button>
          <Button size="sm" variant="outline" disabled={client.busy} onClick={() => setPreview(null)}>
            {ui('Back')}
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section className="space-y-2">
      <p className="text-xs text-muted-foreground">
        {ui('Select submissions on this page. Existing inquiries and closed reviews are excluded.')}
      </p>
      <div className="flex flex-wrap items-end gap-3 rounded-md bg-muted/40 p-3">
        <label className="flex min-h-9 items-center gap-2">
          <input
            type="checkbox"
            checked={items.length === page.items.length}
            disabled={client.busy}
            onChange={(e) => select(e.currentTarget.checked ? page.items.map(key) : [])}
          />
          {ui('Select this page')}
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium">{ui('Next review date')}</span>
          <Input
            type="date"
            className="h-9 w-auto"
            value={nextDay}
            min={page.today}
            disabled={client.busy}
            onChange={(e) => setDay(e.target.value)}
          />
        </label>
        <Button size="sm" disabled={client.busy || !items.length || nextDay < page.today} onClick={review}>
          {ui('Preview reminders')} · {items.length}
        </Button>
      </div>
      <div className="divide-y">
        {page.items.map((row) => (
          <div key={key(row)} className="flex items-start gap-1">
            <input
              type="checkbox"
              className="mt-4 size-4 shrink-0"
              checked={selected.includes(key(row))}
              disabled={client.busy}
              aria-label={
                ui('Select submission') +
                ' · ' +
                row.patient +
                ' · ' +
                row.day +
                ' · ' +
                row.file +
                ' #' +
                row.position
              }
              onChange={(e) =>
                select(
                  e.currentTarget.checked
                    ? [...selected, key(row)]
                    : selected.filter((id) => id !== key(row)),
                )
              }
            />
            <div className="min-w-0 flex-1">
              <PaymentRow row={row} today={page.today} reload={reload} done={done} />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
