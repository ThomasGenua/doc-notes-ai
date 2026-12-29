// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ContactLog } from './DeliveryReview';
import { DeskContacts } from './DeskContacts';
import { PartnerReceipts } from './PartnerReceipts';
import { WeeklyPractice } from './WeeklyPractice';
import { RecoveryPriorities } from './RecoveryPriorities';
import type { ClinicBilling } from '@/lib/api/database.types';

const { run, post } = vi.hoisted(() => ({ run: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/connectedWorkflows', () => ({
  useWorkflowClient: () => ({ run, busy: false, error: '', setError: vi.fn() }),
}));
vi.mock('@/lib/api/client', () => ({ apiPost: post }));
afterEach(() => {
  cleanup();
  run.mockReset();
  post.mockReset();
});
const change = (field: string, value: string) =>
  fireEvent.change(screen.getByLabelText(field), { target: { value } });
const deskRow = {
  id: 'id',
  name: 'Synthetic',
  phone: '5550100',
  channel: 'sms',
  at: '2026-04-02T15:00:00Z',
  due: '2026-04-04',
  overdue: true,
  snapshot: 's',
  backup: true,
};
const clinics = [
  { name: 'Clinician A', id: 'a' },
  { name: 'Clinician B', id: 'b' },
];

it('limits a text handoff to its clinic and resets consent when the backup changes', async () => {
  run
    .mockResolvedValueOnce({
      items: [
        {
          ...deskRow,
          patientId: 'p',
          kind: 'visit',
          delivery: 'failed',
          history: [],
          sourcePractice: 'site',
        },
      ],
      today: '2026-04-05',
      latest: '2026-05-05',
      staff: ['one', 'two', 'three'].map((name, i) => ({
        practiceId: i === 2 ? 'elsewhere' : 'site',
        token: name,
        practice: 'Clinic',
        name,
      })),
    })
    .mockResolvedValueOnce({ saved: true })
    .mockResolvedValueOnce({ items: [] });
  render(<ContactLog />);
  fireEvent.click(screen.getByText('Email and SMS delivery'));
  fireEvent.click(screen.getByText('Needs follow-up'));
  fireEvent.click(await screen.findByText('Review delivery'));
  change('Outcome', 'retry');
  change('Next attempt', '2026-04-06');
  change('Assigned to', 'one');
  expect(screen.queryByText('Clinic · three')).toBeNull();
  const backup = screen.getByLabelText('Backup staff');
  expect(within(backup).queryByText('one')).toBeNull();
  fireEvent.click(screen.getByRole('checkbox'));
  change('Backup staff', 'two');
  expect((screen.getByText('Save review') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByText('Save review'));
  await waitFor(() =>
    expect(run).toHaveBeenCalledWith('postvisit/delivery-review', {
      id: 'id',
      patientId: 'p',
      decision: 'retry',
      due: '2026-04-06',
      confirmed: true,
      snapshot: 's',
      assignment: { practiceId: 'site', primary: 'one', backup: 'two' },
    }),
  );
});

it('submits only the selected outcome and drops a stale assignment after refusal', async () => {
  post
    .mockResolvedValueOnce({ data: { items: [deskRow], offset: 0, more: false } })
    .mockResolvedValueOnce({ error: { status: 409 } });
  render(<DeskContacts practiceId="site" clinicians={clinics} />);
  fireEvent.click(screen.getByText('Assigned contacts'));
  expect(await screen.findByText('Backup staff')).toBeTruthy();
  change('Outcome', 'reached');
  fireEvent.click(screen.getByRole('checkbox'));
  change('Outcome', 'no_answer');
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByText('Report to clinician'));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(post).toHaveBeenLastCalledWith('/front-desk/delivery/report', {
    practiceId: 'site',
    clinicianId: 'a',
    id: 'id',
    snapshot: 's',
    outcome: 'no_answer',
    confirmed: true,
  });
  expect(screen.queryByText('Synthetic')).toBeNull();
});

it('discards a delayed contact page after switching clinicians', async () => {
  let finish!: (data: unknown) => void;
  post
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce({ data: { items: [], offset: 0, more: false } });
  render(<DeskContacts practiceId="site" clinicians={clinics} />);
  fireEvent.click(screen.getByText('Assigned contacts'));
  change('Clinician', 'b');
  expect(await screen.findByText('No matching items')).toBeTruthy();
  finish({ data: { items: [deskRow] } });
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
  expect(screen.queryByText('Synthetic')).toBeNull();
});

it('does not fetch a new page of patient details after reception closes a pending report', async () => {
  let finish!: (data: unknown) => void;
  const pending = new Promise((resolve) => {
    finish = resolve;
  });
  post
    .mockResolvedValueOnce({ data: { items: [deskRow], offset: 0, more: false } })
    .mockReturnValueOnce(pending);
  render(<DeskContacts practiceId="site" clinicians={clinics} />);
  fireEvent.click(screen.getByText('Assigned contacts'));
  await screen.findByText('Synthetic');
  change('Outcome', 'reached');
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByText('Report to clinician'));
  fireEvent.click(screen.getByText('Assigned contacts'));
  await act(async () => {
    finish({ data: { saved: true } });
    await pending;
  });
  expect(post).toHaveBeenCalledTimes(2);
  expect(screen.queryByText('Synthetic')).toBeNull();
});

it('clears a signed preview on edits, confirms only reviewed changes and refreshes the board', async () => {
  const refresh = vi.fn();
  const first = 'a'.repeat(64),
    second = 'b'.repeat(64);
  const preview = {
    snapshot: 'review',
    changes: 1,
    delta: -200,
    items: [
      {
        id: 'x',
        patient: 'Synthetic',
        reference: 'test',
        day: '2026-01-01',
        revision: 1,
        stage: 'paid',
        incoming: 'adjusted',
        paid: 3000,
        balance: 2800,
        incomingRevision: 2,
      },
    ],
  };
  run.mockResolvedValueOnce(preview).mockResolvedValueOnce(preview).mockResolvedValueOnce({ saved: true });
  render(<PartnerReceipts practiceId="site" partner="Fixture" refresh={refresh} dollars={String} />);
  fireEvent.click(screen.getByText(/Reconcile signed receipts/));
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: first } });
  fireEvent.click(screen.getByText(/Verify receipts/));
  expect(await screen.findByText(/Net payment change/)).toBeTruthy();
  expect((screen.getByText(/Record verified receipts/) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.change(input, { target: { value: second } });
  expect(screen.queryByText(/Record verified receipts/)).toBeNull();
  fireEvent.click(screen.getByText(/Verify receipts/));
  fireEvent.click(await screen.findByRole('checkbox'));
  fireEvent.click(screen.getByText(/Record verified receipts/));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(run).toHaveBeenLastCalledWith('visit-accounts/receipt-batch', {
    practiceId: 'site',
    receipts: [second],
    approval: { snapshot: 'review', confirmed: true },
  });
  expect((input as HTMLTextAreaElement).value).toBe('');
});

it('shows missing timing as unknown and omits Ontario amounts outside Ontario', () => {
  const week = {
    from: '2026-04-01',
    through: '2026-04-07',
    signed: 4,
    assisted: 3,
    timed: 0,
    reviewMinutes: null,
    outstanding: 1,
    unbilled: null,
  };
  render(
    <WeeklyPractice
      weeks={[
        week,
        { ...week, from: '2026-04-08', through: '2026-04-14', signed: 7, timed: 1, reviewMinutes: 0 },
      ]}
    />,
  );
  fireEvent.click(screen.getByText('My last two complete weeks'));
  expect(screen.queryByText('Signed without billing decision')).toBeNull();
  expect(screen.getByText('+3')).toBeTruthy();
  expect(screen.getAllByText('—')).toHaveLength(2);
});
it('sorts outstanding work and opens the exact visit after filtering', () => {
  const board = {
    items: ['First', 'Second'].map((patient, i) => ({
      patient,
      noteId: patient,
      flag: 'rejected',
      localRevision: 'rev',
      local: 'rejected',
      amount: i ? 5000 : 2000,
      paid: 0,
      daysLeft: i ? 15 : 2,
      assignedTo: i ? 'desk' : null,
    })),
  } as ClinicBilling;
  const open = vi.fn();
  render(<RecoveryPriorities board={board} open={open} dollars={String} />);
  fireEvent.click(screen.getByText(/Recovery priorities/));
  expect(screen.getAllByRole('button')[0].textContent).toMatch(/Second/);
  change('Sort by', 'deadline');
  expect(screen.getAllByRole('button')[0].textContent).toMatch(/First/);
  fireEvent.click(screen.getByText('Unassigned only'));
  expect(screen.queryByText(/Second/)).toBeNull();
  fireEvent.click(screen.getByText(/First/));
  expect(open).toHaveBeenCalledWith('First');
});
