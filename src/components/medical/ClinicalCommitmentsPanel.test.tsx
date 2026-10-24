// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ClinicalCommitment } from '@/lib/clinicalCommitments';
const state = vi.hoisted(() => ({ owner: 'one', rows: [] as ClinicalCommitment[], error: false, ranges: [] as number[][] }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: state.owner } }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => {
  let from = 0, to = 99;
  const query = { select: () => query, eq: () => query, neq: () => query, order: () => query,
    range: (start: number, end: number) => { from = start; to = end; state.ranges.push([start,end]); return query; },
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(resolve({ data: state.rows.slice(from,to + 1), error: state.error ? { message: 'Failed' } : null })),
  }; return query;
} } }));
import { ClinicalCommitmentsPanel } from './ClinicalCommitmentsPanel';
const task = (i: number): ClinicalCommitment => ({ id: String(i), title: `Task ${i}`, source_note_id: `note-${i}`, patient_id: null, patient_name: null, status: 'pending', priority: 'medium', due_date: null });
beforeEach(() => { state.owner = 'one'; state.rows = []; state.error = false; state.ranges = []; });
afterEach(cleanup);
describe('clinical commitments panel', () => {
  it('reads a due date sent as a timestamp at UTC midnight as the same day', async () => {
    // Before the server sends plain dates, a `date` column arrives as
    // '2026-09-10T00:00:00.000Z'. That is the 10th, not the evening of the 9th,
    // and not something to print with a time on it.
    const stamped = (id: number, due: string) => ({ ...task(id), due_date: due });
    state.rows = [stamped(1, '2000-01-01T00:00:00.000Z'), stamped(2, '2000-01-02'), stamped(3, '2999-01-01T00:00:00.000Z')];
    render(<ClinicalCommitmentsPanel onOpenNote={vi.fn()} />);
    await screen.findByText('Task 1');
    expect(screen.getByText('Due: 2000-01-01 (overdue)')).toBeTruthy();
    expect(screen.getByText('Due: 2000-01-02 (overdue)')).toBeTruthy();
    expect(screen.getByText('Due: 2999-01-01')).toBeTruthy();
    expect(screen.queryByText(/T00:00:00/)).toBeNull();
  });

  it('never presents a read failure as an empty queue', async () => {
    state.error = true;
    render(<ClinicalCommitmentsPanel onOpenNote={vi.fn()} />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText('No open tasks recorded in this app.')).toBeNull();
  });
  it('states truncation and opens source notes without completing tasks', async () => {
    state.rows = Array.from({ length: 101 }, (_, i) => task(i));
    const open = vi.fn(); render(<ClinicalCommitmentsPanel onOpenNote={open} />);
    await screen.findByText('This queue is incomplete. More tasks remain to be checked.');
    fireEvent.click(screen.getAllByRole('button', { name: 'Open source note' })[0]);
    expect(open).toHaveBeenCalledWith('note-0');
    fireEvent.click(screen.getByRole('button', { name: 'Load more commitments' }));
    await screen.findByText('Task 100');
    expect(screen.queryByText('This queue is incomplete. More tasks remain to be checked.')).toBeNull();
    expect(state.ranges.every(([from,to]) => to - from + 1 === 100)).toBe(true);
  });
  it('does not keep the previous clinician’s tasks on account change', async () => {
    state.rows = [task(1)];
    const view = render(<ClinicalCommitmentsPanel onOpenNote={vi.fn()} />);
    await screen.findByText('Task 1');
    state.owner = 'two'; state.rows = [];
    view.rerender(<ClinicalCommitmentsPanel onOpenNote={vi.fn()} />);
    expect(screen.queryByText('Task 1')).toBeNull();
    await waitFor(() => expect(screen.getByText('No open tasks recorded in this app.')).toBeTruthy());
  });
});
