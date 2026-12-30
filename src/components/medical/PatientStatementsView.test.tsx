// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

/**
 * The statements screen used to show a disabled envelope button on every row
 * with an email address, titled "Email integration coming soon". Nothing sent
 * mail; the button only suggested the screen could. Until emailing a statement
 * is built with consent and an audit record, a row offers printing alone.
 */

const state = vi.hoisted(() => ({
  user: { id: 'physician-1' } as { id: string } | null,
  claims: [] as Array<Record<string, unknown>>,
  patients: [] as Array<Record<string, unknown>>,
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: state.user }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/lib/api/client', () => ({
  api: {
    from: (table: string) => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        gt: () => chain,
        in: () => chain,
        then: (resolve: (value: unknown) => void) =>
          Promise.resolve({
            data: table === 'claims' ? state.claims : table === 'patients' ? state.patients : [],
            error: null,
          }).then(resolve),
      };
      return chain;
    },
  },
}));

import { PatientStatementsView } from './PatientStatementsView';

afterEach(() => {
  cleanup();
  state.user = { id: 'physician-1' };
  state.claims = [];
  state.patients = [];
});

it('offers print only, never an email button that cannot send', async () => {
  state.claims = [{
    id: 'claim-1', patient_id: 'patient-1', patient_name: 'Synthetic Patient', service_date: '2026-11-02',
    total_billed: 200, total_paid: 80, patient_responsibility: 120, payer_name: 'Self-Pay', claim_data: null,
  }];
  state.patients = [{ id: 'patient-1', email: 'synthetic@example.test', phone: '555-0100', address: null }];

  render(<PatientStatementsView />);

  const row = (await screen.findByText('Synthetic Patient')).closest('tr');
  expect(row).not.toBeNull();
  // The contact email is still shown; only the unbuilt action is gone.
  expect(within(row!).getByText('synthetic@example.test')).toBeTruthy();
  expect(within(row!).getAllByRole('button')).toHaveLength(1);
  expect(screen.queryByTitle(/email/i)).toBeNull();
  expect(screen.queryByText(/coming soon/i)).toBeNull();
});
