// @vitest-environment jsdom
import { createRef } from 'react';
import { SpecialtyReview } from './SpecialtyReview';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { OhipPeriod } from './OhipPeriod';
import { OhipCorrections } from './OhipCorrections';
import { ChartReviewPanel } from './ChartReviewPanel';
import { WorkloadPanel } from './WorkloadPanel';

const run = vi.hoisted(() => vi.fn());
vi.mock('@/lib/connectedWorkflows', () => ({
  useWorkflowClient: () => ({ run, busy: false, error: '', setError: vi.fn(), invalidate: vi.fn() }),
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
it('records the clinician assessment against a selected decision version and the current chart only', async () => {
  const data = {
    visits: [],
    labs: [],
    total: 0,
    updates: [
      {
        id: 'event',
        generation: 'watch',
        pmid: '21',
        title: 'Trial',
        name: 'Topic',
        notices: [],
        at: '2026-02-06',
      },
    ],
    decisions: [
      {
        id: 'choice',
        version: 4,
        title: 'Earlier decision',
        choice: 'Plan',
        criteria: 'Criterion',
        at: '2026-01-01',
      },
    ],
  };
  run.mockResolvedValueOnce(data).mockResolvedValueOnce({ ...data, updates: [] });
  render(<ChartReviewPanel patientId="one" />);
  fireEvent.click(screen.getByText('Longitudinal review and linked evidence'));
  fireEvent.change(await screen.findByLabelText('Related decision'), { target: { value: 'choice' } });
  const save = screen.getByText('Save assessment and mark reviewed') as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('How the study applies to this patient'), {
    target: { value: 'Synthetic relevance' },
  });
  fireEvent.change(screen.getByLabelText('Limitations and exclusions'), {
    target: { value: 'Small sample' },
  });
  fireEvent.change(screen.getByLabelText('Assessment'), { target: { value: 'uncertain' } });
  fireEvent.click(save);
  expect(run).toHaveBeenLastCalledWith('continuity/review-citation', {
    patientId: 'one',
    years: 3,
    generation: 'watch',
    event: 'event',
    confirmed: true,
    assessment: {
      decisionId: 'choice',
      version: 4,
      applicability: 'Synthetic relevance',
      limitations: 'Small sample',
      disposition: 'uncertain',
    },
  });
  await waitFor(() => expect(screen.queryByText('Trial')).toBeNull());
});
it('requires confirmation for a correction review and sends only source references', async () => {
  const item = {
    note: 'source',
    artifact: 'instruction',
    addendum: 'revision',
    category: 'instructions',
    amended: '2026-02-05',
    created: '2026-02-04',
  };
  const chart = { visits: [], labs: [], total: 0, updates: [] },
    details = { corrections: [item], symptoms: [], medication: [] };
  run
    .mockResolvedValueOnce(chart)
    .mockResolvedValueOnce(details)
    .mockResolvedValueOnce({ ...details, corrections: [{ ...item, outcome: 'addressed' }] });
  render(<ChartReviewPanel patientId="one" />);
  fireEvent.click(screen.getByText('Longitudinal review and linked evidence'));
  fireEvent.click(await screen.findByText('Corrections and treatment history'));
  fireEvent.click(await screen.findByText('Follow-up completed'));
  expect(run).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByText('Confirm · Follow-up completed'));
  expect(run).toHaveBeenLastCalledWith('continuity/resolve-impact', {
    patientId: 'one',
    artifact: 'instruction',
    addendum: 'revision',
    category: 'instructions',
    outcome: 'addressed',
    confirmed: true,
  });
  await waitFor(() => expect(screen.queryByText('Confirm · Follow-up completed')).toBeNull());
});
it('discards passages and confirmation when the paperwork purpose changes', async () => {
  const visit = { id: 'signed', at: '2026-01-01', label: 'Fixture', addenda: 0 };
  const data = {
    notes: [{ ...visit, body: 'An exact phrase. Leave this behind.', additions: [] }],
    stamp: 'version',
  };
  run.mockResolvedValueOnce({ visits: [visit], labs: [], total: 1, updates: [] }).mockResolvedValueOnce(data);
  render(<ChartReviewPanel patientId="one" />);
  fireEvent.click(screen.getByText('Longitudinal review and linked evidence'));
  fireEvent.click(await screen.findByText('Insurance and disability paperwork'));
  fireEvent.change(await screen.findByLabelText('Purpose'), { target: { value: 'insurance' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /Fixture/ }));
  fireEvent.click(screen.getByText(/Review sources/));
  const el = (await screen.findByDisplayValue(data.notes[0].body)) as HTMLTextAreaElement;
  fireEvent.change(screen.getByLabelText('Topic'), { target: { value: 'onset' } });
  el.focus();
  el.setSelectionRange(0, 16);
  fireEvent.select(el);
  fireEvent.click(screen.getByText(/Add selected passage/));
  expect(screen.getByText('An exact phrase.')).toBeTruthy();
  const save = screen.getByText('Download excerpts (JSON)') as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox', { name: /I verified/ }));
  expect(save.disabled).toBe(false);
  fireEvent.change(screen.getByLabelText('Purpose'), { target: { value: 'disability' } });
  expect(screen.queryByText('An exact phrase.')).toBeNull();
  expect(screen.queryByText('Download excerpts (JSON)')).toBeNull();
  expect(run).toHaveBeenCalledTimes(2);
});
it('orders every topic per clinician without storing note content or marking a check complete', () => {
  const editor = createRef<HTMLTextAreaElement>();
  const view = (owner: string) =>
    render(<SpecialtyReview owner={owner} body="Synthetic patient text" editor={editor} />);
  const first = view('local');
  const before = screen.getAllByRole('checkbox', { hidden: true });
  const n = before.length / 2;
  expect(n).toBeGreaterThan(1);
  const label = before[1].parentElement!.textContent!.trim();
  fireEvent.click(before[1]);
  expect(JSON.parse(localStorage.getItem('gptdoc.review-order.v1')!)).toEqual({
    'local.family': ['medicines'],
  });
  first.unmount();
  const second = view('local');
  const questions = screen.getAllByRole('checkbox', { hidden: true });
  expect(questions).toHaveLength(before.length);
  expect(questions[n].parentElement!.textContent!.trim()).toBe(label);
  expect((questions[n] as HTMLInputElement).checked).toBe(false);
  second.unmount();
  view('different');
  expect(screen.getAllByRole('checkbox', { hidden: true })[n].parentElement!.textContent!.trim()).not.toBe(
    label,
  );
  localStorage.removeItem('gptdoc.review-order.v1');
});
it('only compares observed turnaround after three returned reports within the chosen specialty', async () => {
  const report = { specialty: 'Cardiology', sent: 10, returned: 3, median: 4, unreviewed: 0, outstanding: 7 };
  run.mockResolvedValueOnce({
    signed: 0,
    totalMs: 0,
    referrals: [
      { ...report, destination: 'Several' },
      { ...report, returned: 2, destination: 'Few' },
      { ...report, specialty: 'Dermatology', destination: 'Other' },
    ],
  });
  render(<WorkloadPanel />);
  fireEvent.click(screen.getByText('My workload and referral times'));
  const select = await screen.findByLabelText('Compare report times by specialty');
  fireEvent.change(select, { target: { value: 'Cardiology' } });
  const section = screen
    .getByText('At least three reports per destination. Confirm availability and clinical fit.')
    .closest('section')!;
  expect(section.textContent).toContain('Several');
  expect(section.textContent).not.toMatch(/Other|Few/);
});
