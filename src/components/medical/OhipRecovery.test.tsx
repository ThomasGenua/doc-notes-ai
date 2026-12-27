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
async function openDashboard() {
  fireEvent.click(screen.getByText('OHIP revenue recovery'));
  // The native details toggle loads data asynchronously. Wait for its
  // response before computing accessible names across the dashboard.
  await screen.findByText('Export summary CSV');
}

const snapshot: OntarioRecovery = {
  today: '2026-12-06',
  aging: [
    { minAge: 30, count: 29, awaiting: 21000, short: 123, excess: 123 },
    { minAge: 90, count: 1, awaiting: 500, short: 0, excess: 0 },
  ],
  imports: { unmatched: 1, ambiguous: 2, resolved: 0 },
  followUps: { due: 0, unplanned: 30, upcoming: 0 },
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
  expect(csv).toContain(',review_unplanned,,,30,');
  expect(csv).toContain(',import_ambiguous,,,,,2,');
  expect(csv).toContain(',A007A,EX,3,2026-11-25');
});

it('loads only on expansion and sends the exact age bounds, page and rejection pair', async () => {
  run.mockResolvedValueOnce(snapshot).mockResolvedValue({ items: [], count: 29, today: snapshot.today });
  render(<OhipRecovery practiceId="practice" done={vi.fn()} />);
  expect(run).not.toHaveBeenCalled();
  await openDashboard();
  const band = screen.getByRole('button', { name: '30–59' });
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
  await openDashboard();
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

it('keeps selections on one page and requires the reviewed date and approval before scheduling', async () => {
  const row = {
    file: 'Practice file',
    batchId: 'upload',
    noteId: 'visit',
    position: 1,
    age: 31,
    day: '2026-11-04',
    patient: 'Synthetic One',
    pending: true,
    billed: 12500,
    short: 0,
    excess: 0,
    awaiting: 12500,
  };
  const other = {
    ...row,
    noteId: 'visit-two',
    patient: 'Synthetic Two',
    position: 2,
    pending: false,
    awaiting: 0,
    short: 400,
    excess: 150,
  };
  const reminders = vi.fn();
  const selection = [
    { batchId: 'upload', noteId: 'visit' },
    { batchId: 'upload', noteId: 'visit-two' },
  ];
  const input = { practiceId: 'practice', items: selection, nextDay: snapshot.today };
  const preview = { approval: 'first-approval', nextDay: input.nextDay, items: [row, other] };
  run
    .mockResolvedValueOnce(snapshot)
    .mockResolvedValueOnce({ items: [row, other], count: 30, today: snapshot.today })
    .mockResolvedValueOnce(preview)
    .mockResolvedValueOnce({ ...preview, approval: 'new-approval' })
    .mockResolvedValueOnce({ scheduled: 2, nextDay: snapshot.today })
    .mockResolvedValueOnce({ ...snapshot, followUps: { due: 2, upcoming: 0, unplanned: 28 } });
  render(<OhipRecovery practiceId="practice" done={vi.fn()} onReminders={reminders} />);
  await openDashboard();
  fireEvent.click(await screen.findByRole('button', { name: 'No follow-up yet · 30' }));
  expect(run).toHaveBeenLastCalledWith(
    'ohip/payments',
    expect.objectContaining({ filter: 'unplanned', offset: 0 }),
  );
  fireEvent.click(await screen.findByLabelText('Select this page'));
  const button = () => screen.getByRole('button', { name: 'Preview reminders · 2' }) as HTMLButtonElement;
  expect(button().disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Next review date'), { target: { value: '2026-12-05' } });
  expect(button().disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Next review date'), { target: { value: snapshot.today } });
  fireEvent.click(button());
  await screen.findByText('Confirm reminders · 2');
  expect(run).toHaveBeenLastCalledWith('ohip/payment-plan', input);
  expect(screen.getByRole('list').textContent).toContain('Shortfall · $4.00');
  expect(screen.getByRole('list').textContent).toContain('Overpayment · $1.50');
  fireEvent.click(screen.getByText('Back'));
  expect(run).toHaveBeenCalledTimes(3);
  fireEvent.click(button());
  fireEvent.click(await screen.findByText('Confirm reminders · 2'));
  await screen.findByText('Due or changed · 2');
  expect(reminders).toHaveBeenCalledWith(2);
  expect(run).toHaveBeenNthCalledWith(5, 'ohip/payment-plan', {
    ...input,
    approval: 'new-approval',
    confirmed: true,
  });
  expect(screen.getByRole('status').textContent).toContain('Reminders scheduled · 2');
  expect(screen.queryByText('Confirm reminders · 2')).toBeNull();
});

it('drops the stale approval and never shows success after a rejected request', async () => {
  const row = {
    file: 'Test',
    patient: 'Test patient',
    batchId: 'upload',
    noteId: 'test',
    day: snapshot.today,
    position: 1,
    pending: true,
    billed: 2000,
    awaiting: 2000,
    short: 0,
    excess: 0,
  };
  run
    .mockResolvedValueOnce(snapshot)
    .mockResolvedValueOnce({ items: [row], count: 1, today: snapshot.today })
    .mockResolvedValueOnce({ approval: 'old', items: [row], nextDay: snapshot.today })
    .mockResolvedValueOnce(null);
  render(<OhipRecovery practiceId="practice" done={vi.fn()} />);
  await openDashboard();
  fireEvent.click(await screen.findByRole('button', { name: /No follow-up yet/ }));
  fireEvent.click(await screen.findByRole('checkbox', { name: /Select submission/ }));
  fireEvent.change(screen.getByLabelText('Next review date'), { target: { value: snapshot.today } });
  fireEvent.click(screen.getByText('Preview reminders · 1'));
  fireEvent.click(await screen.findByText('Confirm reminders · 1'));
  await screen.findByText('Preview reminders · 1');
  expect(screen.queryByText(/Reminders scheduled/)).toBeNull();
  expect(screen.queryByText(/Confirm reminders/)).toBeNull();
});

it('clears the page selection when narrowing the worklist by age', async () => {
  const item = {
    file: 'file',
    patient: 'Review',
    noteId: 'note',
    batchId: 'batch',
    day: snapshot.today,
    pending: true,
    billed: 5000,
    position: 1,
    age: 3,
  };
  run
    .mockResolvedValueOnce(snapshot)
    .mockResolvedValueOnce({ items: [item], count: 1, today: snapshot.today })
    .mockResolvedValueOnce({ items: [], count: 0, today: snapshot.today });
  render(<OhipRecovery practiceId="practice" done={vi.fn()} />);
  await openDashboard();
  fireEvent.click(await screen.findByRole('button', { name: /No follow-up yet/ }));
  fireEvent.click(await screen.findByLabelText('Select this page'));
  expect(screen.getByText('Preview reminders · 1')).toBeTruthy();
  fireEvent.change(screen.getByRole('combobox', { name: 'Days since upload' }), { target: { value: '30' } });
  await screen.findByText('No matching visits');
  expect(screen.queryByText(/Preview reminders/)).toBeNull();
  expect(run).toHaveBeenLastCalledWith(
    'ohip/payments',
    expect.objectContaining({
      filter: 'unplanned',
      minAge: 30,
      offset: 0,
      practiceId: 'practice',
    }),
  );
});
