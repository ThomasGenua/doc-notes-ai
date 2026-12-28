// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { OhipPeriod } from './OhipPeriod';
import { OhipCorrections } from './OhipCorrections';
import { ChartReviewPanel } from './ChartReviewPanel';
import { WorkloadPanel } from './WorkloadPanel';

const run = vi.hoisted(() => vi.fn());
vi.mock('@/lib/connectedWorkflows', () => ({
  useWorkflowClient: () => ({ run, busy: false, error: '', invalidate: vi.fn() }),
}));
afterEach(() => {
  cleanup();
  run.mockReset();
});
const summary = {
  month: '2025-02',
  bank: {
    first: 5100,
    adjustments: -100,
    unmatched: 0,
    openReports: 0,
    deposits: 5000,
    allocated: 5000,
    variances: 0,
    reversed: 0,
  },
  services: { billed: 5300, paid: 5000, pending: 0, corrections: 0, visits: 1 },
  programs: [],
};
const period = {
  today: '2026-02-20',
  summary,
  history: [],
  statements: [],
  forecast: [],
  visits: [],
  current: false,
  approval: 'original',
};
it('only confirms the displayed month with its own approval and refreshes on success', async () => {
  run
    .mockResolvedValueOnce({ ...period, today: '2026-03-12', current: true })
    .mockResolvedValueOnce(period)
    .mockResolvedValueOnce({ version: 1 })
    .mockResolvedValueOnce({
      ...period,
      current: true,
      history: [{ version: 1, reviewedAt: '2026-04-01', snapshot: summary }],
    });
  render(<OhipPeriod practiceId="clinic" />);
  fireEvent.click(screen.getByText('Month-end review'));
  await screen.findByText('By report date');
  fireEvent.change(screen.getByLabelText('Month'), { target: { value: summary.month } });
  expect(screen.queryByText('By report date')).toBeNull();
  fireEvent.click(screen.getByText('Refresh'));
  const save = await screen.findByText('Save month-end review');
  expect((save as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByLabelText(/I reviewed this month/));
  fireEvent.click(save);
  await screen.findByText('Review current');
  expect(run).toHaveBeenNthCalledWith(3, 'ohip/close-period', {
    practiceId: 'clinic',
    approval: 'original',
    confirmed: true,
    month: '2025-02',
  });
});
it('filters the entire initial filing calendar without carrying the old correction date', async () => {
  const state = {
    calendar: [{ date: '2026-02-02', amount: 1250, count: 2 }],
    missing: 0,
    items: [],
    total: 0,
    today: '2026-02-04',
    counts: { open: 2, waiting: 0, resolved: 0, filing: 1 },
  };
  run.mockResolvedValue(state);
  render(<OhipCorrections practiceId="p" done={vi.fn()} />);
  fireEvent.click(screen.getByText('Corrections and filing calendar'));
  fireEvent.click(await screen.findByText(/2026-02-02/));
  await waitFor(() =>
    expect(run).toHaveBeenLastCalledWith('ohip/corrections', {
      view: 'open',
      practiceId: 'p',
      offset: 0,
      date: '2026-02-02',
    }),
  );
  fireEvent.click(await screen.findByText('Initial filing'));
  expect(run).toHaveBeenLastCalledWith('ohip/corrections', { view: 'filing', practiceId: 'p', offset: 0 });
});
it('reviews a citation for the selected chart without sending patient details to the source', async () => {
  const data = {
    visits: [],
    total: 0,
    labs: [],
    updates: [
      {
        id: '21',
        pmid: '211',
        generation: 'rev',
        name: 'Topic',
        title: 'Study',
        notices: [],
        at: '2026-01-01',
      },
    ],
  };
  run.mockResolvedValueOnce(data).mockResolvedValueOnce({ ...data, updates: [] });
  render(<ChartReviewPanel patientId="local-chart" />);
  fireEvent.click(screen.getByText('Longitudinal review and linked evidence'));
  const link = await screen.findByRole('link', { name: 'Study' });
  expect(link.getAttribute('href')).toBe('https://pubmed.ncbi.nlm.nih.gov/211/');
  expect(link.getAttribute('rel')).toBe('noreferrer');
  fireEvent.click(screen.getByText('Mark reviewed for this chart'));
  await waitFor(() => expect(screen.queryByText('Study')).toBeNull());
  expect(run).toHaveBeenLastCalledWith('continuity/review-citation', {
    patientId: 'local-chart',
    event: '21',
    generation: 'rev',
    years: 3,
    confirmed: true,
  });
});
it('leaves received but unreviewed referrals visible in the outstanding list', async () => {
  run.mockResolvedValue({
    signed: 5,
    afterHours: 0,
    measured: 0,
    totalMs: 0,
    unsigned: 0,
    overdue: 2,
    zone: 'UTC',
    referrals: [
      { destination: 'Reviewed', specialty: 'A', sent: 1, outstanding: 0, unreviewed: 0 },
      { destination: 'Unread', specialty: 'B', sent: 1, outstanding: 0, unreviewed: 1 },
    ],
  });
  render(<WorkloadPanel />);
  fireEvent.click(screen.getByText('My workload and referral times'));
  fireEvent.click(await screen.findByLabelText('Outstanding only'));
  expect(screen.queryByText('Reviewed · A')).toBeNull();
  expect(screen.getByText('Unread · B')).toBeTruthy();
});
