import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { formatClinicTime } from '@/lib/clinicTime';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import type { ClinicFinance } from '@/lib/api/database.types';

const metrics = [
  'claims',
  'drafts',
  'outstanding',
  'rejected',
  'conflicts',
  'billed',
  'paid',
  'balance',
  'cases',
  'additional',
] as const;
const money = new Intl.NumberFormat('en-CA', { currency: 'CAD', style: 'currency' });
export function ClinicFinancePanel({ practiceId }: { practiceId: string }) {
  const ui = useUiTranslation(),
    client = useWorkflowClient(practiceId);
  const today = formatClinicTime(new Date(), 'yyyy-MM');
  const [month, setMonth] = useState(today);
  const [result, setResult] = useState<ClinicFinance | null>(null);
  async function load(share?: boolean) {
    setResult(null);
    const data = await client.run<ClinicFinance>('clinic-outcomes/finance', { practiceId, month, share });
    if (data?.month === month && data.rows?.length) setResult(data);
  }
  useEffect(() => {
    if (!result) return;
    const clear = () => setResult(null);
    const hide = () => {
      if (document.hidden) clear();
    };
    const timer = window.setTimeout(clear, 60000);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [result]);
  const titles = [
    ui('Claims'),
    ui('Before submission'),
    ui('Outstanding'),
    ui('Rejected'),
    ui('Conflicts excluded'),
    ui('Claim value'),
    ui('Paid'),
    ui('Balance'),
    ui('Open audit cases'),
    ui('Additional payments'),
  ];
  const own = result?.rows.find((r) => r.mine);
  const display = (k: (typeof metrics)[number], v: number) =>
    ['billed', 'paid', 'balance', 'additional'].includes(k) ? money.format(v / 100) : v;
  return (
    <section className="my-4 space-y-3 rounded-lg border p-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="font-medium">
          {ui('Billing by service month')}
          <input
            disabled={client.busy}
            className="mt-1 block rounded border bg-background p-2"
            type="month"
            min="2000-01"
            max={today}
            value={month}
            onChange={(e) => {
              setMonth(e.target.value);
              setResult(null);
            }}
          />
        </label>
        <Button
          type="button"
          variant="outline"
          disabled={client.busy || !month || month > today}
          onClick={() => load()}
        >
          {ui('Review billing')}
        </Button>
      </div>
      {client.error && <p role="alert">{client.error}</p>}
      {result && (
        <>
          <p className="text-sm text-muted-foreground">
            {ui(
              'Claim values include drafts. Conflicting claims are excluded. Imported audit cases are separate and may overlap.',
            )}
          </p>
          <div className="overflow-auto">
            <table className="w-full text-right text-sm tabular-nums">
              <thead>
                <tr>
                  <th className="text-left">{ui('Clinician')}</th>
                  {titles.map((title, i) => (
                    <th key={i} className="min-w-24 p-2">
                      {title}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.rows.map((r, i) => (
                  <tr key={i} className="border-t">
                    <th scope="row" className="text-left">
                      {r.name}
                    </th>
                    {metrics.map((k) => (
                      <td className="p-2" key={k}>
                        {display(k, r[k])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t font-semibold">
                  <th className="text-left">
                    {ui('Total')} ({result.rows.length})
                  </th>
                  {metrics.map((k) => (
                    <td className="p-2" key={k}>
                      {display(
                        k,
                        result.rows.reduce((n, r) => n + r[k], 0),
                      )}
                    </td>
                  ))}
                </tr>
              </tfoot>
            </table>
          </div>
          {own && (
            <label className="flex items-start gap-2 text-sm">
              <input
                className="mt-1"
                type="checkbox"
                checked={own.sharing}
                onChange={(e) => load(e.target.checked)}
              />
              {ui(
                'Share my named billing and audit totals for all service months with this clinic’s owners.',
              )}
            </label>
          )}
        </>
      )}
    </section>
  );
}
