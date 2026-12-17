import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { formatCents } from '@/lib/ohip';
import type { OntarioAdvice, OntarioPayment } from '@/lib/api/database.types';

type Props = {
  noteId: string;
  batchId?: string;
  stamp: string;
  today: string;
  items: OntarioPayment['items'];
  previous?: OntarioPayment['advice'][number];
  revision: boolean;
  reasons?: Record<string, string>;
  done: () => void;
};
type Entry = Omit<OntarioAdvice, 'paidCents' | 'status'> & {
  paidCents: string;
  status: OntarioAdvice['status'] | '';
};

export function OhipPaymentForm({
  noteId,
  batchId,
  stamp,
  today,
  items,
  previous,
  revision,
  reasons,
  done,
}: Props) {
  const ui = useUiTranslation(),
    client = useWorkflowClient(stamp);
  const [reference, setReference] = useState(''),
    [day, setDay] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [lines, setLines] = useState<Entry[]>(() =>
    items.map(({ feeCode }, i) => {
      const prior = previous?.lines[i];
      return prior
        ? { ...prior, paidCents: String(prior.paidCents) }
        : { feeCode, status: '', paidCents: '', reason: '' };
    }),
  );
  const validAmount = (value: string) => /^\d{1,6}$/.test(value);
  const valid = lines.every(
    (l) => l.status && validAmount(l.paidCents) && (l.status === 'paid' || /^[A-Z0-9]{1,12}$/.test(l.reason)),
  );
  const changed =
    !previous ||
    lines.some((l, i) => {
      const prior = previous.lines[i];
      return (
        l.status !== prior.status || l.reason !== prior.reason || Number(l.paidCents) !== prior.paidCents
      );
    });
  const total = lines.reduce((n, l) => n + Number(l.paidCents), 0);
  const priorTotal = previous?.lines.reduce((n, l) => n + l.paidCents, 0) ?? 0;
  const ready =
    valid && changed && reference.trim() && day && day <= today && (!previous || day >= previous.day);
  function edit(i: number, patch: Partial<Entry>) {
    setLines(lines.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  }
  async function submit() {
    if (!confirmed || !ready) return;
    const result = await client.run(batchId ? 'ohip/payment-report' : 'ohip/advice', {
      noteId,
      batchId,
      stamp,
      day,
      reference,
      confirmed,
      lines: lines.map((l) => ({ ...l, paidCents: Number(l.paidCents) })),
    });
    if (result) done();
  }
  return (
    <details open={!revision} className="rounded-md border p-3">
      <summary className="cursor-pointer font-semibold">
        {previous ? ui('Record a revised payment') : ui('Record remittance or batch error')}
      </summary>
      <fieldset className="mt-2 min-w-0 space-y-3" disabled={client.busy}>
        <div className="space-y-3" onChange={() => setConfirmed(false)}>
          {previous && (
            <p className="text-sm text-muted-foreground">
              {ui('Enter revised totals for this file. Rejected services stay locked.')}
            </p>
          )}
          <div className="grid gap-2 md:grid-cols-2">
            <label>
              {ui('Report reference')}
              <Input maxLength={100} value={reference} onChange={(e) => setReference(e.target.value)} />
            </label>
            <label>
              {ui('Report date')}
              <Input
                type="date"
                value={day}
                min={previous?.day}
                max={today}
                onChange={(e) => setDay(e.target.value)}
              />
            </label>
          </div>
          {lines.map((line, i) => {
            const billed = items[i].feeCents,
              prior = previous?.lines[i];
            const locked = prior?.status === 'rejected';
            const invalidAmount = line.paidCents !== '' && !validAmount(line.paidCents);
            return (
              <fieldset key={i} disabled={locked} className="min-w-0 rounded-md bg-muted p-3">
                <p className="font-medium">
                  {line.feeCode} · {formatCents(billed)}
                  {prior && (
                    <>
                      {' '}
                      · {ui('Paid')} {formatCents(prior.paidCents)}
                    </>
                  )}
                  {line.status && validAmount(line.paidCents) && (
                    <> → {formatCents(Number(line.paidCents))}</>
                  )}
                </p>
                <div className="grid gap-2 sm:grid-cols-3">
                  <label>
                    {ui('Outcome')}
                    <select
                      className="block h-10 w-full rounded-md border bg-background px-2"
                      value={line.status}
                      onChange={(e) =>
                        edit(i, {
                          status: e.target.value as OntarioAdvice['status'],
                          reason: '',
                          paidCents:
                            e.target.value === 'paid'
                              ? String(billed)
                              : e.target.value === 'rejected'
                                ? '0'
                                : '',
                        })
                      }
                    >
                      <option disabled value="">
                        —
                      </option>
                      <option value="paid">{ui('Paid')}</option>
                      <option value="adjusted">{ui('Adjusted')}</option>
                      {(!revision || locked) && <option value="rejected">{ui('Rejected')}</option>}
                    </select>
                  </label>
                  <label>
                    {ui('Paid in CAD cents')}
                    <Input
                      type="text"
                      inputMode="numeric"
                      aria-invalid={invalidAmount}
                      autoComplete="off"
                      readOnly={line.status !== 'adjusted'}
                      value={line.paidCents}
                      onChange={(e) => edit(i, { paidCents: e.target.value })}
                    />
                  </label>
                  {line.status && line.status !== 'paid' && (
                    <label>
                      {ui('Reason code')}
                      <Input
                        maxLength={12}
                        value={line.reason}
                        onChange={(e) => edit(i, { reason: e.target.value.toUpperCase() })}
                      />
                    </label>
                  )}
                </div>
                {invalidAmount && (
                  <p role="alert" className="text-sm text-destructive">
                    {ui('Enter whole cents from 0 to 999999.')}
                  </p>
                )}
                {line.reason && <p>{reasons?.[line.reason]}</p>}
              </fieldset>
            );
          })}
        </div>
        {previous && valid && (
          <p className="tabular-nums">
            {ui('Change in payment')} · {formatCents(total - priorTotal)}
          </p>
        )}
        <label className="flex gap-2">
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
          {ui('I verified the full payment for each service against the report.')}
        </label>
        <Button disabled={!confirmed || !ready} onClick={submit}>
          {ui('Record outcome')} · {valid ? formatCents(total) : '—'}
        </Button>
        {client.error && <p role="alert">{client.error}</p>}
      </fieldset>
    </details>
  );
}
