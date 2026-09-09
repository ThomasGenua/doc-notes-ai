// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';

/**
 * The follow-up tasks a note produced, on the note.
 *
 * The task screen is not in the pilot surface, so this is the only place a
 * pilot clinician sees them — which makes the failure path matter more than
 * usual: a list that renders empty because the read failed would say this
 * visit committed the clinic to nothing.
 */

const rpc = vi.fn();
vi.mock('@/lib/api/client', () => ({ api: { rpc: (...args: unknown[]) => rpc(...args) } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { NoteFollowUpTasks } = await import('./NoteFollowUpTasks');

function task(overrides: Record<string, unknown> = {}) {
  return {
    id: 'task-1',
    title: 'Refer to cardiology',
    proposal_fingerprint: 'fp-1',
    due_date: '2026-09-22',
    status: 'pending',
    source_changed: false,
    source_note_version: 3,
    source_quote: 'I will refer him to cardiology',
    ...overrides,
  };
}

beforeEach(() => {
  rpc.mockReset();
  vi.setSystemTime(new Date('2026-09-22T14:00:00Z'));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const mount = (epoch = 0) => render(<NoteFollowUpTasks noteId="note-1" epoch={epoch} />);

describe('NoteFollowUpTasks', () => {
  it('lists what the note produced, with the passage each came from', async () => {
    rpc.mockResolvedValue({ data: [task()], error: null });
    mount();
    await waitFor(() => expect(screen.getByText('Refer to cardiology')).toBeTruthy());
    expect(screen.getByText(/I will refer him to cardiology/)).toBeTruthy();
  });

  it('shows nothing at all when the note produced nothing', async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    const { container } = mount();
    await waitFor(() => expect(container.textContent).not.toMatch(/Loading/));
    expect(container.textContent).toBe('');
  });

  it('says the read failed rather than rendering an empty list', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'connection reset' } });
    mount();
    await waitFor(() => expect(screen.getByText(/could not be loaded/i)).toBeTruthy());
    expect(screen.getByText(/connection reset/)).toBeTruthy();
    expect(screen.getByText(/not an empty list/i)).toBeTruthy();
  });

  it('prints a due date on the day it was stored', async () => {
    rpc.mockResolvedValue({ data: [task({ due_date: '2026-09-30' })], error: null });
    mount();
    await waitFor(() => expect(screen.getByText(/September 30, 2026/)).toBeTruthy());
  });

  it('calls a task due today due today, not overdue', async () => {
    rpc.mockResolvedValue({ data: [task({ due_date: '2026-09-22' })], error: null });
    mount();
    await waitFor(() => expect(screen.getByText(/due today/)).toBeTruthy());
    expect(screen.queryByText(/overdue/)).toBeNull();
  });

  it('flags a task whose source note has changed, without changing the task', async () => {
    rpc.mockResolvedValue({ data: [task({ source_changed: true })], error: null });
    mount();
    await waitFor(() => expect(screen.getByText(/edited since this task was created/i)).toBeTruthy());
    // Reported, and nothing else: the status and the title are untouched.
    expect(screen.getByText('pending')).toBeTruthy();
    expect(screen.getByText('Refer to cardiology')).toBeTruthy();
    expect(screen.getByText(/The task is unchanged/i)).toBeTruthy();
  });

  it('records that the clinician checked, without touching the task', async () => {
    rpc.mockImplementation(async (name: string) => {
      if (name === 'reconcile_task_source') return { data: {}, error: null };
      return { data: [task({ source_changed: true })], error: null };
    });
    mount();
    await waitFor(() => expect(screen.getByRole('button', { name: /I have checked this/ })).toBeTruthy());

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /I have checked this/ }));
    });

    const call = rpc.mock.calls.find(([name]) => name === 'reconcile_task_source');
    expect(call?.[1]).toEqual({ p_task_id: 'task-1' });
  });

  it('says what a task does not mean', async () => {
    rpc.mockResolvedValue({ data: [task()], error: null });
    mount();
    await waitFor(() =>
      expect(screen.getByText(/did not place an order, send a referral/i)).toBeTruthy(),
    );
  });

  it('re-reads when the review dialog reports new tasks', async () => {
    rpc.mockResolvedValue({ data: [task()], error: null });
    const { rerender } = mount(0);
    await waitFor(() => expect(screen.getByText('Refer to cardiology')).toBeTruthy());
    const before = rpc.mock.calls.length;

    await act(async () => {
      rerender(<NoteFollowUpTasks noteId="note-1" epoch={1} />);
    });
    expect(rpc.mock.calls.length).toBeGreaterThan(before);
  });
});
