// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';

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

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          order: async () => tasksResult,
        }),
      }),
      update: () => ({ eq: async () => ({ error: null }) }),
    }),
  },
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'phys-1' } }) }));
vi.mock('@/hooks/useAuditLog', () => ({ useAuditLog: () => ({ logAction: vi.fn() }) }));

const { TasksView } = await import('./TasksView');

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'task-1',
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
