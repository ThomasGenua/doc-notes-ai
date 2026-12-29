import { describe, it, expect } from 'vitest';
import { readBank, reconcile, rosterReview, rosterFile } from './statementReview';
import { proposedWording } from './wordingPreferences';
import { conflictingGuidance, readGuidance } from './studyComparison';
import type { OntarioDeposits } from './api/database.types';

describe('clinic operations', () => {
  const file = (rows: string) => readBank('date,reference,amount\n' + rows, '2026-06-20');
  const board: OntarioDeposits = {
    today: '2026-06-20',
    reports: [1200, 300, 55].map((amount, i) => ({
      key: 'r' + i,
      day: '2026-06-01',
      reference: 'a' + i,
      count: 1,
      amount,
    })),
    statement: { scope: 'site', posted: [], truncated: false },
    history: [],
    more: false,
    older: false,
    totals: { actual: 0, expected: 0, differences: 0 },
  };
  it('matches exact CAD sums, including adjustments, and marks stale reports', () => {
    const result = reconcile(file('2026-06-11,bank-01,15.00'), board);
    expect(result.rows[0].keys).toEqual(['r0', 'r1']);
    expect(result.missing.map((r) => r.key)).toEqual(['r2']);
    expect(file('2026-06-11,bank-02,-0.12')[0].amount).toEqual(-12);
    expect(reconcile(file('2026-05-11,bank,3'), board).rows[0].keys).toEqual([]);
  });
  it('withholds ambiguous, shared, truncated, invalid and duplicate entries', () => {
    for (const rows of ['2026-06-02,a,3\n2026-06-02,b,3', '2026-06-02,a,15\n2026-06-02,b,12']) {
      expect(reconcile(file(rows), board).rows.every((r) => r.ambiguous && !r.keys.length)).toBe(true);
    }
    expect(reconcile(file('2026-06-02,a,3'), { ...board, more: true }).rows[0].keys).toEqual([]);
    for (const row of [
      '2026-02-30,x,4',
      '2026-01-01,x,2.333',
      '2026-06-11,=cmd,1',
      '2026-06-11,a,1\n2026-06-12,A,2',
    ])
      expect(() => file(row)).toThrow();
  });
  it('separates prior postings from equal bank rows, conflicting references and negative adjustments', () => {
    const credits = file('2026-06-02,a,3\n2026-06-02,b,3\n2026-06-03,c,12\n2026-06-03,d,-4.50');
    const posted = [
      { reference: 'A', day: '2026-06-02', actual: 300 },
      { reference: 'c', day: '2026-06-04', actual: 1200 },
    ];
    const review = reconcile(credits, { ...board, statement: { scope: 'site', posted, truncated: false } });
    expect(review.rows.map((r) => r.status)).toEqual(['posted', 'suggested', 'conflict', 'manual']);
    expect(review.rows.map((r) => r.keys)).toEqual([[], ['r1'], [], []]);
    expect(review.counts).toEqual({ all: 4, posted: 1, suggested: 1, conflict: 1, manual: 1 });
    expect(review.totals).toEqual({ all: 1350, posted: 300, suggested: 300, conflict: 1200, manual: -450 });
    expect(
      reconcile(credits, { ...board, statement: { scope: 'site', posted, truncated: true } }).counts
        .suggested,
    ).toBe(0);
    expect(reconcile(file('2026-06-02,b,3'), { ...board, statement: undefined }).counts.suggested).toBe(0);
  });
  it('separates gross capitation, external use, incentives and missing amounts', () => {
    const data = rosterReview(
      rosterFile('expected,token\n100,x\n100,y', 'expected'),
      rosterFile('paid,token,outside,incentive\n100,X,20,5\n0,z,0,0', 'paid'),
    );
    expect(data.exceptions.filter((r) => r.missing).map((r) => r.token)).toEqual(['Y', 'Z']);
    expect(data.totals).toEqual({ expected: 20000, actual: 8500, deductions: 2000, incentives: 500 });
    expect(data.exceptions[0].token).toBe('Y');
  });
  it('offers only reviewed dictionary vocabulary, excluding arbitrary chart text', () => {
    const changes = proposedWording(
      'Discussed counseling today with Synthetic.',
      'Discussed counselling today with Synthetic.',
      'en-CA',
    );
    expect(changes).toEqual([{ term: 'counseling', preferred: 'counselling', language: 'en' }]);
    expect(proposedWording('Name A dose 10 mg', 'Name B dose 20 mg')).toEqual([]);
  });
  it('compares explicit regional ratings on the same topic only', () => {
    const row = (pmid: string, value: string) => ({
      pmid,
      title: 'test',
      hash: 'hash',
      url: 'url',
      cells: { guidance: { value, quote: 'Example' } },
    });
    const set = conflictingGuidance([
      row('1', 'CA|for|Review'),
      row('2', 'US|against|review'),
      row('3', 'INT|against|other'),
    ]);
    expect([...set]).toEqual(['1', '2']);
    expect(readGuidance('CA||Review')).toBeNull();
  });
});
