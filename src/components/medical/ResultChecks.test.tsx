// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ClinicBilling, OntarioBookPreview } from '@/lib/api/database.types';
import { unsavedWork } from '@/lib/unsavedWork';
import { ResultChecks } from './ResultChecks';
import { FeeImpact } from './FeeImpact';

const run = vi.hoisted(() => vi.fn());
vi.mock('@/lib/connectedWorkflows', () => ({
  useWorkflowClient: () => ({ run, busy: false, error: '', setError: vi.fn() }),
}));
afterEach(() => {
  cleanup();
  unsavedWork.abandon();
  vi.restoreAllMocks();
  run.mockReset();
});
const button = (name: string) => screen.getByRole('button', { name });
const click = (name: string) => fireEvent.click(button(name));
const choose = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
function hide() {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
}
const lab = {
  patientId: 'p',
  name: 'Example Patient',
  dob: '1990-01-01',
  id: 'lab',
  kind: 'lab',
  day: '2026-08-14',
  title: 'Serum marker',
  flagged: true,
  stage: 'changed',
  stamp: 'current',
  due: null,
  lastAction: '2026-08-15',
};
const page = {
  checked: '2026-08-17T12:00:00Z',
  today: '2026-08-17',
  offset: 0,
  items: [lab],
  counts: { changed: 1, untracked: 25 },
};
const reading = {
  day: lab.day,
  value: '3.05',
  unit: 'mg',
  range: '2-5',
  previous: '2026-08-01',
  previousValue: '2.35',
  previousRange: '2-4',
  previousFlagged: false,
  delta: '0.70',
  ambiguous: false,
};
const reconcile = 'Reconcile labs and reports';
const compare = 'Compare prior reading';
it('limits the queue to the open chart and clears readings on filter, page and tab changes', async () => {
  run
    .mockResolvedValue(page)
    .mockResolvedValueOnce({
      ...page,
      items: Array.from({ length: 25 }, (_, i) => ({ ...lab, id: 'lab' + i, stage: 'untracked' })),
    })
    .mockResolvedValueOnce({ ...page, offset: 25 });
  render(<ResultChecks patientId="p" />);
  expect(run).not.toHaveBeenCalled();
  click(reconcile);
  await screen.findByText('1–25 / 26', { exact: false });
  click('Next page');
  await screen.findByText('26–26 / 26', { exact: false });
  expect(run).toHaveBeenLastCalledWith('continuity/result-checks', {
    patientId: 'p',
    stage: 'all',
    offset: 25,
    flagged: false,
    overdue: false,
  });
  run.mockResolvedValueOnce(reading);
  click(compare);
  await screen.findByText(/0.70 mg/);
  expect(run).toHaveBeenLastCalledWith('continuity/result-comparison', {
    patientId: 'p',
    sourceId: 'lab',
    stamp: 'current',
  });
  expect(screen.getByText('2.35 mg')).toBeTruthy();
  choose('Review stage', 'changed');
  await screen.findByText('1–1 / 1', { exact: false });
  expect(screen.queryByText('2.35 mg')).toBeNull();
  fireEvent.click(screen.getByLabelText('Flagged labs only'));
  await screen.findByText(/Serum marker/);
  fireEvent.click(screen.getByLabelText('Overdue only'));
  await screen.findByText(/Serum marker/);
  expect(run).toHaveBeenLastCalledWith('continuity/result-checks', {
    patientId: 'p',
    stage: 'changed',
    offset: 0,
    flagged: true,
    overdue: true,
  });
  hide();
  expect(screen.queryByText(/Serum marker/)).toBeNull();
  expect(button(reconcile).getAttribute('aria-expanded')).toBe('false');
});
it.each([
  [{ ambiguous: true }, 'Multiple readings on the same date. Review the original results.'],
  [{ previous: null }, 'No earlier reading with the same test name and unit.'],
  [{ delta: null }, 'Numeric change unavailable.'],
] as const)('withholds misleading changes for %o', async (overrides, message) => {
  run.mockResolvedValueOnce(page).mockResolvedValueOnce({ ...reading, ...overrides });
  render(<ResultChecks />);
  click(reconcile);
  await screen.findByText(/Serum marker/);
  click(compare);
  await screen.findByText(message);
  expect(screen.queryByText(/0.70 mg/)).toBeNull();
  expect(run).toHaveBeenCalledTimes(2);
});
it('checks the exact source, requires an explicit restart, and reloads on return without recording work', async () => {
  run
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce({ existingId: 'tracked' })
    .mockResolvedValueOnce({
      sourceCurrent: false,
      source: { content: 'Corrected reading', hash: 'current' },
      events: [],
      item: {
        id: 'tracked',
        patient_id: 'p',
        state: 'completed',
        title: 'Marker',
        plan: 'done',
        communication: 'called',
        due_date: null,
        version: 3,
      },
    })
    .mockResolvedValueOnce({ ...page, counts: { reviewed: 1 }, items: [{ ...lab, stage: 'reviewed' }] });
  render(<ResultChecks />);
  click(reconcile);
  await screen.findByText(/Serum marker/);
  click('Resume follow-up');
  await screen.findByText('Corrected reading');
  expect(button('Restart review of current result').hasAttribute('disabled')).toBe(true);
  click('Close result follow-up');
  await screen.findByText('Communication needed');
  const request = ['continuity/result-checks', { stage: 'all', flagged: false, overdue: false, offset: 0 }];
  expect(run.mock.calls).toEqual([
    request,
    ['results/source', { patientId: 'p', kind: 'lab', sourceId: 'lab', fromReview: true }],
    ['results/read', { patientId: 'p', id: 'tracked', fromReview: true }],
    request,
  ]);
});
const row = { noteId: 'n', patientId: 'p', patient: 'Example Patient', day: '2026-08-14' };
const board = {
  practiceId: 'clinic',
  feeBook: { version: '1' },
  more: true,
  items: [row, row, { noteId: null }],
} as unknown as ClinicBilling;
const book: OntarioBookPreview = {
  version: '1',
  differences: [],
  periods: [],
  checksum: 'proposal',
  hash: 'view',
};
const item = { ...row, snapshot: 'stamp', changes: [{ kind: 'added', code: 'A006A' }] };
const result = { checked: 1, omitted: 0, uncovered: 0, capped: 0, items: [item] };
const evidence = {
  ...item,
  current: 'Old',
  proposed: 'New',
  changes: [
    {
      ...item.changes[0],
      current: null,
      proposed: {
        description: 'Example',
        unitCents: 500,
        requirements: ['Verify criterion'],
        quote: 'Specific chart passage',
      },
    },
  ],
};
const scan = 'Compare visit suggestions';
const confirmLabel = 'I want to check eligible signed visits on this board.';
const impact = 'Impact on signed visits';
it.each([{ restore: '0' }, { schedule: [{ source: 'file' }] }])(
  'requires a choice, then checks signed visits and revalidates a single %o preview on demand',
  async (input) => {
    const preview = { ...book, input };
    run.mockResolvedValueOnce(result).mockResolvedValueOnce(evidence);
    const view = render(<FeeImpact board={board} preview={preview} />);
    click(impact);
    expect(button(scan).hasAttribute('disabled')).toBe(true);
    expect(screen.getByText(/Partial comparison/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText(confirmLabel));
    expect(run).not.toHaveBeenCalled();
    click(scan);
    await screen.findByText(/Example Patient/);
    const common = {
      practiceId: 'clinic',
      version: '1',
      proposal: { ...input, checksum: 'proposal' },
      confirmed: true,
    };
    expect(run.mock.calls).toEqual([['ohip/fee-impact', { ...common, noteIds: ['n'] }]]);
    expect(screen.queryByText('Specific chart passage')).toBeNull();
    click('Review changed suggestions');
    await screen.findByText('Specific chart passage');
    expect(screen.getByText('Verify criterion')).toBeTruthy();
    expect(run).toHaveBeenLastCalledWith('ohip/impact-evidence', {
      ...common,
      noteId: 'n',
      snapshot: 'stamp',
    });
    choose('Suggestion change', 'removed');
    expect(screen.queryByText('Specific chart passage')).toBeNull();
    choose('Suggestion change', 'all');
    expect(screen.queryByText('Specific chart passage')).toBeNull();
    view.rerender(<FeeImpact board={board} preview={{ ...preview, hash: 'other' }} />);
    expect(button(scan).hasAttribute('disabled')).toBe(true);
    expect(screen.queryByText(/Example Patient/)).toBeNull();
    expect(run).toHaveBeenCalledTimes(2);
  },
);
it('does not attach evidence to a different visit, and clears the comparison on hide', async () => {
  run.mockResolvedValueOnce(result).mockResolvedValueOnce({ ...evidence, patientId: 'another' });
  render(<FeeImpact board={board} preview={{ ...book, input: { restore: '5' } }} />);
  click(impact);
  fireEvent.click(screen.getByLabelText(confirmLabel));
  click(scan);
  await screen.findByText(/Example Patient/);
  click('Review changed suggestions');
  await waitFor(() => expect(run).toHaveBeenCalledTimes(2));
  expect(screen.queryByText('Specific chart passage')).toBeNull();
  hide();
  expect(screen.queryByText(/Example Patient/)).toBeNull();
  expect(button(impact).getAttribute('aria-expanded')).toBe('false');
});
