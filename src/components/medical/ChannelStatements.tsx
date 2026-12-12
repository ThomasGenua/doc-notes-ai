import { useState } from 'react';
import { apiGet } from '@/lib/api/client';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';

type Period = {
  month: string;
  currency: string;
  invoices: number;
  subscriptions: number;
  gross: string;
  commission: string;
};
type Statement = { name: string; code: string; total: number; verified: number; periods: Period[] };
export function ChannelStatements() {
  const ui = useUiTranslation();
  const [result, setResult] = useState<Statement[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function load() {
    setBusy(true);
    setResult(null);
    setFailed(false);
    try {
      const response = await apiGet<{ statements: Statement[] }>('/partners/statements');
      if (response.data) setResult(response.data.statements);
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="rounded-xl border bg-card p-4 text-sm">
      <summary className="cursor-pointer font-semibold">{ui('Partner referrals and statements')}</summary>
      <Button size="sm" variant="outline" className="mt-3" disabled={busy} onClick={load}>
        {ui('Load my statements')}
      </Button>
      {failed && <p role="alert">{ui('Could not load statements.')}</p>}
      {result?.length === 0 && <p>{ui('No partner access for this account.')}</p>}
      {result?.map((p) => (
        <section key={p.code} className="mt-3 space-y-2">
          <h3 className="font-semibold">{p.name}</h3>
          <label className="block">
            {ui('Registration link')}
            <input
              readOnly
              className="w-full rounded-md border bg-muted p-2"
              value={window.location.origin + '/auth?mode=signup&partner=' + p.code}
              onFocus={(e) => e.target.select()}
            />
          </label>
          <p>
            {ui('Registrations')} · {p.total} · {ui('Verified')} · {p.verified}
          </p>
          <p>{ui('Gross commissions before refunds and settlement.')}</p>
          <div className="overflow-auto">
            <table className="w-full text-left">
              <thead>
                <tr>
                  {[
                    ui('Month'),
                    ui('Invoices'),
                    ui('Subscriptions'),
                    ui('Amount paid'),
                    ui('Commission'),
                  ].map((v) => (
                    <th key={v} className="pr-3">
                      {v}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {p.periods.map((row) => (
                  <tr key={row.month + row.currency} className="border-t">
                    <td>{row.month}</td>
                    <td>{row.invoices}</td>
                    <td>{row.subscriptions}</td>
                    {[row.gross, row.commission].map((v, i) => (
                      <td key={i}>
                        {row.currency} {(Number(v) / 100).toFixed(2)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </details>
  );
}
