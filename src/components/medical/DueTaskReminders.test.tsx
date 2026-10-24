// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), user: { id: 'alice' } as { id: string } | null }));
vi.mock('@/lib/api/client', () => ({ api: { rpc: mocks.rpc } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: mocks.user }) }));
import { DueTaskReminders } from './DueTaskReminders';
const task = { id: 't1', title: 'Synthetic follow-up', status: 'pending', due_date: '2026-09-01', updated_at: '2026-09-01T12:00:00.123456Z', patient_name: 'Synthetic patient', source_note_id: 'n1' };
const queue = { today: '2026-09-26', total: 1, rows: [task] };
beforeEach(() => { mocks.user = { id: 'alice' }; mocks.rpc.mockReset(); mocks.rpc.mockResolvedValue({ data: queue, error: null }); });
afterEach(cleanup);
describe('in-app task reminders', () => {
  it('renders no reminder data when signed out', () => {
    mocks.user = null;
    render(<DueTaskReminders onOpenNote={vi.fn()} />);
    expect(screen.queryByRole('region')).toBeNull();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('uses the server day to snooze without changing the clinical due date', async () => {
    render(<DueTaskReminders onOpenNote={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Snooze until tomorrow' }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith('set_task_reminder', expect.objectContaining({
      p_task_id: 't1', p_action: 'snooze', p_until: '2026-09-27', p_expected_updated_at: task.updated_at,
    })));
    const body = mocks.rpc.mock.calls.find(call => call[0] === 'set_task_reminder')![1];
    expect(body).not.toHaveProperty('p_due_date');
    expect(body).not.toHaveProperty('status');
  });
  it('does not present a failed read as an empty queue', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'offline' } });
    render(<DueTaskReminders onOpenNote={vi.fn()} />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/do not assume the queue is empty/);
    expect(screen.queryByText('0 reminders need attention.')).toBeNull();
  });
  it('hides another signed-in account’s old queue immediately', async () => {
    const view = render(<DueTaskReminders onOpenNote={vi.fn()} />);
    await screen.findByText('Synthetic patient · 2026-09-01');
    mocks.user = { id: 'bob' };
    mocks.rpc.mockImplementation(() => new Promise(() => {}));
    view.rerender(<DueTaskReminders onOpenNote={vi.fn()} />);
    expect(screen.queryByText('Synthetic patient · 2026-09-01')).toBeNull();
  });
  describe('when the reminder was changed elsewhere', () => {
    const changed = { message: 'task changed', code: '40001' };
    const fresh = { ...task, updated_at: '2026-09-26T09:00:00.654321Z' };

    it('reloads the queue at once and says why, instead of refusing every retry with the old version', async () => {
      render(<DueTaskReminders onOpenNote={vi.fn()} />);
      await screen.findByText('Synthetic patient · 2026-09-01');

      // Somebody else moved the task; the next read carries its new version.
      mocks.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
        if (name === 'set_task_reminder') {
          return args.p_expected_updated_at === fresh.updated_at
            ? { data: {}, error: null }
            : { data: null, error: changed };
        }
        return { data: { ...queue, rows: [fresh] }, error: null };
      });

      fireEvent.click(screen.getByRole('button', { name: 'Acknowledge for today' }));
      await screen.findByText('This reminder was changed elsewhere. The list has been refreshed.');
      // Not the generic failure, and not a queue that claims to be empty.
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByText('1 reminders need attention.')).toBeTruthy();
      const reads = mocks.rpc.mock.calls.filter((call) => call[0] === 'due_task_reminders').length;
      expect(reads).toBeGreaterThanOrEqual(2);

      // The retry now carries the version that was just read, and lands.
      fireEvent.click(screen.getByRole('button', { name: 'Acknowledge for today' }));
      await waitFor(() => {
        const sent = mocks.rpc.mock.calls.filter((call) => call[0] === 'set_task_reminder');
        expect(sent).toHaveLength(2);
        expect(sent[1]![1]).toMatchObject({ p_expected_updated_at: fresh.updated_at });
      });
      await waitFor(() =>
        expect(screen.queryByText('This reminder was changed elsewhere. The list has been refreshed.')).toBeNull(),
      );
    });

    it('treats a reminder that is no longer in a state to be acknowledged the same way', async () => {
      render(<DueTaskReminders onOpenNote={vi.fn()} />);
      await screen.findByText('Synthetic patient · 2026-09-01');
      mocks.rpc.mockImplementation(async (name: string) =>
        name === 'set_task_reminder'
          ? { data: null, error: { message: 'closed', code: '55000' } }
          : { data: { ...queue, total: 0, rows: [] }, error: null },
      );
      fireEvent.click(screen.getByRole('button', { name: 'Snooze until tomorrow' }));
      await screen.findByText('This reminder was changed elsewhere. The list has been refreshed.');
      expect(screen.queryByText('Synthetic patient · 2026-09-01')).toBeNull();
    });

    it('still reports any other failure as a failure', async () => {
      render(<DueTaskReminders onOpenNote={vi.fn()} />);
      await screen.findByText('Synthetic patient · 2026-09-01');
      mocks.rpc.mockImplementation(async (name: string) =>
        name === 'set_task_reminder'
          ? { data: null, error: { message: 'offline', code: '08006' } }
          : { data: queue, error: null },
      );
      fireEvent.click(screen.getByRole('button', { name: 'Acknowledge for today' }));
      expect((await screen.findByRole('alert')).textContent).toMatch(/do not assume the queue is empty/);
      expect(screen.queryByText('This reminder was changed elsewhere. The list has been refreshed.')).toBeNull();
    });
  });

  it('warns when only part of the reminder queue is loaded', async () => {
    mocks.rpc.mockResolvedValue({ data: { ...queue, total: 30 }, error: null });
    render(<DueTaskReminders onOpenNote={vi.fn()} />);
    await screen.findByText('This queue is incomplete. More tasks remain to be checked.');
    expect(screen.getByRole('button', { name: 'Load more commitments' })).toBeTruthy();
  });
});
