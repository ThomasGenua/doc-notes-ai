// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

/**
 * Preserve the readiness gate and never display another patient's review date.
 */
let shipped = false;
let reconciledRows: Array<{ reconciled_at: string }> = [];
const queries = vi.fn();
const read = vi.fn();
vi.mock('@/lib/api/client', () => ({
  api: {
    from: (table: string) => {
      queries(table);
      const chain: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'gte', 'order']) chain[method] = () => chain;
      chain.limit = () => read();
      return chain;
    },
  },
}));
vi.mock('@/lib/viewReadiness', () => ({ isViewEnabled: (key: string) => key === 'med-reconciliation' && shipped }));

const { MedReconciliationBanner } = await import('./MedReconciliationBanner');

beforeEach(() => { shipped = false; reconciledRows = []; queries.mockReset(); read.mockReset().mockImplementation(async () => ({ data: reconciledRows, error: null })); });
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
  it('clears and ignores a previous patient’s delayed review date', async () => {
    shipped = true; let finish!: (result: unknown) => void;
    read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const view = render(<MedReconciliationBanner patientId="pat-1" />);
    view.rerender(<MedReconciliationBanner patientId="pat-2" />);
    await screen.findByRole('button', { name: /reconcile now/i });
    await act(async () => finish({ data: [{ reconciled_at: '2026-09-27T10:00:00Z' }], error: null }));
    expect(screen.queryByText(/Medications reconciled/)).toBeNull();
  });
  it('does not turn a failed read into a claim of no recent reconciliation', async () => {
    shipped = true; read.mockResolvedValue({ data: null, error: { message: 'Failed' } });
    const view = render(<MedReconciliationBanner patientId="pat-1" />);
    await waitFor(() => expect(read).toHaveBeenCalled()); expect(view.container.textContent).toBe('');
  });
});
