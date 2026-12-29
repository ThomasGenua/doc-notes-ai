import type { VisitAccountRow } from './api/database.types';

export type Priority = {
  row: VisitAccountRow;
  category: 'rejected' | 'short' | 'waiting';
  balance: number;
  estimate: number | null;
};
export type PrioritySort = 'balance' | 'estimate' | 'deadline';

// One current fee claim per signed visit. A submitted balance is exposure,
// never a payment prediction. Keep shadow claims and conflicts out of totals.
export function recoveryPriorities(rows: VisitAccountRow[]): Priority[] {
  const counts = new Map<string, number>();
  for (const row of rows) if (row.noteId) counts.set(row.noteId, (counts.get(row.noteId) ?? 0) + 1);
  const items: Priority[] = [];
  for (const row of rows) {
    if (
      !row.noteId ||
      counts.get(row.noteId) !== 1 ||
      row.closedAt ||
      !row.flag ||
      ['conflict', 'documentation', 'closed'].includes(row.flag) ||
      (row.local && row.stage)
    )
      continue;
    const local = row.localRevision && !row.stage;
    const partner = row.kind === 'claim' && row.accountId && row.model === 'fee' && !row.local;
    if (!local && !partner) continue;
    const status = row.stage ?? row.local;
    if (!status || !['received', 'submitted', 'paid', 'adjusted', 'rejected'].includes(status)) continue;
    const rejected = status === 'rejected' || row.flag === 'rejected' || !!row.rejectedServices;
    const waiting = !rejected && (status === 'received' || status === 'submitted');
    // Carried lines have already had a decision. For an open resubmission
    // count only new fees. A newer matched report can lower the open amount.
    const reported = local && row.reportId ? Number(row.reportPaid ?? 0) : 0;
    const paid = Math.max(row.paid, reported);
    const balance = row.amount - (local && waiting ? Math.max(row.carriedFee ?? 0, paid) : paid);
    if (!Number.isSafeInteger(balance) || balance <= 0) continue;
    const estimate =
      local && status === 'rejected' && row.correction && row.correction.sample >= 5
        ? Math.min(balance, Math.max(0, row.correction.estimate))
        : null;
    items.push({ row, category: rejected ? 'rejected' : waiting ? 'waiting' : 'short', balance, estimate });
  }
  return items;
}

export function rankRecovery(items: Priority[], sort: PrioritySort) {
  return [...items].sort((a, b) => {
    const deadline = (a.row.daysLeft ?? Infinity) - (b.row.daysLeft ?? Infinity);
    const balance = b.balance - a.balance;
    const estimate = (b.estimate ?? -1) - (a.estimate ?? -1);
    return (
      (sort === 'deadline' ? deadline : sort === 'estimate' ? estimate : balance) ||
      balance ||
      deadline ||
      b.row.age - a.row.age ||
      a.row.noteId!.localeCompare(b.row.noteId!)
    );
  });
}
