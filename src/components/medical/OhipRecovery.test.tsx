// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { OntarioRecovery } from '@/lib/api/database.types';
import { recoveryBands, recoveryCsv } from '@/lib/ohipRecovery';
import { OhipRecovery } from './OhipRecovery';

const run = vi.hoisted(() => vi.fn());
vi.mock('@/lib/connectedWorkflows', () => ({
  useWorkflowClient: () => ({ run, busy: false, error: '', invalidate: vi.fn() }),
}));
afterEach(() => {
  cleanup();
  run.mockReset();
});
const snapshot: OntarioRecovery = {
  today: '2026-12-06',
  aging: [
    { minAge: 30, count: 29, awaiting: 21000, short: 123, excess: 123 },
    { minAge: 90, count: 1, awaiting: 500, short: 0, excess: 0 },
  ],
  imports: { unmatched: 1, ambiguous: 2, resolved: 0 },
  patterns: [{ feeCode: 'A007A', reason: 'EX', claims: 3, latest: '2026-11-25' }],
  week: { from: '2026-11-30', first: 2000, increase: 300, decrease: 150 },
};

it('exports separate balances, movements, review counts and rejection aggregates with no case details', () => {
  expect(recoveryBands(snapshot).map((b) => [b.label, b.count, b.maxAge])).toEqual([
    ['0–29', 0, 29],
    ['30–59', 29, 59],
    ['60–89', 0, 89],
    ['90+', 1, undefined],
  ]);
  const extra = {
    ...snapshot,
    patient: 'Synthetic person',
    report: 'Sensitive',
    patterns: [{ ...snapshot.patterns[0], noteId: 'secret' }],
  };
  const csv = recoveryCsv(extra);
  expect(csv).not.toMatch(/Synthetic person|Sensitive|secret/);
  const rows = csv.trim().split('\r\n');
  expect(rows.every((row) => row.split(',').length === 12)).toBe(true);
  expect(csv).toContain(',short,30,59,,123,');
  expect(csv).toContain(',excess,30,59,,123,');
  expect(csv).toContain(',affected_attempts,30,59,29,');
  expect(csv).toContain(',recorded_decrease,,,,150,,2026-11-30,');
  expect(csv).toContain(',import_ambiguous,,,,,2,');
  expect(csv).toContain(',A007A,EX,3,2026-11-25');
});

it('loads only on expansion and sends the exact age bounds, page and rejection pair', async () => {
  run.mockResolvedValueOnce(snapshot).mockResolvedValue({ items: [], count: 29, today: snapshot.today });
  render(<OhipRecovery practiceId="practice" done={vi.fn()} />);
  expect(run).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('OHIP revenue recovery'));
  const band = await screen.findByRole('button', { name: '30–59' });
  expect(run).toHaveBeenCalledWith('ohip/recovery', { practiceId: 'practice' });
  expect(screen.getByRole('button', { name: /Awaiting payment/ }).textContent).toContain('$215.00');
  expect((screen.getByRole('button', { name: '0–29' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(band);
  fireEvent.click(await screen.findByText('Next page'));
  expect(run).toHaveBeenLastCalledWith(
    'ohip/payments',
    expect.objectContaining({
      practiceId: 'practice',
      filter: 'variance',
      offset: 25,
      minAge: 30,
      maxAge: 59,
    }),
  );
  fireEvent.click(screen.getByRole('button', { name: /A007A/ }));
  expect(run).toHaveBeenLastCalledWith(
    'ohip/payments',
    expect.objectContaining({
      practiceId: 'practice',
      filter: 'all',
      offset: 0,
      pattern: { feeCode: 'A007A', reason: 'EX' },
    }),
  );
  await screen.findByText('A007A · EX · 29');
});

it('requires a second, explicit action to resolve a line and sends only its version and scope', async () => {
  const row = {
    lineId: 'line',
    kind: 'ra',
    version: 4,
    match: 'ambiguous',
    stage: 'checking',
    period: '202612',
    position: 3,
    feeCode: 'A007A',
    serviceDate: snapshot.today,
    receivedAt: '2026-12-06T14:00:00Z',
    submittedCents: 1200,
    paidCents: 1000,
    history: [],
    healthNumber: '9876543217',
    rejectionText: 'Sensitive detail',
  };
  run
    .mockResolvedValueOnce(snapshot)
    .mockResolvedValueOnce({ items: [row], count: 1 })
    .mockResolvedValueOnce(null);
  render(<OhipRecovery practiceId="practice" done={vi.fn()} />);
  fireEvent.click(screen.getByText('OHIP revenue recovery'));
  fireEvent.click(await screen.findByRole('button', { name: /Ambiguous/ }));
  const article = await screen.findByRole('article');
  expect(article.textContent).not.toMatch(/9876543217|Sensitive detail/);
  const controls = within(article);
  fireEvent.click(controls.getByText('Mark reviewed externally'));
  fireEvent.click(controls.getByText('Cancel'));
  expect(run).toHaveBeenCalledTimes(2);
  fireEvent.click(controls.getByText('Mark reviewed externally'));
  fireEvent.click(controls.getByText('I verified this line externally'));
  expect(run).toHaveBeenLastCalledWith('ohip/review-line', {
    practiceId: 'practice',
    lineId: 'line',
    version: 4,
    stage: 'resolved',
    confirmed: true,
  });
  expect(article.textContent).toContain('Under review');
});
