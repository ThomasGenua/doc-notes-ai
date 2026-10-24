// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

/**
 * A new task cannot be created already overdue: the database refuses a past
 * due date on insert (today is allowed), so the form says so up front and stops
 * offering days that have gone.
 */

const inserts: Array<Record<string, unknown>> = [];
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({
      insert: (values: Record<string, unknown>) => {
        inserts.push(values);
        return { select: () => ({ single: async () => ({ data: { id: 't1' }, error: null }) }) };
      },
    }),
  },
}));
const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: toastError, success: vi.fn() } }));
const { USER } = vi.hoisted(() => ({ USER: { id: 'phys-1' } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: USER }) }));
const { AUDIT } = vi.hoisted(() => ({ AUDIT: { logAction: async () => undefined } }));
vi.mock('@/hooks/useAuditLog', () => ({ useAuditLog: () => AUDIT }));
vi.mock('./TaskLifecycleControls', () => ({ TaskLifecycleControls: () => null }));

const { TaskFormView } = await import('./TaskFormView');

const dueInput = (container: HTMLElement) => container.querySelector('input[type="date"]') as HTMLInputElement;

beforeEach(() => {
  inserts.length = 0;
  toastError.mockReset();
  // 03:00 UTC on the 30th is still the evening of the 29th in Toronto.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-09-30T03:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function fill(container: HTMLElement, due: string) {
  fireEvent.change(screen.getByPlaceholderText('Enter task title'), { target: { value: 'Call the lab' } });
  if (due) fireEvent.change(dueInput(container), { target: { value: due } });
  fireEvent.click(screen.getByRole('button', { name: /Create Task/ }));
}

describe('a new task', () => {
  it("offers no day before the clinic's today", () => {
    const { container } = render(<TaskFormView task={null} patients={[]} onBack={vi.fn()} isNew />);
    expect(dueInput(container).min).toBe('2026-09-29');
  });

  it('is not saved with a due date that has passed', async () => {
    const { container } = render(<TaskFormView task={null} patients={[]} onBack={vi.fn()} isNew />);
    fill(container, '2026-09-28');
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('That due date has already passed'));
    expect(inserts).toEqual([]);
  });

  it('is saved when it is due today, later, or has no date', async () => {
    for (const due of ['2026-09-29', '2026-10-15', '']) {
      const onBack = vi.fn();
      const { container, unmount } = render(<TaskFormView task={null} patients={[]} onBack={onBack} isNew />);
      fill(container, due);
      await waitFor(() => expect(onBack).toHaveBeenCalled());
      unmount();
    }
    expect(inserts.map((row) => row.due_date)).toEqual(['2026-09-29', '2026-10-15', null]);
  });
});
