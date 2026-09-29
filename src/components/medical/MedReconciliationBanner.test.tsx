// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

/**
 * The banner's only action is a way into the reconciliation screen, which the
 * pilot does not ship. "Reconcile now" used to open a page saying the screen
 * is unavailable — the dead end this guards.
 */
let shipped = false;
let reconciledRows: Array<{ reconciled_at: string }> = [];
const queries = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      queries(table);
      const chain: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'gte', 'order']) chain[method] = () => chain;
      chain.limit = async () => ({ data: reconciledRows, error: null });
      return chain;
    },
  },
}));
vi.mock('@/lib/viewReadiness', () => ({ isViewEnabled: (key: string) => key === 'med-reconciliation' && shipped }));

const { MedReconciliationBanner } = await import('./MedReconciliationBanner');

beforeEach(() => { shipped = false; reconciledRows = []; queries.mockReset(); });
afterEach(() => cleanup());

describe('MedReconciliationBanner', () => {
  it('renders nothing, and reads nothing, while the reconciliation screen is not part of the pilot', async () => {
    const onNavigate = vi.fn();
    const { container } = render(<MedReconciliationBanner patientId="pat-1" onNavigate={onNavigate} />);
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(container.textContent).toBe('');
    expect(screen.queryByRole('button', { name: /reconcile now/i })).toBeNull();
    expect(queries).not.toHaveBeenCalled();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('offers "Reconcile now" once the screen ships', async () => {
    shipped = true;
    const onNavigate = vi.fn();
    render(<MedReconciliationBanner patientId="pat-1" onNavigate={onNavigate} />);
    fireEvent.click(await screen.findByRole('button', { name: /reconcile now/i }));
    expect(onNavigate).toHaveBeenCalledWith('med-reconciliation');
  });

  it('shows the reconciled state when one is recent, once it ships', async () => {
    shipped = true;
    reconciledRows = [{ reconciled_at: '2026-09-27T10:00:00Z' }];
    render(<MedReconciliationBanner patientId="pat-1" />);
    await waitFor(() => expect(screen.getByText(/Medications reconciled/)).toBeTruthy());
  });
});
