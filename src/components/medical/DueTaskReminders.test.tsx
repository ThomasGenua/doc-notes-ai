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
  it('warns when only part of the reminder queue is loaded', async () => {
    mocks.rpc.mockResolvedValue({ data: { ...queue, total: 30 }, error: null });
    render(<DueTaskReminders onOpenNote={vi.fn()} />);
    await screen.findByText('This queue is incomplete. More tasks remain to be checked.');
    expect(screen.getByRole('button', { name: 'Load more commitments' })).toBeTruthy();
  });
});
