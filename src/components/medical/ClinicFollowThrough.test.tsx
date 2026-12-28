// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ClinicFinancePanel } from './ClinicFinancePanel';
import { SafetyInbox } from './SafetyInbox';
import { MorningChangeList } from './MorningChangeList';
import { formatClinicTime } from '@/lib/clinicTime';

const { run, apiPost } = vi.hoisted(() => ({ run: vi.fn(), apiPost: vi.fn() }));
vi.mock('@/lib/connectedWorkflows', () => ({ useWorkflowClient: () => ({ run, busy: false, error: '' }) }));
vi.mock('@/lib/api/client', () => ({ apiPost }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('prepares a private count first and never shows clinical details before expansion', async () => {
  const fact = {
    kind: 'prescription',
    state: 'dose',
    label: 'Synthetic therapy',
    date: new Date().toISOString(),
    id: 'rx',
    hash: 'snapshot',
  };
  const item = {
    name: 'Synthetic visit',
    appointmentId: 'slot',
    patientId: 'chart',
    status: 'available',
    facts: [fact],
    scheduledAt: new Date().toISOString(),
  };
  apiPost
    .mockResolvedValueOnce({ data: { checkedAt: item.scheduledAt, items: [item] } })
    .mockResolvedValueOnce({
      data: { ...fact, appointmentId: 'slot', patientId: 'chart', text: 'Verified revision' },
    });
  render(<MorningChangeList />);
  await screen.findByText(/Visits with updates/);
  expect(screen.queryByText('Synthetic visit')).toBeNull();
  fireEvent.click(screen.getByText('Morning list: what changed?'));
  fireEvent.click(screen.getByText(/Dose or frequency change/));
  await screen.findByText('Verified revision');
  expect(apiPost).toHaveBeenLastCalledWith('/clinical/connected/morning-list/source', {
    appointmentId: 'slot',
    patientId: 'chart',
    kind: 'prescription',
    id: 'rx',
    hash: 'snapshot',
  });
  fireEvent.click(screen.getByText('Morning list: what changed?'));
  expect(screen.queryByText('Verified revision')).toBeNull();
});
it('filters the safety queue on the server and opens the matching chart without clearing its source', async () => {
  const onOpenPatient = vi.fn();
  const item = {
    id: 'test',
    patientId: 'chart',
    kind: 'abnormal',
    name: 'Synthetic visit',
    label: 'Synthetic test',
    day: '2026-04-08',
    overdue: false,
  };
  run
    .mockResolvedValueOnce({ checked: new Date().toISOString(), counts: { abnormal: 1 }, items: [item] })
    .mockResolvedValueOnce({ checked: new Date().toISOString(), counts: {}, items: [] });
  render(<SafetyInbox onOpenPatient={onOpenPatient} />);
  expect(run).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Clinical safety inbox'));
  fireEvent.click(await screen.findByText('Open chart'));
  expect(onOpenPatient).toHaveBeenCalledWith('chart');
  expect(run).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByLabelText('Overdue only'));
  await screen.findByText('No matching items in these GPTDoc records.');
  expect(run).toHaveBeenLastCalledWith('continuity/safety-inbox', {
    overdue: true,
    offset: 0,
    kind: undefined,
  });
  expect(screen.queryByText('Synthetic test')).toBeNull();
});
it('keeps financial consent independent of activity sharing and separates audit amounts', async () => {
  const month = formatClinicTime(new Date(), 'yyyy-MM');
  const own = {
    name: 'Synthetic owner',
    mine: true,
    sharing: false,
    claims: 2,
    drafts: 1,
    outstanding: 1,
    rejected: 0,
    conflicts: 0,
    billed: 5000,
    paid: 2500,
    balance: 2500,
    cases: 1,
    additional: 400,
  };
  const second = { ...own, name: 'Synthetic clinician', mine: false, sharing: true };
  run
    .mockResolvedValueOnce({ month, rows: [own, second] })
    .mockResolvedValueOnce({ month, rows: [{ ...own, sharing: true }, second] });
  render(<ClinicFinancePanel practiceId="clinic" />);
  fireEvent.click(screen.getByText('Review billing'));
  await screen.findByText('Synthetic clinician');
  expect(run).toHaveBeenCalledWith('clinic-outcomes/finance', {
    practiceId: 'clinic',
    month,
    share: undefined,
  });
  expect(screen.getByText('$100.00')).toBeTruthy();
  expect(screen.getByText('$8.00')).toBeTruthy();
  fireEvent.click(screen.getByLabelText(/Share my named billing/));
  await waitFor(() => expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true));
  expect(run).toHaveBeenLastCalledWith('clinic-outcomes/finance', {
    practiceId: 'clinic',
    month,
    share: true,
  });
  fireEvent.change(screen.getByLabelText('Billing by service month'), { target: { value: '2020-01' } });
  expect(screen.queryByText('Synthetic clinician')).toBeNull();
});
