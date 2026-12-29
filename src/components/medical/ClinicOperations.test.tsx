// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Questionnaire } from './Postvisit';
import { ContactLog } from './DeliveryReview';
import { OhipDeposits } from './OhipDeposits';
import { VisitChecks } from './VisitChecks';
import type { ClinicBilling } from '@/lib/api/database.types';

const run = vi.hoisted(() => vi.fn());
vi.mock('@/lib/connectedWorkflows', () => ({
  useWorkflowClient: () => ({ run, busy: false, invalidate: vi.fn() }),
}));
afterEach(() => {
  cleanup();
  run.mockReset();
});

it('rechecks approval after a wording change and sends only a reviewed questionnaire', async () => {
  run
    .mockResolvedValueOnce({
      patient: { first_name: 'Synthetic', last_name: 'Test', date_of_birth: '1980-01-01' },
      accounts: [{ id: 'id', email: 'synthetic@example.invalid' }],
      subject: 'Test',
      footer: 'Footer',
      snapshot: 'one',
    })
    .mockResolvedValueOnce({ saved: true });
  render(<Questionnaire patientId="p" noteId="n" />);
  fireEvent.click(screen.getByText('Schedule questionnaire'));
  const approved = await screen.findByRole('checkbox');
  fireEvent.click(approved);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Updated questions' } });
  const submit = screen.getByText('Approve and schedule') as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  fireEvent.click(approved);
  fireEvent.click(submit);
  expect(await screen.findByText('Scheduled · track in clinical inbox')).toBeTruthy();
  expect(run).toHaveBeenLastCalledWith('postvisit/approve', {
    patientId: 'p',
    noteId: 'n',
    snapshot: 'one',
    questions: 'Updated questions',
    delay: 1,
    wait: 3,
    confirmed: true,
  });
});

it('keeps CSV rows in memory across postings and requires confirmation per deposit', async () => {
  const reports = [100, 450].map((amount, i) => ({
    key: 'key' + i,
    reference: 'report' + i,
    amount,
    count: 1,
    day: '2026-04-01',
  }));
  const data = {
    today: '2026-04-20',
    statement: { scope: 'site', posted: [], truncated: false },
    totals: { actual: 0, expected: 0, differences: 0 },
    reports,
    history: [],
  };
  run
    .mockResolvedValueOnce(data)
    .mockResolvedValueOnce({ saved: true })
    .mockResolvedValueOnce({ ...data, reports: reports.slice(1) });
  render(<OhipDeposits />);
  fireEvent.click(screen.getByText('Bank deposits across all dates'));
  fireEvent.click(await screen.findByText('Match bank deposits'));
  fireEvent.change(screen.getByLabelText('Import CSV'), {
    target: {
      files: [
        { size: 90, text: async () => 'date,reference,amount\n2026-04-02,B1,1.00\n2026-04-03,B2,4.50' },
      ],
    },
  });
  const matches = await screen.findAllByText(/Review · 1/);
  expect(matches.length).toBe(2);
  fireEvent.click(matches[0]);
  expect(run).toHaveBeenCalledTimes(1);
  const post = screen.getByText('Record deposit') as HTMLButtonElement;
  expect(post.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('I checked the bank statement and report totals.'));
  fireEvent.click(post);
  await waitFor(() => expect(run).toHaveBeenCalledTimes(3));
  expect(run).toHaveBeenNthCalledWith(2, 'ohip/deposit', {
    confirmed: true,
    reports: ['key0'],
    actual: 100,
    reference: 'B1',
    day: '2026-04-02',
    reason: undefined,
  });
  expect(await screen.findByText(/B2/)).toBeTruthy();
  expect(screen.queryByText(/B1/)).toBeNull();
  expect((screen.getByText('Record deposit') as HTMLButtonElement).disabled).toBe(true);
});

it('checks only authorized submitted partner requests and keeps rejected ones for manual correction', async () => {
  const board = {
    partner: 'HYPE fixture',
    statusUpdates: true,
    items: ['submitted', 'rejected'].map((stage, i) => ({
      kind: 'claim',
      patient: 'Synthetic' + i,
      accountId: 'a' + i,
      noteId: 'n' + i,
      day: '2026-04-01',
      revision: 1,
      stage,
    })),
  } as ClinicBilling;
  const check = vi.fn();
  run.mockResolvedValue({ saved: true });
  render(
    <VisitChecks
      board={board}
      flags={{} as Parameters<typeof VisitChecks>[0]['flags']}
      dollars={String}
      check={check}
      open={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByText(/Partner claims/));
  fireEvent.click(screen.getByLabelText(/Synthetic0/));
  expect(screen.queryByLabelText(/Synthetic1/)).toBeNull();
  fireEvent.click(screen.getByText(/Check for a signed update/));
  await waitFor(() => expect(check).toHaveBeenCalledWith(0));
  expect(run).toHaveBeenCalledTimes(1);
  expect(run).toHaveBeenCalledWith('visit-accounts/receipt-status', {
    id: 'a0',
    revision: 1,
    confirmed: true,
  });
});

it('distinguishes accepted texts from delivered texts', async () => {
  run.mockResolvedValue({
    items: [
      {
        name: 'Synthetic',
        at: '2026-04-01T16:00:00Z',
        kind: 'opening',
        channel: 'sms',
        state: 'accepted',
        delivery: 'unverified',
      },
    ],
  });
  render(<ContactLog />);
  fireEvent.click(screen.getByText(/Email and SMS delivery/));
  fireEvent.click(screen.getByText('Refresh'));
  expect(await screen.findByText('Unverified')).toBeTruthy();
  expect(screen.queryByText('Delivered')).toBeNull();
});

const failure = {
  id: 'f1',
  patientId: 'p',
  name: 'Synthetic',
  channel: 'email',
  kind: 'visit-reminder',
  state: 'accepted',
  at: '2026-06-01T12:00:00Z',
  delivery: 'bounced',
  revision: 0,
  decision: null,
  due: '2026-06-01',
  snapshot: 'reviewed-source',
  overdue: true,
  history: [],
};
const deliveryPage = {
  items: [failure],
  today: '2026-06-10',
  latest: '2026-07-10',
  pending: 1,
  overdue: 1,
  offset: 0,
  total: 1,
  more: false,
};
it('requires a fresh confirmation after a retry date changes and never sends a message', async () => {
  run
    .mockResolvedValueOnce(deliveryPage)
    .mockResolvedValueOnce({ saved: true })
    .mockResolvedValueOnce({ ...deliveryPage, items: [], total: 0 });
  render(<ContactLog />);
  fireEvent.click(screen.getByText('Email and SMS delivery'));
  fireEvent.click(screen.getByText('Needs follow-up'));
  fireEvent.click(await screen.findByText('Review delivery'));
  expect(run).toHaveBeenCalledWith('postvisit/delivery', { filter: 'open', offset: 0 });
  const save = screen.getByText('Save review') as HTMLButtonElement;
  const change = screen.getByRole('combobox');
  fireEvent.change(change, { target: { value: 'retry' } });
  const date = screen.getByLabelText('Next attempt');
  const verified = screen.getByRole('checkbox');
  fireEvent.click(verified);
  expect(save.disabled).toBe(true);
  fireEvent.change(date, { target: { value: '2026-06-12' } });
  expect((verified as HTMLInputElement).checked).toBe(false);
  fireEvent.click(verified);
  fireEvent.click(save);
  expect(await screen.findByText('Saved')).toBeTruthy();
  expect(run).toHaveBeenNthCalledWith(2, 'postvisit/delivery-review', {
    id: 'f1',
    patientId: 'p',
    snapshot: 'reviewed-source',
    decision: 'retry',
    due: '2026-06-12',
    confirmed: true,
  });
  expect(run).toHaveBeenLastCalledWith('postvisit/delivery', { filter: 'open', offset: 0 });
  expect(screen.queryByText('Synthetic')).toBeNull();
});
it('opens the exact failed attempt from the safety inbox and refreshes on review', async () => {
  const { SafetyDelivery } = await import('./DeliveryReview');
  const refresh = vi.fn();
  run.mockResolvedValueOnce(deliveryPage).mockResolvedValueOnce({ saved: true });
  render(<SafetyDelivery id="f1" refresh={refresh} />);
  fireEvent.click(screen.getByText('Review delivery'));
  fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'reached' } });
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByText('Save review'));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(run).toHaveBeenNthCalledWith(1, 'postvisit/delivery', { attemptId: 'f1' });
  expect(run).toHaveBeenLastCalledWith('postvisit/delivery-review', {
    id: 'f1',
    patientId: 'p',
    snapshot: 'reviewed-source',
    decision: 'reached',
    confirmed: true,
  });
});
it('never offers follow-up on a suppressed message and clears the log on close', async () => {
  run.mockResolvedValueOnce({
    ...deliveryPage,
    items: [{ ...failure, delivery: 'suppressed', state: 'suppressed', due: null, overdue: false }],
  });
  render(<ContactLog />);
  fireEvent.click(screen.getByText('Email and SMS delivery'));
  fireEvent.click(screen.getByText('Refresh'));
  expect(await screen.findByText('Suppressed')).toBeTruthy();
  expect(screen.queryByText('Review delivery')).toBeNull();
  fireEvent.click(screen.getByText('Email and SMS delivery'));
  expect(screen.queryByText('Synthetic')).toBeNull();
});

it('loads a manual bank row without selecting reports or retaining a prior confirmation', async () => {
  const data = {
    today: '2026-04-20',
    totals: { actual: 0, expected: 0, differences: 0 },
    statement: {
      scope: 'first',
      posted: [{ reference: 'OLD', day: '2026-04-02', actual: 200 }],
      truncated: false,
    },
    history: [],
    reports: [{ key: 'k', reference: 'report', amount: 100, count: 1, day: '2026-04-01' }],
  };
  run
    .mockResolvedValueOnce(data)
    .mockResolvedValueOnce({ ...data, statement: { ...data.statement, scope: 'second' } });
  render(<OhipDeposits />);
  fireEvent.click(screen.getByText('Bank deposits across all dates'));
  fireEvent.click(await screen.findByText('Match bank deposits'));
  fireEvent.change(screen.getByLabelText('Import CSV'), {
    target: {
      files: [
        {
          size: 90,
          text: async () =>
            'date,reference,amount\n2026-04-02,old,1\n2026-04-02,new,1\n2026-04-02,other,-4.50',
        },
      ],
    },
  });
  fireEvent.click(await screen.findByText('Review · 1'));
  expect(screen.getByText(/Reference conflict · Deposited/)).toBeTruthy();
  const ack = screen.getByLabelText('I checked the bank statement and report totals.') as HTMLInputElement;
  fireEvent.click(ack);
  expect((screen.getByText('Record deposit') as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(screen.getByText('Use bank row'));
  expect((screen.getByLabelText('Deposit reference') as HTMLInputElement).value).toBe('other');
  expect((screen.getByLabelText('Bank amount in CAD cents') as HTMLInputElement).value).toBe('-450');
  expect(ack.checked).toBe(false);
  expect(
    screen.getAllByRole('checkbox', { hidden: true }).every((node) => !(node as HTMLInputElement).checked),
  ).toBe(true);
  expect(run).toHaveBeenCalledTimes(1);
  expect(run).toHaveBeenCalledWith('ohip/deposits', { offset: 0, statement: true });
  fireEvent.click(screen.getByText('Refresh'));
  await waitFor(() => expect(run).toHaveBeenCalledTimes(2));
  expect(await screen.findByText('Match bank deposits')).toBeTruthy();
  expect(screen.queryByText('Use bank row')).toBeNull();
});
