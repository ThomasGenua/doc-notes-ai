// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { VisitAccounts } from './VisitAccounts';

const run = vi.hoisted(() => vi.fn());
vi.mock('@/lib/connectedWorkflows', () => ({
  useWorkflowClient: () => ({ run, busy: false, error: '', setError: vi.fn() }),
}));
vi.mock('@/hooks/useWorkspaceRegion', () => ({
  useWorkspaceRegion: () => ({ clinicalRegion: 'CA', province: 'ON' }),
}));
vi.mock('@/hooks/useUiTranslation', () => ({ useUiTranslation: () => (message: string) => message }));
vi.mock('@/hooks/useAiClinicalFunctions', () => ({ useAiClinicalFunctions: () => false }));
vi.mock('./OhipLedger', () => ({ OhipLedger: () => null }));
vi.mock('./RecoveryReview', () => ({ RecoveryReview: () => null, TomorrowReview: () => null }));
afterEach(() => {
  cleanup();
  run.mockReset();
});

async function renderBoard(multi: boolean) {
  const row = {
    day: '2026-01-10',
    patient: 'Synthetic visit',
    noteId: 'visit',
    flag: 'missing',
    unbilled: true,
    amount: 0,
    paid: 0,
    reviewMs: 0,
  };
  run.mockResolvedValueOnce({
    billing: {
      claimProtocol: multi ? 'services-v2' : undefined,
      partner: 'Demo',
      feeBook: { periods: [{ from: '2026-01-01', through: '2026-12-31' }] },
      items: [row, { ...row, noteId: 'closed', patient: 'Balanced', flag: 'closed', unbilled: false }],
      scheduled: [],
      generated: [],
      submitted: [],
    },
  });
  render(<VisitAccounts />);
  fireEvent.click(screen.getByText('Visit billing and reconciliation'));
  fireEvent.click(screen.getByText('Review visits'));
  fireEvent.click(await screen.findByText('Potential missed billing (1)'));
  expect(screen.queryByText('Balanced')).toBeNull();
  fireEvent.click(screen.getByText('Synthetic visit'));
}

it('keeps the default single-service handoff unchanged', async () => {
  await renderBoard(false);
  expect(screen.queryByText('Add service')).toBeNull();
  expect(screen.queryByText('Find documented services')).toBeNull();
});

it('adds a reviewed partner service once and invalidates approval after a change', async () => {
  await renderBoard(true);
  fireEvent.change(screen.getByLabelText('Fee code'), { target: { value: 'X901A' } });
  fireEvent.change(screen.getByLabelText('Total in CAD cents'), { target: { value: '5000' } });
  run.mockResolvedValueOnce({
    fingerprint: 'current',
    matches: [
      {
        code: 'X902A',
        description: 'Synthetic service',
        quote: 'Performed service',
        unitCents: 1200,
        requirements: [],
      },
    ],
  });
  fireEvent.click(screen.getByText('Find documented services'));
  fireEvent.click(await screen.findByText(/Add reviewed service/));
  expect(run).toHaveBeenLastCalledWith('ohip/suggestions', {
    noteId: 'visit',
    partner: true,
    selected: ['X901A'],
  });
  const codes = screen.getAllByLabelText('Fee code') as HTMLInputElement[];
  expect(codes.map((el) => el.value)).toEqual(['X901A', 'X902A']);
  expect((screen.getAllByLabelText('Diagnostic code') as HTMLInputElement[]).every((el) => !el.value)).toBe(
    true,
  );
  run.mockResolvedValueOnce({
    hash: 'preview',
    patient: 'Synthetic visit',
    checklist: [],
    issues: [],
    packet: { amount: 6200 },
  });
  fireEvent.click(screen.getByText('Review billing details'));
  const confirmation = await screen.findByLabelText('I checked this patient, service and billing decision.');
  fireEvent.click(confirmation);
  expect(run).toHaveBeenLastCalledWith(
    'visit-accounts/preview',
    expect.objectContaining({
      fields: expect.objectContaining({
        code: 'X901A',
        amount: 5000,
        additional: [{ code: 'X902A', amount: 1200, units: 1, diagnosis: '' }],
      }),
    }),
  );
  fireEvent.click(screen.getByText('Remove'));
  expect(screen.queryByText('Save decision for this visit')).toBeNull();
  expect(screen.getAllByLabelText('Fee code')).toHaveLength(1);
});

it('opens corrected rejections and pending visits for the chosen channel despite an earlier search', async () => {
  const row = {
    day: '2026-01-10',
    patient: 'Corrected',
    noteId: 'visit',
    flag: 'closed',
    amount: 6200,
    paid: 6200,
    firstReport: { channel: 'partner', status: 'rejected', paidCents: 5000 },
  };
  run.mockResolvedValueOnce({
    billing: {
      items: [
        row,
        {
          ...row,
          noteId: 'other',
          patient: 'Local visit',
          firstReport: { channel: 'ohip', status: 'paid', paidCents: 6200 },
        },
        {
          ...row,
          noteId: 'waiting',
          patient: 'Waiting',
          flag: 'pending',
          paid: 0,
          firstReport: { channel: 'partner', status: 'pending', paidCents: null },
        },
      ],
      scheduled: [],
      generated: [],
      submitted: [],
      more: false,
    },
  });
  render(<VisitAccounts />);
  fireEvent.click(screen.getByText('Visit billing and reconciliation'));
  fireEvent.click(screen.getByText('Review visits'));
  fireEvent.click(await screen.findByText('First report and current payments'));
  expect(screen.getByText('$12.00')).toBeTruthy();
  expect(screen.getAllByText('0/1 · 0%')).toHaveLength(2);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'other search' } });
  fireEvent.click(screen.getByRole('button', { name: 'First report with rejections (1)' }));
  expect(screen.getByText('Corrected')).toBeTruthy();
  expect(screen.queryByText('Waiting')).toBeNull();
  expect(screen.queryByText('Local visit')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Awaiting first report (1)' }));
  expect(screen.getByText('Waiting')).toBeTruthy();
  expect(screen.queryByText('Corrected')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'All visits' }));
  expect(screen.getByText('Local visit')).toBeTruthy();
  expect(screen.getByText('Corrected')).toBeTruthy();
});
