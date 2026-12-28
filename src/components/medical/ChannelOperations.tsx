import { useState } from 'react';
import type { PartnerOperations, PartnerStage } from '@/lib/api/database.types';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
type Props = {
  data: PartnerOperations;
  save: (body: Record<string, unknown>) => Promise<void>;
  busy: boolean;
};
const field = 'block rounded border bg-background p-2 w-full';
function Leads({ data, save }: Props) {
  const ui = useUiTranslation();
  const [key, select] = useState(''),
    [reference, setReference] = useState('L-'),
    [contact, setContact] = useState(''),
    [stage, setStage] = useState<PartnerStage>('new');
  const current = data.leads.find((l) => l.lead === key);
  const stages: Record<PartnerStage, string> = {
    new: ui('Registered'),
    meeting: ui('Meeting'),
    sandbox: ui('Sandbox'),
    pilot: ui('Pilot'),
    won: ui('Won'),
    lost: ui('Lost'),
  };
  const final = stage === 'won' || stage === 'lost';
  function choose(lead: string) {
    const row = data.leads.find((l) => l.lead === lead);
    select(lead);
    setStage(row?.stage === 'new' ? 'meeting' : (row?.stage ?? 'new'));
    setContact(row?.nextContact ?? '');
  }
  return (
    <details className="rounded-lg border p-3">
      <summary className="cursor-pointer font-semibold">
        {ui('Partner leads')} · {data.leads.length}
      </summary>
      <p className="my-2">
        {ui('Use the business reference only. Keep contact and patient details out of this list.')}
      </p>
      <div className="flex flex-wrap gap-2">
        {(Object.keys(stages) as PartnerStage[]).map((k) => (
          <span className="rounded bg-muted p-2" key={k}>
            {stages[k]} · {data.leads.filter((l) => l.stage === k).length}
          </span>
        ))}
      </div>
      <div className="my-2 max-h-56 divide-y overflow-auto">
        {data.leads.map((l) => (
          <button
            key={l.lead}
            type="button"
            onClick={() => choose(l.lead)}
            aria-pressed={l.lead === key}
            className="flex w-full flex-wrap justify-between gap-2 p-2 text-left aria-pressed:bg-muted"
          >
            <strong>{l.lead}</strong>
            <span>{stages[l.stage]}</span>
            <span>
              {l.nextContact} {l.overdue && ui('Overdue')}
            </span>
          </button>
        ))}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {current ? (
          <label>
            {current.lead}
            <select
              className={field}
              value={stage}
              onChange={(e) => setStage(e.target.value as PartnerStage)}
            >
              {(Object.keys(stages) as PartnerStage[])
                .filter((k) => k !== 'new')
                .map((k) => (
                  <option key={k} value={k}>
                    {stages[k]}
                  </option>
                ))}
            </select>
          </label>
        ) : (
          <label>
            {ui('Lead reference')}
            <Input
              value={reference}
              onChange={(e) => setReference(e.target.value.toUpperCase())}
              maxLength={18}
              placeholder="L-AB12"
            />
          </label>
        )}
        {!final && (
          <label>
            {ui('Next contact')}
            <Input type="date" value={contact} onChange={(e) => setContact(e.target.value)} />
          </label>
        )}
      </div>
      <div className="mt-2 flex gap-2">
        <Button
          type="button"
          size="sm"
          disabled={(!current && !/^L-[A-Z0-9]{4,16}$/.test(reference)) || (!final && !contact)}
          onClick={() =>
            save({
              kind: 'lead',
              lead: current?.lead ?? reference,
              stage,
              nextContact: final ? null : contact,
              version: current?.version ?? 0,
            })
          }
        >
          {current ? ui('Update lead') : ui('Register lead')}
        </Button>
        {current && (
          <Button type="button" size="sm" variant="outline" onClick={() => choose('')}>
            {ui('Cancel')}
          </Button>
        )}
      </div>
    </details>
  );
}
function Settlement({ data, save }: Props) {
  const ui = useUiTranslation();
  const [key, select] = useState('');
  const [deductions, adjust] = useState('0'),
    [received, paid] = useState(''),
    [reference, ref] = useState('S-'),
    [confirmed, confirm] = useState(false);
  const rows = data.periods.filter((r) => r.month < new Date().toISOString().slice(0, 7));
  if (!rows.length) return null;
  const item = rows.find((r) => r.month + r.currency === key) ?? rows[0];
  const check = data.settlements.find((r) => r.month === item.month && r.currency === item.currency);
  const stale = check && (check.commission !== item.commission || check.invoices !== item.invoices);
  const net = Number(item.commission) - Number(deductions);
  const valid =
    net >= 0 &&
    [received, deductions].every((v) => /^\d{1,10}$/.test(v)) &&
    /^S-[A-Z0-9]{4,16}$/.test(reference) &&
    !/\d{10}/.test(reference);
  const amount = (n: number) => item.currency + ' ' + (n / 100).toFixed(2);
  return (
    <details className="rounded-lg border p-3">
      <summary className="cursor-pointer font-semibold">{ui('Reconcile commissions')}</summary>
      <p className="my-2">
        {ui('Enter cumulative amounts for a closed month. Recording a review does not send money.')}
      </p>
      <div onChange={() => confirm(false)} className="grid gap-2 sm:grid-cols-2">
        <label>
          {ui('Month')}
          <select
            className={field}
            value={item.month + item.currency}
            onChange={(e) => {
              select(e.target.value);
              paid('');
              adjust('0');
              ref('S-');
            }}
          >
            {rows.map((r) => (
              <option key={r.month + r.currency} value={r.month + r.currency}>
                {r.month} · {r.currency}
              </option>
            ))}
          </select>
        </label>
        <div>
          {ui('Commission')} · {amount(Number(item.commission))}
          <br />
          {ui('Invoices')} · {item.invoices}
        </div>
        {check && (
          <p className="sm:col-span-2">
            {ui('Version')} {check.version} · {check.reference} · {ui('Paid')}{' '}
            {amount(Number(check.received))} · {ui('Difference')}{' '}
            {amount(Number(check.received) + Number(check.deductions) - Number(check.commission))}{' '}
            {stale && ui('Figures changed since review')}
          </p>
        )}
        <label>
          {ui('Settlement reference')}
          <Input
            value={reference}
            maxLength={18}
            placeholder="S-AB12"
            onChange={(e) => ref(e.target.value.toUpperCase())}
          />
        </label>
        <label>
          {ui('Deductions in cents')}
          <Input inputMode="numeric" value={deductions} onChange={(e) => adjust(e.target.value)} />
        </label>
        <label>
          {ui('Payment in cents')}
          <Input inputMode="numeric" value={received} onChange={(e) => paid(e.target.value)} />
        </label>
        {valid && (
          <p>
            {ui('Expected')} {amount(net)} · {ui('Difference')} {amount(Number(received) - net)}
          </p>
        )}
      </div>
      <label className="my-3 block">
        <input
          type="checkbox"
          disabled={!valid}
          checked={confirmed}
          onChange={(e) => confirm(e.target.checked)}
        />{' '}
        {ui('I verified these amounts against the statement.')}
      </label>
      <Button
        size="sm"
        type="button"
        disabled={!valid || !confirmed}
        onClick={() =>
          save({
            kind: 'settlement',
            version: check?.version ?? 0,
            month: item.month,
            currency: item.currency,
            invoices: item.invoices,
            commission: Number(item.commission),
            reference,
            deductions: Number(deductions),
            received: Number(received),
          })
        }
      >
        {ui('Save review')}
      </Button>
    </details>
  );
}
export function ChannelOperations(props: Props) {
  return (
    <fieldset className="min-w-0 space-y-2" disabled={props.busy}>
      <Leads {...props} />
      <Settlement {...props} />
    </fieldset>
  );
}
