// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ReferralMonitor } from './ReferralMonitor';
import { MeasurementReview } from './MeasurementReview';
import { ServiceOpportunities } from './ServiceOpportunities';
import type { MeasurementWindow, VisitAccountRow } from '@/lib/api/database.types';

const run = vi.hoisted(() => vi.fn());
vi.mock('@/lib/connectedWorkflows', () => ({
  useWorkflowClient: () => ({ run, busy: false, error: '', setError: vi.fn() }),
}));
afterEach(() => {
  cleanup();
  run.mockReset();
});
const button = (name: string) => screen.getByRole('button', { name });
const click = (name: string) => fireEvent.click(button(name));
const set = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
const referral = {
  id: 'r',
  patientId: 'p',
  name: 'Test patient',
  specialist: 'Office',
  stage: 'receipt',
  due: '2026-01-01',
  deadline: '2026-01-04',
  snapshot: 'original',
  history: [],
};
const page = {
  today: '2026-01-02',
  latest: '2026-02-01',
  total: 26,
  overdue: 1,
  offset: 0,
  items: [referral],
};

it('resets approval on date changes, saves the reviewed referral, and refreshes the current page', async () => {
  run
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce({ saved: true })
    .mockResolvedValueOnce({ ...page, items: [] });
  const open = vi.fn();
  render(<ReferralMonitor onOpenPatient={open} />);
  await screen.findByText('Test patient');
  click('Open the chart');
  expect(open).toHaveBeenCalledWith('p');
  click('Review follow-up');
  set('Outcome', 'waiting');
  set('Next check', '2026-01-03');
  fireEvent.click(screen.getByRole('checkbox'));
  set('Next check', '2026-01-04');
  expect((button('Save check') as HTMLButtonElement).disabled).toBe(true);
  expect(run).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('checkbox'));
  click('Save check');
  await screen.findByText('Check recorded');
  expect(run).toHaveBeenNthCalledWith(2, 'continuity/referral-check', {
    patientId: 'p',
    referralId: 'r',
    snapshot: 'original',
    outcome: 'waiting',
    next: '2026-01-04',
    confirmed: true,
  });
  await waitFor(() =>
    expect(run).toHaveBeenLastCalledWith('continuity/referral-queue', { filter: 'all', offset: 0 }),
  );
  expect(screen.queryByText('Test patient')).toBeNull();
});

it('keeps report review separate from outreach and resets pagination on filter changes', async () => {
  run
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce({
      ...page,
      offset: 25,
      items: [{ ...referral, stage: 'review', name: 'Next patient' }],
    })
    .mockResolvedValueOnce({ ...page, total: 0, items: [] });
  render(<ReferralMonitor />);
  await screen.findByText('Test patient');
  click('Next');
  await screen.findByText('Next patient');
  expect(run).toHaveBeenLastCalledWith('continuity/referral-queue', { filter: 'all', offset: 25 });
  click('Review follow-up');
  expect(screen.queryByText('Record a check')).toBeNull();
  click('Open exceptions');
  await waitFor(() => expect(screen.queryByText('Next patient')).toBeNull());
  expect(run).toHaveBeenLastCalledWith('continuity/referral-queue', { filter: 'exception', offset: 0 });
});

const history = [
  { kind: 'note', id: 'n', label: 'Visit', day: '2026-02-10T17:00:00Z' },
  { kind: 'prescription', id: 'rx', label: 'Prescription', day: '2026-01-04T17:00:00Z' },
];
const points = [-1, 0, 3].map((offset, i) => ({
  id: 'lab' + i,
  day: '2026-02-' + String(10 + offset).padStart(2, '0'),
  value: String([4, 90, 6][i]),
  offset,
  range: '2–8',
  flagged: i === 1,
}));
const data: MeasurementWindow = {
  day: '2026-02-10',
  start: '2026-01-11',
  through: '2026-03-12',
  label: 'Marker test',
  events: [],
  partial: false,
  moreEvents: false,
  series: [
    { name: 'Marker', unit: 'mg', points, delta: '2' },
    { name: 'Other', unit: null, points: [points[0]], delta: null },
  ],
};
const compare = 'Compare labs around a visit or prescription';
it('distinguishes same-day values, reads the selected lab, and drops it when a different test is chosen', async () => {
  run.mockResolvedValueOnce(data).mockResolvedValueOnce({ text: 'Synthetic source' });
  render(<MeasurementReview history={history} patientId="p" />);
  click(compare);
  set('Days on each side', '30');
  click('Compare results');
  await screen.findByText('+2 mg');
  expect(run).toHaveBeenCalledWith('continuity/measurement-window', {
    patientId: 'p',
    kind: 'note',
    sourceId: 'n',
    days: 30,
  });
  expect(screen.getByRole('img', { name: 'Marker · mg' })).toBeTruthy();
  expect(screen.getByText('Same day')).toBeTruthy();
  fireEvent.click(screen.getAllByRole('button', { name: 'View source' })[1]);
  await screen.findByText('Synthetic source');
  expect(run).toHaveBeenLastCalledWith('continuity/read', { patientId: 'p', kind: 'lab', sourceId: 'lab1' });
  set('Test and unit', '1');
  expect(screen.queryByText('Synthetic source')).toBeNull();
  expect(screen.queryByText('+2 mg')).toBeNull();
  expect(screen.getByText(/Comparison needs a unit/)).toBeTruthy();
  set('Chart event', '1');
  expect(screen.queryByText('Marker test')).toBeNull();
});

it('clears a partial comparison on close and never offers a delta', async () => {
  run.mockResolvedValueOnce({ ...data, partial: true });
  render(<MeasurementReview history={history} patientId="p" />);
  click(compare);
  set('Chart event', '1');
  click('Compare results');
  await screen.findByText(/Only the latest 400/);
  expect(run).toHaveBeenCalledWith('continuity/measurement-window', {
    patientId: 'p',
    kind: 'prescription',
    sourceId: 'rx',
    days: 90,
  });
  expect(screen.queryByText('+2 mg')).toBeNull();
  click(compare);
  click(compare);
  expect(screen.queryByText(/Only the latest 400/)).toBeNull();
});
const target = { practiceId: 'clinic', noteId: 'visit', snapshot: 'stamp' };
function billing(reviewed = false) {
  const refresh = vi.fn(),
    open = vi.fn();
  const match = {
    code: 'A007A',
    quote: 'Synthetic quoted text',
    unitCents: 3745,
    requirements: ['Check timing'],
    decision: reviewed ? 'included' : null,
  };
  const row = {
    noteId: 'visit',
    patient: 'Test patient',
    serviceReview: { snapshot: 'stamp', reviewed: reviewed ? 1 : 0 },
    missingServices: reviewed ? [] : [match],
  } as unknown as VisitAccountRow;
  run
    .mockResolvedValueOnce({ source: 'Local book', matches: [match] })
    .mockResolvedValueOnce({ saved: true });
  render(
    <ServiceOpportunities rows={[row]} practiceId="clinic" open={open} dollars={String} refresh={refresh} />,
  );
  click('Review fee opportunities');
  expect(run).not.toHaveBeenCalled();
  click('Check the evidence');
  return { open, refresh };
}
it('loads evidence on demand, opens a visit without prefill, and saves only a confirmed decision', async () => {
  const { open, refresh } = billing();
  await screen.findByText('Synthetic quoted text');
  expect(run).toHaveBeenCalledWith('ohip/service-evidence', target);
  click('Open visit');
  expect(open.mock.calls).toEqual([['visit']]);
  set('Reason to dismiss', 'inapplicable');
  fireEvent.click(screen.getByRole('checkbox'));
  set('Reason to dismiss', 'unsupported');
  expect((button('Dismiss suggestion') as HTMLButtonElement).disabled).toBe(true);
  expect(run).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('checkbox'));
  click('Dismiss suggestion');
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(run).toHaveBeenLastCalledWith('ohip/review-service', {
    ...target,
    code: 'A007A',
    decision: 'unsupported',
    confirmed: true,
  });
  expect(screen.queryByText('Synthetic quoted text')).toBeNull();
});
it('restores a reviewed opportunity only after confirmation', async () => {
  const { refresh } = billing(true);
  await screen.findByText(/Included in another fee/);
  expect((button('Restore for review') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox'));
  click('Restore for review');
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(run).toHaveBeenLastCalledWith('ohip/review-service', {
    ...target,
    code: 'A007A',
    decision: 'restore',
    confirmed: true,
  });
});
