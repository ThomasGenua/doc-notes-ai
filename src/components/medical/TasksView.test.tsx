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

describe('due dates', () => {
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

/**
 * Closing a task from this screen, which has no vocabulary for why.
 *
 * The note's own follow-up list asks what closing a reminder means and keeps
 * a history; this screen does neither, and is not in the pilot surface. What
 * it must not do is leave the two records contradicting each other — a
 * reopened task still carrying "carried out elsewhere", or a completed one
 * carrying "no longer indicated". tasks_closure_outcome_check refuses those
 * outright, so the clearing below is what keeps these buttons working at all.
 *
 * Each row carries two Radix checkboxes: the first selects it for a batch,
 * the second is the quick complete/reopen toggle. They are found INSIDE the
 * row, by role and position — the header has a select-all checkbox before
 * them, and "the first button with an icon" is a Select trigger, which opening
 * in jsdom hangs the worker.
 */
describe('closing and reopening from the task screen', () => {
  const rowBoxes = () => {
    const card = screen.getByText('Refer to cardiology').closest('.cursor-pointer') as HTMLElement;
    return within(card).getAllByRole('checkbox');
  };
  const selectBox = () => rowBoxes()[0]!;
  const toggleBox = () => rowBoxes()[1]!;

  it('clears the closure reason when a task is reopened', async () => {
    tasksResult = {
      data: [
        row({ status: 'completed', closure_outcome: 'actioned-elsewhere', closure_note: 'Faxed.' }),
      ],
      error: null,
    };
    mount();
    await waitFor(() => expect(screen.getByText('Refer to cardiology')).toBeTruthy());

    await act(async () => {
      fireEvent.click(toggleBox());
    });

    expect(updates[0]).toMatchObject({
      status: 'pending',
      completed_at: null,
      closure_outcome: null,
      closure_note: null,
    });
  });

  it('clears the closure reason when a task is completed here, too', async () => {
    // A withdrawal reason on a completed row is a contradiction the constraint
    // refuses; without the clearing, this click would fail outright.
    tasksResult = {
      data: [row({ status: 'cancelled', closure_outcome: 'duplicate' })],
      error: null,
    };
    mount();
    await waitFor(() => expect(screen.getByText('Refer to cardiology')).toBeTruthy());

    await act(async () => {
      fireEvent.click(toggleBox());
    });

    expect(updates[0]).toMatchObject({ status: 'completed', closure_outcome: null, closure_note: null });
    expect(typeof updates[0]!.completed_at).toBe('string');
  });

  it('does not claim a batch was completed when some of it was refused', async () => {
    // It reported "N task(s) marked complete" whatever came back, so a refused
    // write left a clinician believing work was closed that was still open.
    tasksResult = { data: [row()], error: null };
    updateResults = [{ error: { message: 'permission denied' } }];
    mount();
    await waitFor(() => expect(screen.getByText('Refer to cardiology')).toBeTruthy());

    await act(async () => {
      fireEvent.click(selectBox());
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Complete \(1\)/ }));
    });

    await waitFor(() => expect(updates.length).toBe(1));
    expect(updates[0]).toMatchObject({ status: 'completed', closure_outcome: null });
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(String(toastError.mock.calls[0]![0])).toMatch(/0 of 1 task\(s\) marked complete/);
    expect(String(toastError.mock.calls[0]![0])).toMatch(/still open/);
  });

  it('still reports a clean batch as complete', async () => {
    tasksResult = { data: [row()], error: null };
    mount();
    await waitFor(() => expect(screen.getByText('Refer to cardiology')).toBeTruthy());

    await act(async () => {
      fireEvent.click(selectBox());
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Complete \(1\)/ }));
    });

    await waitFor(() => expect(toastSuccess).toHaveBeenCalledTimes(1));
    expect(toastError).not.toHaveBeenCalled();
  });
});
