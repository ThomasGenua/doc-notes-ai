// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent, act, within } from '@testing-library/react';

/**
 * The two things a task list must never do: claim there is nothing to do when
 * it does not know, and print a due date on the wrong day.
 *
 * Both were live. `fetchTasks` logged its error to the console and left the
 * list empty, and the empty state reads "No tasks. You're all caught up." — so
 * a clinician whose follow-ups failed to load was told they had none. And
 * `new Date('2026-09-10')` is UTC midnight, which is the evening of the 9th in
 * every Canadian timezone, so every due date rendered a day early and every
 * task due today rendered as overdue.
 */

let tasksResult: { data: unknown[] | null; error: { message: string } | null } = {
  data: [],
  error: null,
};

/** Every update this screen issues, and what the server said back. */
const updates: Array<Record<string, unknown>> = [];
let updateResults: Array<{ error: { message: string } | null }> = [];

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          order: async () => tasksResult,
        }),
      }),
      update: (values: Record<string, unknown>) => ({
        eq: async () => {
          updates.push(values);
          return updateResults[updates.length - 1] ?? { error: null };
        },
      }),
    }),
  },
}));

const toastError = vi.fn();
const toastSuccess = vi.fn();
vi.mock('sonner', () => ({
  toast: { error: (...a: unknown[]) => toastError(...a), success: (...a: unknown[]) => toastSuccess(...a) },
}));

// One user object, not a fresh literal per render. TasksView re-fetches
// whenever `user` changes identity, so a mock that returned a new object each
// render kept the list quietly re-fetching between assertions — and once a
// click added a synchronous update to that cycle, React reported it as an
// infinite update loop and the worker never finished.
const { USER } = vi.hoisted(() => ({ USER: { id: 'phys-1' } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: USER }) }));
vi.mock('@/hooks/useAuditLog', () => ({ useAuditLog: () => ({ logAction: vi.fn() }) }));

const lifecycle = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ api: { rpc: lifecycle } }));
const { TasksView } = await import('./TasksView');

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'task-1',
    closure_outcome: null,
    closure_note: null,
    patient_id: 'pat-1',
    patient_name: 'Ada Okoye',
    title: 'Refer to cardiology',
    description: null,
    task_type: 'referral',
    priority: 'medium',
    status: 'pending',
    due_date: '2026-09-22',
    completed_at: null,
    created_at: '2026-09-08T12:00:00Z',
    updated_at: '2026-09-08T12:00:00Z',
    source_note_id: null,
    source_note_version: null,
    origin: 'manual',
    ...overrides,
  };
}

beforeEach(() => {
  tasksResult = { data: [], error: null };
  updates.length = 0;
  updateResults = [];
  lifecycle.mockReset();
  lifecycle.mockResolvedValue({ data: {}, error: null });
  toastError.mockReset();
  toastSuccess.mockReset();
  // Pin "now" so due-today and overdue are decidable. 14:00 UTC is mid-morning
  // in Toronto, safely inside the same clinic day.
  vi.setSystemTime(new Date('2026-09-22T14:00:00Z'));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const mount = () => render(<TasksView onNewTask={vi.fn()} onSelectTask={vi.fn()} />);

describe('when the task list cannot be loaded', () => {
  it('says the load failed instead of "all caught up"', async () => {
    // The defect, exactly: an error that reached only the console, and a
    // clinician told their follow-ups were done.
    tasksResult = { data: null, error: { message: 'connection reset' } };
    mount();

    await waitFor(() => expect(screen.getByText(/could not be loaded/i)).toBeTruthy());
    expect(screen.queryByText(/all caught up/i)).toBeNull();
    expect(screen.queryByText(/^No tasks$/)).toBeNull();
  });

  it('shows the reason it failed', async () => {
    tasksResult = { data: null, error: { message: 'connection reset' } };
    mount();
    await waitFor(() => expect(screen.getByText(/connection reset/i)).toBeTruthy());
  });

  it('still says "all caught up" when the list is genuinely empty', async () => {
    // The reassurance is right when it is true. Removing it entirely would be
    // the wrong fix — the point is to tell the two states apart.
    tasksResult = { data: [], error: null };
    mount();
    await waitFor(() => expect(screen.getByText(/all caught up/i)).toBeTruthy());
    expect(screen.queryByText(/could not be loaded/i)).toBeNull();
  });
});

describe('the status filter', () => {
  const statusOptions = async () => {
    // jsdom lacks what Radix's select needs to open.
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    window.HTMLElement.prototype.hasPointerCapture = vi.fn();
    window.HTMLElement.prototype.releasePointerCapture = vi.fn();
    await screen.findByText('Refer to cardiology');
    fireEvent.click(screen.getAllByRole('combobox')[0]!);
    return (await screen.findAllByRole('option')).map((option) => option.textContent);
  };

  it('does not offer "In Progress", which nothing can set any more', async () => {
    // The status select is gone from the task form, the API refuses a direct
    // status change, and no lifecycle action starts a task: an option that can
    // only ever show an empty list.
    tasksResult = { data: [row()], error: null };
    mount();
    expect(await statusOptions()).toEqual(['All Status', 'Pending', 'Completed', 'Cancelled']);
  });

  it('still lists a row an older version left in progress, and counts it as pending', async () => {
    tasksResult = { data: [row({ status: 'in-progress', due_date: '2026-09-30' })], error: null };
    mount();
    await screen.findByText('Refer to cardiology');
    expect(screen.getByText(/1 pending/)).toBeTruthy();
  });
});

describe('due dates', () => {
  it('reads a due date sent as a timestamp at UTC midnight as the same day', async () => {
    // Until the server sends plain dates, a `date` column arrives this way.
    tasksResult = { data: [row({ due_date: '2026-09-30T00:00:00.000Z' })], error: null };
    mount();
    await waitFor(() => expect(screen.getByText(/September 30, 2026/)).toBeTruthy());
    expect(screen.queryByText(/overdue/i)).toBeNull();
  });

  it('prints the day that was stored, not the day before it', async () => {
    // `new Date('2026-09-30')` is 20:00 on the 29th in Toronto, and
    // format(...,'MMM d') on that prints "Sep 29".
    tasksResult = { data: [row({ due_date: '2026-09-30' })], error: null };
    mount();
    await waitFor(() => expect(screen.getByText(/September 30, 2026/)).toBeTruthy());
    expect(screen.queryByText(/September 29/)).toBeNull();
  });

  it('shows a task due today as due today, not as overdue', async () => {
    tasksResult = { data: [row({ due_date: '2026-09-22' })], error: null };
    mount();
    await waitFor(() => expect(screen.getByText('Today')).toBeTruthy());
    expect(screen.queryByText(/Overdue/)).toBeNull();
  });

  it('still reports a genuinely overdue task', async () => {
    tasksResult = { data: [row({ due_date: '2026-09-01' })], error: null };
    mount();
    await waitFor(() => expect(screen.getByText(/Overdue/)).toBeTruthy());
  });

  it('counts overdue tasks without counting today’s', async () => {
    tasksResult = {
      data: [
        row({ id: 'a', due_date: '2026-09-22' }),
        row({ id: 'b', due_date: '2026-09-01' }),
        row({ id: 'c', due_date: '2026-08-15' }),
      ],
      error: null,
    };
    mount();
    await waitFor(() => expect(screen.getByText(/3 pending, 2 overdue/)).toBeTruthy());
  });
});


describe('audited lifecycle controls', () => {
  it('asks for a reason and sends the exact token, never a direct update', async () => {
    tasksResult = { data: [row({ updated_at: '2026-09-08T12:00:00.123456+00:00' })], error: null };
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Complete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(lifecycle).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('radio', { name: /Reviewed, and nothing was needed/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(lifecycle).toHaveBeenCalledWith('act_on_follow_up_task', expect.objectContaining({
      p_action: 'complete', p_outcome: 'no-action-needed', p_expected_updated_at: '2026-09-08T12:00:00.123456+00:00',
    })));
    expect(updates).toEqual([]);
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
  it('reopens withdrawn tasks instead of completing them directly', async () => {
    tasksResult = { data: [row({ status: 'cancelled', closure_outcome: 'duplicate' })], error: null };
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Reopen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(lifecycle).toHaveBeenCalledWith('act_on_follow_up_task', expect.objectContaining({ p_action: 'reopen' })));
    expect(updates).toEqual([]);
  });
  it('retains the receipt for an uncertain retry and does not claim success', async () => {
    tasksResult = { data: [row({ status: 'completed' })], error: null };
    lifecycle.mockResolvedValue({ data: null, error: { message: 'Request failed' } });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Reopen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await screen.findByRole('alert');
    const key = lifecycle.mock.calls[0][1].p_idempotency_key;
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(lifecycle).toHaveBeenCalledTimes(2));
    expect(lifecycle.mock.calls[1][1].p_idempotency_key).toBe(key);
    expect(toastSuccess).not.toHaveBeenCalled();
  });
  it('reports concurrent changes and reloads instead of reversing them', async () => {
    tasksResult = { data: [row({ status: 'completed' })], error: null };
    lifecycle.mockResolvedValue({ data: null, error: { code: '40001', status: 409 } });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Reopen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/changed somewhere else/)));
    expect(toastSuccess).not.toHaveBeenCalled();
  });
});
