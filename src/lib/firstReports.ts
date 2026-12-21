import type { ClinicBilling, VisitAccountRow } from './api/database.types';

type Channel = NonNullable<VisitAccountRow['firstReport']>['channel'];
type Summary = {
  channel: Channel;
  month: string;
  pending: number;
  decided: number;
  rejected: number;
  paidAsBilled: number;
  firstCents: number;
  currentCents: number;
};

// One board row per signed visit. The API holds the original decision and
// the cumulative balance, including carried payments on corrected claims.
export function firstReportSummary(board: Pick<ClinicBilling, 'items' | 'more'>) {
  if (board.more) return null;
  const totals = new Map<string, Summary>();
  const months = new Map<string, Summary>();
  function include(group: Map<string, Summary>, row: VisitAccountRow, month: string) {
    const report = row.firstReport;
    if (!report) return;
    const { channel, status, paidCents } = report;
    const key = month + channel;
    const result = group.get(key) ?? {
      channel,
      month,
      pending: 0,
      decided: 0,
      rejected: 0,
      paidAsBilled: 0,
      firstCents: 0,
      currentCents: 0,
    };
    if (status === 'pending' || paidCents == null) {
      result.pending++;
    } else {
      result.decided++;
      if (status === 'rejected') result.rejected++;
      if (status === 'paid') result.paidAsBilled++;
      result.firstCents += paidCents;
      result.currentCents += row.paid;
    }
    group.set(key, result);
  }
  for (const row of board.items) {
    if (!row.firstReport) continue;
    include(totals, row, '');
    include(months, row, row.day.slice(0, 7));
  }
  const sorted = (group: Map<string, Summary>) =>
    [...group.values()].sort((a, b) => b.month.localeCompare(a.month) || a.channel.localeCompare(b.channel));
  return { totals: sorted(totals), months: sorted(months) };
}

// Deliberately project only the month, channel, counts and integer CAD cents.
// Never include a clinic name, claim identifier, service code or free text.
export function firstReportCsv(months: Summary[], range: { from: string; through: string }) {
  const date = /^\d{4}-\d{2}-\d{2}$/;
  if (!date.test(range.from) || !date.test(range.through)) throw Error('Invalid service dates');
  const rows = months.map((r) => {
    if (!/^\d{4}-\d{2}$/.test(r.month) || !['ohip', 'partner'].includes(r.channel))
      throw Error('Invalid service month or channel');
    const counts = [r.pending, r.decided, r.decided - r.rejected, r.paidAsBilled, r.rejected];
    const payments = [r.firstCents, r.currentCents, r.currentCents - r.firstCents];
    if (![...counts, ...payments].every(Number.isSafeInteger)) throw Error('Invalid billing figures');
    return [
      range.from,
      range.through,
      r.month,
      r.channel,
      ...counts,
      ...(r.decided ? payments : ['', '', '']),
    ].join(',');
  });
  return [
    'range_from,range_through,service_month,channel,awaiting_first_report,decided,first_without_rejections,first_paid_as_billed,first_with_rejections,first_paid_cad_cents,current_paid_cad_cents,change_cad_cents',
    ...rows,
    '',
  ].join('\r\n');
}
