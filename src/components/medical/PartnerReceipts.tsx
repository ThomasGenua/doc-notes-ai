import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { PartnerReceiptPreview } from '@/lib/api/database.types';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { useUiTranslation } from '@/hooks/useUiTranslation';

type Props = { practiceId: string; partner: string; dollars: (cents: number) => string; refresh: () => void };
function Review({ practiceId, partner, dollars, refresh }: Props) {
  const ui = useUiTranslation();
  const client = useWorkflowClient('partner-batch-' + practiceId);
  const [text, edit] = useState('');
  const [preview, show] = useState<PartnerReceiptPreview | null>(null);
  const [confirmed, confirm] = useState(false);
  const receipts = text
    .trim()
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const valid =
    receipts.length > 0 &&
    receipts.length <= 10 &&
    receipts.every((s) => s.length >= 40 && s.length <= 24000);
  const stages: Record<string, string> = {
    prepared: ui('Prepared'),
    submitted: ui('Submitted'),
    received: ui('Received'),
    paid: ui('Paid'),
    rejected: ui('Rejected'),
    adjusted: ui('Adjusted'),
  };
  async function verify() {
    if (!valid || client.busy) return;
    confirm(false);
    show(null);
    show(await client.run<PartnerReceiptPreview>('visit-accounts/receipt-batch', { practiceId, receipts }));
  }
  async function save() {
    if (!confirmed || !preview?.changes || !valid || client.busy) return;
    const result = await client.run<{ saved: true }>('visit-accounts/receipt-batch', {
      practiceId,
      receipts,
      approval: { snapshot: preview.snapshot, confirmed },
    });
    confirm(false);
    show(null);
    if (result?.saved) {
      edit('');
      refresh();
    }
  }
  return (
    <fieldset disabled={client.busy} className="mt-3 min-w-0 space-y-3">
      <p className="text-xs text-muted-foreground">
        {ui(
          'Paste up to ten signed claim receipts, one per request and line. Verification covers all service dates and sends nothing to the partner.',
        )}
      </p>
      <label className="grid min-w-0 gap-1">
        <span>
          {ui('Signed partner receipts')} · <span translate="no">{partner}</span>
        </span>
        <textarea
          rows={3}
          translate="no"
          spellCheck={false}
          autoCorrect="off"
          autoComplete="off"
          autoCapitalize="none"
          value={text}
          maxLength={240020}
          className="w-full min-w-0 rounded border bg-background p-2 font-mono text-xs [overflow-wrap:anywhere]"
          onChange={(e) => {
            edit(e.target.value);
            show(null);
            confirm(false);
            client.setError('');
          }}
        />
      </label>
      <Button type="button" variant="outline" disabled={!valid} onClick={verify}>
        {ui('Verify receipts')} · {receipts.length} / 10
      </Button>
      {client.error && <p role="alert">{client.error}</p>}
      {client.busy && <p role="status">{ui('Loading…')}</p>}
      {preview && (
        <>
          <ol className="max-h-80 divide-y overflow-auto">
            {preview.items.map((item, index) => (
              <li className="space-y-1 break-words py-3" key={item.id}>
                <strong translate="no">
                  {index + 1}. {item.patient} · {item.day} · {item.reference}
                </strong>
                <p>
                  {stages[item.stage]} · {ui('Revision')} {item.revision} · {dollars(item.paid)}
                  {' → '}
                  {stages[item.incoming]} · {ui('Revision')} {item.incomingRevision} · {dollars(item.balance)}
                </p>
                {item.replay && <strong>{ui('Already recorded. Balance unchanged.')}</strong>}
                {!!item.services?.length && (
                  <ul>
                    {item.services.map((s) => (
                      <li className="text-xs" key={s.position}>
                        {s.position}. {s.code} · {stages[s.status]} · {dollars(s.paidCents)}{' '}
                        <span translate="no">{s.reason}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {item.reason && (
                  <p className="text-xs" translate="no">
                    {item.reason}
                  </p>
                )}
                {item.correctionDue && (
                  <p>
                    {ui('Due')} {item.correctionDue}
                  </p>
                )}
              </li>
            ))}
          </ol>
          <p role="status" className="font-semibold">
            {ui('Net payment change')} · {dollars(preview.delta)}
          </p>
          {preview.changes > 0 && (
            <>
              <label className="flex items-start gap-2">
                <input
                  className="mt-1"
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => confirm(e.target.checked)}
                />
                {ui('I checked each claim, revision and payment change.')}
              </label>
              <Button type="button" disabled={!confirmed} onClick={save}>
                {ui('Record verified receipts')} · {preview.changes}
              </Button>
            </>
          )}
        </>
      )}
    </fieldset>
  );
}

export function PartnerReceipts(props: Props) {
  const ui = useUiTranslation();
  const [expanded, toggle] = useState(false);
  useEffect(() => {
    const hide = () => {
      if (document.hidden) toggle(false);
    };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, []);
  return (
    <section className="min-w-0 rounded-lg border p-3">
      <button
        className="w-full text-left font-semibold"
        type="button"
        aria-expanded={expanded}
        onClick={() => toggle(!expanded)}
      >
        {ui('Reconcile signed receipts')} · <span translate="no">{props.partner}</span>
      </button>
      {expanded && <Review key={props.practiceId + props.partner} {...props} />}
    </section>
  );
}
