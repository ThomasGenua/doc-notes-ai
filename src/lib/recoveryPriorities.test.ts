import { describe, it, expect } from 'vitest';
import type { VisitAccountRow } from './api/database.types';
import { rankRecovery, recoveryPriorities } from './recoveryPriorities';

function claim(noteId: string, changes: Partial<VisitAccountRow> = {}): VisitAccountRow {
  return {
    noteId,
    patient: 'Synthetic',
    patientId: 'p',
    appointmentId: null,
    day: '2026-05-18',
    accountId: null,
    stage: null,
    local: 'rejected',
    localRevision: 'v',
    reason: null,
    reference: null,
    revision: 0,
    amount: 5000,
    paid: 0,
    age: 5,
    flag: 'rejected',
    reviewMs: null,
    ...changes,
  };
}
const correction = { code: 'test', reason: 'test', sample: 6, success: 3, estimate: 2500, change: null };

describe('fee recovery priorities', () => {
  it('keeps estimate and face balance separate and orders by value or deadlines', () => {
    const rows = [
      claim('deadline', { daysLeft: -1, paid: 4500, correction }),
      claim('balance', { daysLeft: 10, amount: 9500, correction: { ...correction, sample: 3 } }),
      claim('estimate', { correction, daysLeft: 30 }),
      claim('partial', {
        local: undefined,
        localRevision: null,
        accountId: 'a',
        model: 'fee',
        stage: 'adjusted',
        kind: 'claim',
        paid: 2900,
        rejectedServices: 1,
        flag: 'difference',
      }),
    ];
    const items = recoveryPriorities(rows);
    expect(items.map((i) => [i.balance, i.estimate])).toEqual([
      [500, 500],
      [9500, null],
      [5000, 2500],
      [2100, null],
    ]);
    expect(items[3].category).toBe('rejected');
    expect(rankRecovery(items, 'estimate').map((i) => i.row.noteId)).toEqual([
      'estimate',
      'deadline',
      'balance',
      'partial',
    ]);
    expect(rankRecovery(items, 'balance')[0].row.noteId).toBe('balance');
    expect(rankRecovery(items, 'deadline')[0].row.noteId).toBe('deadline');
  });
  it('excludes conflicts, repeats, shadow billing, reopened drafts, closed reviews and zero balances', () => {
    expect(
      recoveryPriorities([
        claim('duplicate'),
        claim('duplicate'),
        claim('closed', { closedAt: '2026-07-01' }),
        claim('conflict', { flag: 'conflict' }),
        claim('paid', { paid: 5000 }),
        claim('mixed', { stage: 'submitted' }),
        claim('draft', { local: 'draft' }),
        claim('shadow', {
          local: undefined,
          localRevision: null,
          kind: 'claim',
          model: 'shadow',
          accountId: 'a',
          stage: 'rejected',
        }),
        claim('other', { localRevision: null }),
      ]),
    ).toEqual([]);
  });
  it('excludes previously carried fees from pending resubmissions and respects matched reports', () => {
    const rows = [
      claim('pending', { local: 'submitted', carriedFee: 2000, paid: 1500, flag: 'pending' }),
      claim('paid', { flag: 'difference', local: 'paid', reportId: 'r', reportPaid: '3500', paid: 3100 }),
    ];
    expect(recoveryPriorities(rows).map((i) => [i.category, i.balance])).toEqual([
      ['waiting', 3000],
      ['short', 1500],
    ]);
  });
});
