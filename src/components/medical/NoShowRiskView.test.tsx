// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';

/**
 * NoShowRiskView used to offer a "Remind" button whose handler did nothing but
 * fire `toast.success("Targeted reminder queued …")` — no API call, no queue,
 * no write. A clinician reading that believed a reminder was on its way when
 * nothing had been sent. The fake action is removed; this test pins that the
 * screen no longer offers it or claims anything was queued.
 */

const appointments: unknown[] = [
  {
    id: 'appt-1',
    patient_id: 'pat-1',
    patient_name: 'Test Patient',
    scheduled_at: new Date(Date.now() + 3 * 86400000).toISOString(),
    status: 'scheduled',
    appointment_type: 'new-patient',
    created_at: new Date().toISOString(),
  },
];

const buildQuery = () => {
  const result = { data: appointments, error: null };
  const q: Record<string, unknown> = {
    select: () => q,
    eq: () => q,
    gte: () => q,
    lte: () => q,
    lt: () => q,
    in: () => q,
    order: () => q,
    limit: () => q,
    then: (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve),
  };
  return q;
};

vi.mock('@/lib/api/client', () => ({
  api: { from: () => buildQuery() },
}));

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const { USER } = vi.hoisted(() => ({ USER: { id: 'phys-1' } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: USER }) }));

const { NoShowRiskView } = await import('./NoShowRiskView');

afterEach(() => cleanup());

describe('NoShowRiskView offers no fake reminder action', () => {
  it('renders the risk list without a Remind button or any queued claim', async () => {
    render(<NoShowRiskView />);

    await waitFor(() => expect(screen.getByText('Test Patient')).toBeTruthy());

    // The "Remind" button whose handler faked "queued" is gone entirely.
    expect(screen.queryByRole('button', { name: /remind/i })).toBeNull();
    // Nothing on the page may claim a reminder was queued.
    expect(screen.queryByText(/queued/i)).toBeNull();
  });
});
