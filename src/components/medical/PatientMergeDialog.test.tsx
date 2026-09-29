// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

/**
 * Merge cannot be undone, so the dialog has to earn each merge: charts are
 * grouped only when they really look like one person, nothing is merged
 * unless it is ticked, and the last screen says what will move.
 */
const mocks = vi.hoisted(() => ({
  user: { id: 'doctor' },
  rows: [] as Array<Record<string, unknown>>,
  pages: [] as Array<[number, number]>,
  scanError: null as { message: string } | null,
  rpc: vi.fn(),
  counts: {} as Record<string, Record<string, number>>,
  countError: false,
  toast: { success: vi.fn(), error: vi.fn() },
  complete: vi.fn(),
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    rpc: (...args: unknown[]) => mocks.rpc(...args),
    from: (table: string) => {
      let from = 0;
      let to = Number.MAX_SAFE_INTEGER;
      let patientId = '';
      let head = false;
      const chain = {
        select: (_cols: string, options?: { head?: boolean }) => { head = Boolean(options?.head); return chain; },
        eq: (column: string, value: string) => { if (column === 'patient_id') patientId = value; return head ? counted() : chain; },
        is: () => chain,
        order: () => chain,
        range: (a: number, b: number) => { from = a; to = b; mocks.pages.push([a, b]); return chain; },
        then: (resolve: (value: unknown) => unknown) =>
          resolve(mocks.scanError ? { data: null, error: mocks.scanError } : { data: mocks.rows.slice(from, to + 1), error: null }),
      };
      const counted = () => ({
        then: (resolve: (value: unknown) => unknown) =>
          resolve(
            mocks.countError && table === 'vitals'
              ? { count: null, error: { message: 'vitals unavailable' } }
              : { count: mocks.counts[patientId]?.[table] ?? 0, error: null },
          ),
      });
      return chain;
    },
  },
}));

import { PatientMergeDialog } from './PatientMergeDialog';

const row = (id: string, first: string, last: string, over: Record<string, unknown> = {}) => ({
  id, first_name: first, last_name: last, date_of_birth: '1980-02-03', phone: null, email: null,
  legal_hold: false, created_at: `2024-01-0${Number(id.replace(/\D/g, '')) || 1}T00:00:00Z`, ...over,
});

const open = () => render(<PatientMergeDialog open onOpenChange={() => {}} onMergeComplete={mocks.complete} />);

beforeEach(() => {
  mocks.rows = [];
  mocks.pages = [];
  mocks.scanError = null;
  mocks.countError = false;
  mocks.counts = {};
  mocks.rpc.mockReset();
  mocks.rpc.mockResolvedValue({ data: {}, error: null });
  mocks.toast.success.mockReset();
  mocks.toast.error.mockReset();
  mocks.complete.mockReset();
});
afterEach(cleanup);

describe('finding duplicates', () => {
  it('offers nothing for charts that only share a phone number or an email', async () => {
    mocks.rows = [
      row('p1', 'Ada', 'Okoye', { phone: '416-555-0100', email: 'family@example.com' }),
      row('p2', 'Ben', 'Okoye', { phone: '416-555-0100', email: 'family@example.com' }),
    ];
    open();
    await screen.findByText('No Duplicates Found');
  });

  it('offers nothing for twins: the same name with different dates of birth', async () => {
    mocks.rows = [row('p1', 'Sam', 'Lee', { date_of_birth: '2010-05-01' }), row('p2', 'Sam', 'Lee', { date_of_birth: '1982-05-01' })];
    open();
    await screen.findByText('No Duplicates Found');
  });

  it('reads every page of the patient list, so a pair split across the 1,000-row cap is found', async () => {
    const filler = Array.from({ length: 999 }, (_, i) => row(`f${i}`, `First${i}`, `Last${i}`, { date_of_birth: '1970-01-01' }));
    mocks.rows = [...filler, row('a-1', 'Ada', 'Okoye'), row('a-2', 'Ada', 'Okoye')];
    open();
    await screen.findByText('2 potential duplicates');
    expect(mocks.pages).toEqual([[0, 999], [1000, 1999]]);
  });

  it('says so, with a way to retry, when the list cannot be loaded, instead of "no duplicates"', async () => {
    mocks.scanError = { message: 'network down' };
    open();
    await screen.findByText('Could not scan for duplicates');
    expect(screen.queryByText('No Duplicates Found')).toBeNull();

    mocks.scanError = null;
    mocks.rows = [row('p1', 'Ada', 'Okoye'), row('p2', 'Ada', 'Okoye')];
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('2 potential duplicates');
  });
});

describe('choosing what to merge', () => {
  const group = () => {
    mocks.rows = [
      row('p1', 'Ada', 'Okoye'),
      row('p2', 'Ada', 'Okoye'),
      row('p3', 'Ada', 'Okoye', { date_of_birth: null }),
    ];
    open();
  };

  it('ticks confirmed matches, leaves a chart with no date of birth unticked, and merges nothing yet', async () => {
    group();
    fireEvent.click(await screen.findByText('3 potential duplicates'));
    const boxes = await screen.findAllByRole('checkbox');
    expect(boxes).toHaveLength(3);
    // p1 is kept (oldest, so its box is disabled and empty); p2 is a confirmed
    // match and is ticked; p3 has no DOB and is not.
    expect(boxes.map((b) => [b.getAttribute('data-state'), b.hasAttribute('disabled')])).toEqual([
      ['unchecked', true],
      ['checked', false],
      ['unchecked', false],
    ]);
    expect(screen.getByText('No date of birth to confirm')).toBeTruthy();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('merges only what is ticked, after a confirmation that lists what moves', async () => {
    mocks.counts = { p2: { patient_notes: 3, vitals: 2, appointments: 1, prescriptions: 4, lab_results: 5, patient_documents: 6 } };
    group();
    fireEvent.click(await screen.findByText('3 potential duplicates'));
    fireEvent.click(await screen.findByRole('button', { name: 'Review merge' }));

    const confirmation = await screen.findByTestId('merge-confirmation');
    await within(confirmation).findByText('Documents');
    for (const label of ['Clinical Notes', 'Vitals', 'Appointments', 'Prescriptions', 'Lab results', 'Documents']) {
      expect(within(confirmation).getByText(label)).toBeTruthy();
    }
    for (const n of ['3', '2', '1', '4', '5', '6']) expect(within(confirmation).getByText(n)).toBeTruthy();
    expect(within(confirmation).getByText('This cannot be undone.')).toBeTruthy();
    // The unticked no-DOB chart is not in the list.
    expect(within(confirmation).getAllByText(/^Ada Okoye$/)).toHaveLength(1);
    expect(mocks.rpc).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm merge' }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(1));
    expect(mocks.rpc).toHaveBeenCalledWith('merge_patients', {
      p_keep: 'p1',
      p_duplicate: 'p2',
      p_idempotency_key: 'merge:p1:p2',
    });
    await waitFor(() => expect(mocks.complete).toHaveBeenCalled());
  });

  it('merges a weak match only when the clinician ticks it', async () => {
    group();
    fireEvent.click(await screen.findByText('3 potential duplicates'));
    const weak = (await screen.findAllByRole('checkbox')).find((b) => b.getAttribute('data-state') === 'unchecked' && !b.hasAttribute('disabled'))!;
    fireEvent.click(weak);
    fireEvent.click(screen.getByRole('button', { name: 'Review merge' }));
    await screen.findByText('Confirm merge');
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm merge' }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(2));
    expect(mocks.rpc.mock.calls.map((c) => c[1].p_duplicate).sort()).toEqual(['p2', 'p3']);
  });

  it('will not offer a merge with nothing ticked', async () => {
    group();
    fireEvent.click(await screen.findByText('3 potential duplicates'));
    const ticked = (await screen.findAllByRole('checkbox')).find((b) => b.getAttribute('data-state') === 'checked')!;
    fireEvent.click(ticked);
    expect((screen.getByRole('button', { name: 'Review merge' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('lets the clinician keep a different chart, and never merges the kept one', async () => {
    group();
    fireEvent.click(await screen.findByText('3 potential duplicates'));
    fireEvent.click(await screen.findByRole('radio', { name: 'Keep Ada Okoye', checked: false, hidden: false }).catch(() => screen.getAllByRole('radio')[1]!));
    fireEvent.click(screen.getByRole('button', { name: 'Review merge' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm merge' }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(1));
    const call = mocks.rpc.mock.calls[0]![1];
    expect(call.p_keep).not.toBe(call.p_duplicate);
    expect(call.p_duplicate).toBe('p1');
  });

  it('disables a chart on legal hold and never merges it', async () => {
    mocks.rows = [row('p1', 'Ada', 'Okoye'), row('p2', 'Ada', 'Okoye'), row('p3', 'Ada', 'Okoye', { legal_hold: true })];
    open();
    fireEvent.click(await screen.findByText('3 potential duplicates'));
    await screen.findByText('On legal hold - cannot be merged');
    const disabled = screen.getAllByRole('checkbox').filter((b) => b.hasAttribute('disabled'));
    // The kept chart and the held one.
    expect(disabled).toHaveLength(2);
    expect(screen.getAllByRole('radio').filter((r) => r.hasAttribute('disabled'))).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Review merge' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm merge' }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(1));
    expect(mocks.rpc.mock.calls[0]![1].p_duplicate).toBe('p2');
  });

  it('does not let the merge be confirmed until the counts are known, and offers a retry', async () => {
    mocks.countError = true;
    group();
    fireEvent.click(await screen.findByText('3 potential duplicates'));
    fireEvent.click(await screen.findByRole('button', { name: 'Review merge' }));
    await screen.findByText('Could not count the records that would move.');
    expect((screen.getByRole('button', { name: 'Confirm merge' }) as HTMLButtonElement).disabled).toBe(true);
    mocks.countError = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Confirm merge' }) as HTMLButtonElement).disabled).toBe(false));
  });

  it('stops at the first failure and says which merge stopped', async () => {
    mocks.rows = [row('p1', 'Ada', 'Okoye'), row('p2', 'Ada', 'Okoye'), row('p3', 'Ada', 'Okoye')];
    mocks.rpc.mockResolvedValueOnce({ data: {}, error: null }).mockResolvedValueOnce({ data: null, error: { message: 'vitals measurements are immutable' } });
    open();
    fireEvent.click(await screen.findByText('3 potential duplicates'));
    fireEvent.click(await screen.findByRole('button', { name: 'Review merge' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm merge' }));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith('Merge stopped', { description: 'vitals measurements are immutable' }));
    expect(mocks.toast.success).not.toHaveBeenCalled();
    // The first merge did go through, so the list must refresh.
    expect(mocks.complete).toHaveBeenCalled();
  });
});
