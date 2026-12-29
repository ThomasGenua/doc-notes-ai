import { downloadOhipFile, formatCents } from '@/lib/ohip';
import type { PartnerMonth } from '@/lib/api/database.types';
import { ChannelOperations } from './ChannelOperations';
import type { PartnerOperations } from '@/lib/api/database.types';
import { useState } from 'react';
import { apiGet, apiPost } from '@/lib/api/client';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';

type Enrollment = {
  months?: PartnerMonth[];
  services: boolean;
  statusUpdates: boolean;
  staffCount: number;
  id: string;
  name: string;
  version: number;
  stage: string;
  changed: string | null;
};
type Statement = PartnerOperations & {
  clinics: Enrollment[];
  active: number;
  paid: number;
  upcoming: number;
  name: string;
  code: string;
  total: number;
  verified: number;
};
export function ChannelStatements() {
  const ui = useUiTranslation();
  const [result, setResult] = useState<Statement[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const stages = {
    registered: ui('Registered'),
    training: ui('Training'),
    pilot: ui('Pilot'),
    launched: ui('Launched'),
    paused: ui('Paused'),
  };
  async function progress(partner: string, clinic: Enrollment, stage: string) {
    setBusy(true);
    setFailed(false);
    try {
      const response = await apiPost<{ saved: boolean }>('/partners/onboarding', {
        partner,
        practiceId: clinic.id,
        version: clinic.version,
        stage,
      });
      if (response.data?.saved) await load();
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  async function record(partner: string, body: Record<string, unknown>) {
    setBusy(true);
    setFailed(false);
    try {
      const response = await apiPost<{ saved: boolean }>('/partners/operations', {
        ...body,
        partner,
        confirmed: true,
      });
      if (response.data?.saved) await load();
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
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
          <h3 className="font-semibold">
            {p.name} · {ui('Partner workspace')}
          </h3>
          {p.clinics?.map((c) => c.months && <Monthly key={c.id} clinic={c} rows={c.months} />)}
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
          <p>
            {ui('Paid subscriptions')} · {p.paid} · {ui('Active')} · {p.active} ·{' '}
            {ui('Renewing within 30 days')} · {p.upcoming}
          </p>
          {p.leads && p.settlements && (
            <ChannelOperations data={p} busy={busy} save={(values) => record(p.code, values)} />
          )}
          {!!p.clinics?.length && (
            <section className="space-y-2 rounded-lg bg-muted/40 p-3">
              <h4 className="font-semibold">{ui('Clinic onboarding')}</h4>
              {p.clinics.map((c) => (
                <label key={c.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {c.name}
                    <small className="block text-muted-foreground">
                      {c.services ? 'services-v2' : 'v1'} · {ui('Status updates')}{' '}
                      {c.statusUpdates ? '✓' : '—'} · {ui('Billing staff')} {c.staffCount}
                    </small>
                  </span>
                  <select
                    className="rounded-md border bg-background p-2"
                    value={c.stage}
                    disabled={busy}
                    onChange={(e) => progress(p.code, c, e.target.value)}
                  >
                    {Object.entries(stages).map(([k, name]) => (
                      <option key={k} value={k}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </section>
          )}
          <p>{ui('Gross commissions before refunds and settlement.')}</p>
          <div className="overflow-auto">
            <table className="w-full text-left">
              <thead>
                <tr>
                  {[
                    ui('Month'),
                    ui('Invoices'),
                    ui('Subscriptions'),
                    ui('Paid renewals'),
                    ui('Unknown billing reason'),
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
                    <td>{row.renewals}</td>
                    <td>{row.unclassified}</td>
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

function Monthly({ clinic, rows }: { clinic: Enrollment; rows: PartnerMonth[] }) {
  const ui = useUiTranslation();
  return (
    <details className="rounded-lg border p-3">
      <summary className="cursor-pointer font-semibold">
        {clinic.name} · {ui('Monthly correction report')}
      </summary>
      <p>
        {ui(
          'At least five claims per service month. Gains compare corrected claims with the preceding rejection. Confirm deposits separately.',
        )}
      </p>
      {!!rows.length && (
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            downloadOhipFile(
              'corrections.csv',
              [
                'month,claims,rejected,corrected,due_in_7_days_or_overdue,paid_cents,increment_cents',
                ...rows.map((r) =>
                  [r.month, r.claims, r.rejected, r.corrected, r.due, r.paid, r.gain].join(','),
                ),
              ].join('\r\n'),
            )
          }
        >
          {ui('Export summary CSV')}
        </Button>
      )}
      {rows.map((r) => (
        <div key={r.month} className="border-t py-2">
          <strong>{r.month}</strong> · {ui('Claims')} {r.claims} · {ui('Rejected')} {r.rejected} ·{' '}
          {ui('Corrected')} {r.corrected} · {ui('Due within 7 days or overdue')} {r.due}
          <p>
            {ui('Paid')} {formatCents(Number(r.paid))} · {ui('Recovery')} {formatCents(Number(r.gain))}
          </p>
        </div>
      ))}
    </details>
  );
}
