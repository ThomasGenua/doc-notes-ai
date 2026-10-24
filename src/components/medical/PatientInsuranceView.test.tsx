// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const mocks = vi.hoisted(() => ({
  user: { id: 'doc' },
  plans: [] as Array<Record<string, unknown>>,
  ops: [] as string[],
  inserted: null as null | Record<string, unknown>,
  updatedRow: null as null | Record<string, unknown>,
  toast: vi.fn(),
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => {
      let mode: 'read' | 'update' | 'delete' | 'insert' = 'read';
      let values: Record<string, unknown> = {};
      const filters: string[] = [];
      let badUuid = false;
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.order = () => chain;
      chain.insert = (row: Record<string, unknown>) => { mode = 'insert'; mocks.inserted = row; return chain; };
      chain.update = (v: Record<string, unknown>) => { mode = 'update'; values = v; return chain; };
      chain.delete = () => { mode = 'delete'; return chain; };
      chain.eq = (column: string, value: string) => { filters.push(`${column}=${value}`); return chain; };
      chain.neq = (column: string, value: string) => {
        filters.push(`${column}<>${value}`);
        if (column === 'id' && !UUID.test(value)) badUuid = true; // what Postgres does with id <> ''
        return chain;
      };
      chain.single = () => chain;
      chain.then = (resolve: (value: unknown) => unknown) => {
        if (mode === 'read') return resolve({ data: mocks.plans, error: null });
        if (badUuid) return resolve({ data: null, error: { message: 'invalid input syntax for type uuid' } });
        if (mode === 'insert') { mocks.ops.push('insert'); return resolve({ data: { id: '11111111-1111-4111-8111-111111111111' }, error: null }); }
        if (mode === 'update') {
          mocks.ops.push(`update ${JSON.stringify(values)} ${filters.join('&')}`);
          if (filters.length === 1 && filters[0]!.startsWith('id=')) mocks.updatedRow = values;
          return resolve({ data: null, error: null });
        }
        return resolve({ data: null, error: null });
      };
      return chain;
    },
  },
}));

import { PatientInsuranceView } from './PatientInsuranceView';

beforeEach(() => { mocks.plans = []; mocks.ops = []; mocks.inserted = null; mocks.updatedRow = null; mocks.toast.mockReset(); });
afterEach(cleanup);

const fillAndSave = async () => {
  await screen.findByText('No Insurance on File');
  fireEvent.click(screen.getAllByRole('button', { name: 'Add Insurance' })[0]!);
  fireEvent.change(await screen.findByLabelText('Payer Name *'), { target: { value: 'Ontario Blue' } });
  fireEvent.change(screen.getByLabelText('Member ID *'), { target: { value: 'M-123' } });
  return screen;
};

describe('adding insurance', () => {
  it('saves a patient’s first plan (this used to fail on an empty uuid)', async () => {
    render(<PatientInsuranceView patientId="pat-1" patientName="Ada Okoye" />);
    await fillAndSave();
    fireEvent.click(screen.getByRole('button', { name: /Save|Add Insurance/, hidden: false }) as HTMLElement);
    await waitFor(() => expect(mocks.toast).toHaveBeenCalled());
    expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Insurance Added' }));
    expect(mocks.toast).not.toHaveBeenCalledWith(expect.objectContaining({ variant: 'destructive' }));
    expect(mocks.inserted).toMatchObject({ payer_name: 'Ontario Blue', member_id: 'M-123', is_primary: true, patient_id: 'pat-1' });
    // Saved first, then the others were cleared — excluding the new plan's real id.
    expect(mocks.ops[0]).toBe('insert');
    expect(mocks.ops[1]).toContain('patient_id=pat-1&id<>11111111-1111-4111-8111-111111111111');
  });
});

describe('editing insurance dates', () => {
  it('fills the form with the stored days and saves them back unchanged', async () => {
    mocks.plans = [{
      id: '22222222-2222-4222-8222-222222222222', patient_id: 'pat-1', is_primary: false, payer_name: 'Plan A', member_id: 'M-1', plan_type: 'PPO',
      relationship_to_patient: 'self', effective_date: '2026-01-01', termination_date: '2026-12-31', subscriber_dob: '1962-04-11',
    }];
    render(<PatientInsuranceView patientId="pat-1" patientName="Ada Okoye" />);
    await screen.findByText('Plan A');
    fireEvent.click(screen.getAllByRole('button').find((b) => b.querySelector('svg.lucide-pen, svg.lucide-edit, svg.lucide-square-pen'))!);
    expect((await screen.findByLabelText('Effective Date') as HTMLInputElement).value).toBe('2026-01-01');
    expect((screen.getByLabelText('Termination Date') as HTMLInputElement).value).toBe('2026-12-31');
    expect((screen.getByLabelText('Subscriber DOB') as HTMLInputElement).value).toBe('1962-04-11');
    fireEvent.click(screen.getByRole('button', { name: /Save|Update/ }));
    await waitFor(() => expect(mocks.updatedRow).not.toBeNull());
    expect(mocks.updatedRow).toMatchObject({ effective_date: '2026-01-01', termination_date: '2026-12-31', subscriber_dob: '1962-04-11' });
  });
});
