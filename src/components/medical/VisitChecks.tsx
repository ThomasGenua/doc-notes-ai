import { ServiceOpportunities } from './ServiceOpportunities';
import { PartnerReceipts } from './PartnerReceipts';
import { RecoveryPriorities } from './RecoveryPriorities';
import { useState } from 'react';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import type { ClinicBilling, VisitAccountRow } from '@/lib/api/database.types';

type Props = {
  board: ClinicBilling;
  check: (offset?: number) => void;
  open: (note: string) => void;
  flags: Record<NonNullable<VisitAccountRow['flag']>, string>;
  dollars: (amount: number) => string;
};
export function VisitChecks({ board, check, open, flags, dollars }: Props) {
  const ui = useUiTranslation();
  const report = board.reconciliation;
  const recoveries = board.items.flatMap((row) =>
    row.noteId && row.depositMatch ? [{ note: row.noteId, row, match: row.depositMatch }] : [],
  );
  const recovered = (matched: boolean) =>
    recoveries.reduce((total, r) => total + (r.match.matched === matched ? r.match.gain : 0), 0);
  const statuses = {
    pending: ui('Unresolved EMR write'),
    verified: ui('Verified current copy'),
    changed: ui('Source or destination changed'),
    restricted: ui('Check chart access and identity'),
    missing: ui('No filing receipt'),
    disabled: ui('No EMR connection'),
  };
  const screens = board.items
    .flatMap((row) => (row.screen ?? []).map((score) => ({ row, score })))
    .sort(
      (a, b) =>
        b.score.low - a.score.low || b.score.percent - a.score.percent || b.score.amount - a.score.amount,
    );
  const review = board.items.filter((r) => r.correction || r.feeAlert?.length);
  const invoices = board.items.filter((r) => r.kind === 'invoice' && r.amount > r.paid);
  const actions = {
    fee: ui('Verify service code'),
    diagnosis: ui('Verify diagnosis against chart'),
    quantity: ui('Verify units'),
    rate: ui('Verify rate'),
    other: ui('Review submission details'),
  };
  const byNote = new Map(board.items.map((row) => [row.noteId, row]));
  return (
    <div className="space-y-3">
      {board.practiceId && (
        <ServiceOpportunities
          key={board.practiceId}
          rows={board.items}
          practiceId={board.practiceId}
          open={open}
          dollars={dollars}
          refresh={() => check()}
        />
      )}
      <RecoveryPriorities board={board} open={open} dollars={dollars} />
      {board.partner && board.practiceId && (
        <PartnerReceipts
          practiceId={board.practiceId}
          partner={board.partner}
          dollars={dollars}
          refresh={() => check(0)}
        />
      )}
      {board.partner && <PartnerCorrections board={board} open={open} check={check} />}
      {!!invoices.length && (
        <details className="rounded-lg border p-3">
          <summary className="font-semibold">
            {ui('Outstanding invoices on this page')} ·{' '}
            {dollars(invoices.reduce((a, r) => a + r.amount - r.paid, 0))}
          </summary>
          {invoices.map((r) => (
            <p key={r.accountId}>
              {r.patient} · {r.day} · {dollars(r.amount - r.paid)}
            </p>
          ))}
        </details>
      )}
      {!!review.length && (
        <details className="rounded-lg border p-3">
          <summary className="font-semibold">
            {ui('Recovery estimates and fee changes')} ·{' '}
            {dollars(review.reduce((a, r) => a + (r.correction?.estimate ?? 0), 0))}
          </summary>
          <p className="my-2 text-xs">
            {ui(
              'Based on last year’s adjudicated single-line corrections with the same fee and reason. Review against the chart. Payment is uncertain.',
            )}
          </p>
          {review.map((r) => (
            <div className="border-t py-2" key={r.noteId}>
              <Button variant="link" onClick={() => r.noteId && open(r.noteId)}>
                {r.patient} · {r.day}
              </Button>
              {r.correction && (
                <p>
                  {r.correction.code} · {r.correction.reason} · {actions[r.correction.change ?? 'other']} ·{' '}
                  {ui('Paid')} {r.correction.success}/{r.correction.sample} · {ui('Estimate')}{' '}
                  {dollars(r.correction.estimate)}
                </p>
              )}
              {r.feeAlert?.map((f, i) => (
                <p key={i}>
                  {ui('Verify rate')} · {f.code} · {f.from ?? ui('No match')} · {dollars(f.before)} →{' '}
                  {f.after == null ? ui('Manual review') : dollars(f.after)}
                </p>
              ))}
            </div>
          ))}
        </details>
      )}
      {!!recoveries.length && (
        <details className="rounded-lg border p-3">
          <summary className="cursor-pointer font-semibold">
            {ui('OHIP recovery matched to deposits')} · {dollars(recovered(true))}
          </summary>
          <p className="my-2">
            {ui(
              'Above the first rejected or adjusted report, capped at the fee. All payment changes must match unreversed deposits.',
            )}
          </p>
          <p>
            {ui('Awaiting reconciliation')} · {dollars(recovered(false))}
          </p>
          {recoveries.map(({ row, note, match }) => (
            <div className="flex flex-wrap items-center gap-3 border-t py-2" key={note}>
              <Button variant="link" className="p-0" onClick={() => open(note)}>
                {row.patient} · {row.day}
              </Button>
              <span>
                {row.firstReport?.status === 'rejected' ? ui('Rejected') : ui('Adjusted')} ·{' '}
                {dollars(row.firstReport?.paidCents ?? 0)} → {dollars(row.paid)}
              </span>
              <strong>
                {match.matched ? ui('Matched') : ui('Awaiting reconciliation')} · {dollars(match.gain)}
              </strong>
              <span>
                {ui('Payment changes')} · {match.movements}
              </span>
            </div>
          ))}
        </details>
      )}
      <details className="rounded-lg border p-3" open={!!screens.length}>
        <summary className="cursor-pointer font-semibold">
          {ui('Before submission')} · {screens.length}
        </summary>
        <p className="py-2 text-muted-foreground">
          {ui(
            'First reports over 365 days for this clinician, clinic, channel and fee code. At least 10 visits. The range is a 95% confidence interval for the rejection rate.',
          )}
        </p>
        {screens.map(({ row, score: s }, index) => (
          <div key={index} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t py-2">
            <Button variant="link" className="p-0" onClick={() => open(row.noteId!)}>
              {row.patient} · {row.day}
            </Button>
            <span>
              {s.channel === 'ohip' ? ui('OHIP') : board.partner} · {s.code} · {dollars(s.amount)}
            </span>
            <span>
              {ui('Rejected')} {s.rejected}/{s.total} · <strong>{s.percent}%</strong> ({s.low}–{s.high}%)
            </span>
            {s.reason && (
              <span>
                {ui('Most frequent reason')} · {s.reason}
              </span>
            )}
          </div>
        ))}
      </details>
      {board.practiceId && (
        <section className="space-y-2 rounded-lg border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">{ui('EMR and billing receipts')}</h3>
            <Button size="sm" variant="outline" onClick={() => check(0)}>
              {ui('Compare signed visits')}
            </Button>
          </div>
          {report && (
            <>
              <p className="text-muted-foreground">
                {ui('Local receipts only. Open the visit to review outstanding filings or payments.')}
              </p>
              {report.rows.map((r) => {
                const item = byNote.get(r.note);
                if (!item) return null;
                const destination =
                  r.destination === 'partner'
                    ? board.partner
                    : r.destination === 'ohip'
                      ? ui('OHIP')
                      : r.destination === 'changed'
                        ? ui('Billing destination changed')
                        : null;
                return (
                  <div key={r.note} className="grid items-center gap-2 border-t py-2 sm:grid-cols-3">
                    <button
                      type="button"
                      className="text-left font-medium underline"
                      onClick={() => open(r.note)}
                    >
                      {item.patient} · {item.day}
                    </button>
                    <span>
                      {report.name && report.name + ' · '}
                      {statuses[r.filing]}
                    </span>
                    <span>
                      {destination && destination + ' · '}
                      {item.flag && flags[item.flag]} {item.stage ?? item.local}{' '}
                      {item.amount > 0 && dollars(item.paid) + ' / ' + dollars(item.amount)}
                    </span>
                  </div>
                );
              })}
              <div className="flex items-center justify-end gap-3">
                <span>
                  {report.rows.length ? report.offset + 1 : 0}–{report.offset + report.rows.length} /{' '}
                  {report.total}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!report.offset}
                  onClick={() => check(Math.max(0, report.offset - 12))}
                >
                  {ui('Previous')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={report.offset + report.rows.length >= report.total}
                  onClick={() => check(report.offset + 12)}
                >
                  {ui('Next')}
                </Button>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}

function PartnerCorrections({ board, open, check }: Pick<Props, 'board' | 'open' | 'check'>) {
  const ui = useUiTranslation(),
    client = useWorkflowClient('partner-corrections-' + board.practiceId);
  const [selected, select] = useState<string[]>([]),
    [running, set] = useState(false);
  const rows = board.items
    .filter(
      (r) =>
        r.kind === 'claim' &&
        r.accountId &&
        r.noteId &&
        ['received', 'submitted', 'rejected', 'adjusted'].includes(r.stage ?? ''),
    )
    .sort((a, b) => (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity) || a.day.localeCompare(b.day));
  const chosen = rows.filter(
    (r) => selected.includes(r.accountId!) && r.stage !== 'rejected' && r.revision > 0,
  );
  if (!rows.length) return null;
  async function update() {
    if (!chosen.length || running || !board.statusUpdates) return;
    set(true);
    try {
      for (const row of chosen) {
        const response = await client.run('visit-accounts/receipt-status', {
          id: row.accountId,
          revision: row.revision,
          confirmed: true,
        });
        if (!response) return;
        select((ids) => ids.filter((id) => id !== row.accountId));
      }
      check(0);
    } finally {
      set(false);
    }
  }
  return (
    <details className="rounded-lg border p-3">
      <summary className="font-semibold">
        {board.partner} · {ui('Partner claims')} · {rows.length}
      </summary>
      <fieldset disabled={running} className="space-y-2">
        <div className="max-h-60 divide-y overflow-auto">
          {rows.map((r) => (
            <div key={r.accountId} className="flex flex-wrap items-center gap-2 py-2">
              {board.statusUpdates && r.stage !== 'rejected' && r.revision > 0 && (
                <input
                  type="checkbox"
                  aria-label={r.patient + ' ' + r.day}
                  checked={selected.includes(r.accountId!)}
                  disabled={!selected.includes(r.accountId!) && selected.length >= 10}
                  onChange={(e) =>
                    select(
                      e.target.checked
                        ? [...selected, r.accountId!]
                        : selected.filter((v) => v !== r.accountId),
                    )
                  }
                />
              )}
              <Button size="sm" variant="link" onClick={() => open(r.noteId!)}>
                {r.patient} · {r.day}
              </Button>
              <strong>
                {r.stage === 'rejected'
                  ? ui('Rejected')
                  : r.stage === 'adjusted'
                    ? ui('Adjusted')
                    : r.stage === 'received'
                      ? ui('Received')
                      : ui('Submitted')}
              </strong>
              {r.correctionDue && (
                <span>
                  {ui('Due')} {r.correctionDue}
                </span>
              )}
              {r.reason && (
                <p className="w-full break-words" translate="no">
                  {r.reason}
                </p>
              )}
            </div>
          ))}
        </div>
        {board.statusUpdates && (
          <Button variant="outline" size="sm" disabled={!chosen.length} onClick={update}>
            {ui('Check for a signed update without resending the claim')} · {chosen.length}/10
          </Button>
        )}
        {client.error && <p role="alert">{client.error}</p>}
      </fieldset>
    </details>
  );
}
