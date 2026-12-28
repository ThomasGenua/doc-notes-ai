// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { liveVisit } from '@/lib/liveVisit';
import { LiveVisit } from './LiveVisit';
import { ReceptionRequests } from './ReceptionRequests';
import { ResearchDeepWorkbench } from './ResearchDeepWorkbench';
import { VisitAccounts } from './VisitAccounts';
import { ClinicOutcomesPanel } from './ClinicOutcomesPanel';

const { run, apiPost } = vi.hoisted(() => ({ run: vi.fn(), apiPost: vi.fn() }));
vi.mock('@/lib/connectedWorkflows', () => ({
  useWorkflowClient: () => ({ run, busy: false, error: '', invalidate: vi.fn(), setError: vi.fn() }),
}));
vi.mock('@/lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/client')>()),
  apiPost,
}));
vi.mock('@/hooks/useWorkspaceRegion', () => ({
  useWorkspaceRegion: () => ({ clinicalRegion: 'CA', province: 'ON' }),
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('locates literal questions, matches negated mentions as navigation and keeps chart text out of public prompts', async () => {
  const text = 'Synthetic Example. No history of diabetes. When is follow-up?';
  const data = liveVisit(text, 'family', true);
  expect(data.topics.length).toBeGreaterThan(0);
  expect(data.topics.join(' ')).not.toMatch(/Synthetic|Example/);
  expect(liveVisit(text, 'family', false).topics).toEqual([]);
  const locate = vi.fn();
  render(<LiveVisit text={text} canadian locate={locate} />);
  fireEvent.click(screen.getByText('Open'));
  fireEvent.click(screen.getByText('When is follow-up?'));
  const [start, end] = locate.mock.calls[0];
  expect(text.slice(start, end).trim()).toEqual('When is follow-up?');
  expect(screen.getByText('Reason for visit')).toBeTruthy();
  expect(apiPost).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
  expect(liveVisit('One? Two? Three? Four? Five?', 'family', false).questions.map((q) => q.excerpt)).toEqual([
    'Five?',
    'Four?',
    'Three?',
    'Two?',
  ]);
});
it('resets approval when changing searches and exposes the confirmed query for each design', async () => {
  run.mockResolvedValueOnce({
    sources: [],
    queryUsed: 'exercise',
    manifest: [{ design: 'trial', total: 0, query: 'exercise [trial]', pmids: [] }],
  });
  render(<ResearchDeepWorkbench scope="scope" />);
  fireEvent.change(screen.getByLabelText('Clinical literature question'), {
    target: { value: 'Blood pressure exercise' },
  });
  const approval = screen.getByLabelText(/I confirmed this general clinical question/);
  fireEvent.click(approval);
  fireEvent.change(screen.getByLabelText('Study design filter'), { target: { value: 'combined' } });
  const button = screen.getByText('Search PubMed & PMC Open Access').closest('button')!;
  expect(button.disabled).toEqual(true);
  fireEvent.click(approval);
  fireEvent.click(button);
  expect(await screen.findByText('exercise [trial]')).toBeTruthy();
  expect(run).toHaveBeenCalledWith(
    'research-deep/deep-search',
    expect.objectContaining({ design: 'combined', noPatientData: true, confirmed: true }),
  );
  expect(run).toHaveBeenCalledTimes(1);
});
it('sends only an appointment identifier and reviewed fingerprint after explicit staff confirmation', async () => {
  const row = {
    id: 'slot',
    at: '2026-06-02T11:00Z',
    patient: 'Synthetic',
    phone: '+14165550199',
    hash: 'observed',
    dob: '1981-12-05',
  };
  const desk = { calls: [], accounts: [], more: false, reminders: { open: true, items: [row] } };
  apiPost
    .mockResolvedValueOnce({ data: desk })
    .mockResolvedValueOnce({ data: { state: 'requested' } })
    .mockResolvedValueOnce({
      data: { ...desk, reminders: { open: true, items: [{ ...row, state: 'requested' }] } },
    });
  render(
    <ReceptionRequests
      practiceId="clinic"
      clinicians={[{ id: 'doctor', name: 'Doctor' }]}
      onBook={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByText('Phone requests and billing follow-up'));
  fireEvent.click(screen.getByText('Load recent items'));
  fireEvent.click(await screen.findByText('Automated appointment calls'));
  fireEvent.click(screen.getByText('Review reminder'));
  expect(apiPost).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('Consent and number verified · call now'));
  await screen.findByText('Call requested · no response recorded');
  expect(apiPost.mock.calls[1]).toEqual([
    '/front-desk/reminder',
    {
      practiceId: 'clinic',
      clinicianId: 'doctor',
      appointment: 'slot',
      hash: 'observed',
      consentVerified: true,
    },
  ]);
  expect(screen.queryByText('Review reminder')).toBeNull();
});
it('shares operational counts with a separate opt-in', async () => {
  const clinic = { id: 'clinic', role: 'provider', name: 'Synthetic', country: 'US' };
  const huddle = {
    day: '2025-01-10',
    sharing: false,
    clinicians: 1,
    bookings: 2,
    overlaps: 3,
    unconfirmed: 1,
    overdue: 0,
    unsigned: 5,
    visits: 8,
  };
  apiPost
    .mockResolvedValueOnce({ data: { clinic, alerts: [] } })
    .mockResolvedValue({ data: { clinic, alerts: [], metrics: [], huddle } });
  render(<ClinicOutcomesPanel />);
  fireEvent.click(await screen.findByText('Review clinic outcomes'));
  fireEvent.click(await screen.findByLabelText(/Include my daily schedule/));
  await waitFor(() =>
    expect(apiPost).toHaveBeenLastCalledWith('/clinical/connected/clinic-outcomes/huddle-sharing', {
      practiceId: 'clinic',
      enabled: true,
    }),
  );
});
it('opens the selected visit from either the rejection screen or receipt check', async () => {
  const row = {
    patient: 'Synthetic',
    noteId: 'visit',
    patientId: 'chart',
    day: '2026-06-01',
    amount: 1000,
    paid: 0,
    flag: 'pending',
    stage: 'prepared',
    kind: 'claim',
    screen: [
      {
        channel: 'partner',
        code: 'X123A',
        percent: 20,
        low: 5,
        high: 45,
        total: 10,
        rejected: 2,
        amount: 1000,
      },
    ],
  };
  const billing = {
    practice: 'Practice',
    practiceId: 'clinic',
    items: [row],
    scheduled: [],
    more: false,
    partner: 'Synthetic Partner',
    provider: null,
    submitted: [],
    generated: [],
    paymentReminders: 0,
    feeBook: { version: null, periods: [] },
    staff: [],
  };
  run
    .mockResolvedValueOnce({ billing })
    .mockResolvedValueOnce({
      billing: {
        ...billing,
        reconciliation: {
          name: 'Synthetic EMR',
          offset: 0,
          total: 1,
          rows: [{ note: 'visit', filing: 'changed', destination: 'partner' }],
        },
      },
    });
  const open = vi.fn();
  render(<VisitAccounts onOpenNote={open} />);
  fireEvent.click(screen.getByText('Visit billing and reconciliation'));
  fireEvent.click(screen.getByText('Review visits'));
  expect(await screen.findByText('20%')).toBeTruthy();
  fireEvent.click(screen.getByText('Compare signed visits'));
  expect(await screen.findByText(/Synthetic EMR · Source or destination changed/)).toBeTruthy();
  expect(run).toHaveBeenLastCalledWith(
    'visit-accounts/board',
    expect.objectContaining({ reconcile: { offset: 0, practiceId: 'clinic' } }),
  );
  fireEvent.click(screen.getAllByText('Synthetic · 2026-06-01').at(-1)!);
  fireEvent.click(await screen.findByText('Open note'));
  expect(open).toHaveBeenCalledWith('visit');
});
