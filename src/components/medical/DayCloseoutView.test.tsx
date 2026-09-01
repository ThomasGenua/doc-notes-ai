// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react';

/**
 * The screen's job is to answer "is anything from today unfinished?", and the
 * dangerous answer is the reassuring one. A clinician who reads "Nothing
 * outstanding" goes home. So the tests that matter most here are the ones
 * where a query fails: the empty state must not be reachable through an error.
 */

type Result = { data: unknown[]; error: { message: string } | null };

const results: Record<string, Result> = {};

function builder(table: string): Record<string, unknown> {
  const b: Record<string, unknown> = {
    then: (resolve: (v: Result) => unknown) =>
      Promise.resolve(resolve(results[table] ?? { data: [], error: null })),
  };
  for (const method of ['select', 'eq', 'in', 'gte', 'lt', 'order']) {
    b[method] = () => b;
  }
  return b;
}

vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: (table: string) => builder(table) },
}));

/**
 * One object, not a fresh one per render. `load` is memoised on `user`, so a
 * new identity every render re-runs the effect forever and the screen never
 * leaves its loading state — which is a test artefact, not a component bug.
 */
const SESSION = { user: { id: 'phys-1' } };
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => SESSION }));

const { DayCloseoutView } = await import('./DayCloseoutView');
const { clinicToday, clinicDayRange } = await import('@/lib/clinicTime');

/** An instant inside the clinic day the screen is closing out. */
const TODAY = new Date(clinicDayRange(clinicToday()).start.getTime() + 9 * 60 * 60 * 1000)
  .toISOString();

const APPOINTMENT = {
  id: 'appt-1',
  patient_id: 'pat-1',
  patient_name: 'Jordan Avery',
  scheduled_at: TODAY,
  status: 'completed',
};

const DRAFT_NOTE = {
  id: 'note-1',
  patient_id: 'pat-2',
  patient_name: 'Sam Okafor',
  appointment_id: null,
  status: 'draft',
  created_at: TODAY,
};

const onOpenNote = vi.fn();
const onStartEncounter = vi.fn();

function renderView() {
  return render(
    <DayCloseoutView onOpenNote={onOpenNote} onStartEncounter={onStartEncounter} />,
  );
}

beforeEach(() => {
  for (const key of Object.keys(results)) delete results[key];
  onOpenNote.mockReset();
  onStartEncounter.mockReset();
});
afterEach(cleanup);

describe('when every source can be read', () => {
  it('reports a clean day only when there is genuinely nothing left', async () => {
    renderView();
    await waitFor(() => expect(screen.getByText(/Nothing outstanding/i)).toBeTruthy());
  });

  it('lists an appointment with no note, and starts the encounter on click', async () => {
    results.appointments = { data: [APPOINTMENT], error: null };
    renderView();

    await waitFor(() => expect(screen.getByText('Jordan Avery')).toBeTruthy());
    expect(screen.getByText('No note yet')).toBeTruthy();
    expect(screen.queryByText(/Nothing outstanding/i)).toBeNull();

    fireEvent.click(screen.getByText('Jordan Avery'));
    expect(onStartEncounter).toHaveBeenCalledWith('appt-1', 'pat-1');
    expect(onOpenNote).not.toHaveBeenCalled();
  });

  it('lists an unsigned draft, and opens the note on click', async () => {
    results.patient_notes = { data: [DRAFT_NOTE], error: null };
    renderView();

    await waitFor(() => expect(screen.getByText('Sam Okafor')).toBeTruthy());
    expect(screen.getByText('Draft not signed')).toBeTruthy();

    fireEvent.click(screen.getByText('Sam Okafor'));
    expect(onOpenNote).toHaveBeenCalledWith('note-1');
  });

  it('lists a signed note whose handoff was never confirmed', async () => {
    results.patient_notes = {
      data: [{ ...DRAFT_NOTE, id: 'note-2', status: 'approved' }],
      error: null,
    };
    results.emr_handoffs = {
      data: [{ note_id: 'note-2', status: 'export_attempted' }],
      error: null,
    };
    renderView();

    await waitFor(() => expect(screen.getByText('Not confirmed in the EMR')).toBeTruthy());
    expect(screen.queryByText(/Nothing outstanding/i)).toBeNull();
  });

  it('does not chase a note the ledger says arrived', async () => {
    results.patient_notes = {
      data: [{ ...DRAFT_NOTE, id: 'note-2', status: 'approved' }],
      error: null,
    };
    results.emr_handoffs = {
      data: [{ note_id: 'note-2', status: 'export_confirmed' }],
      error: null,
    };
    renderView();

    await waitFor(() => expect(screen.getByText(/Nothing outstanding/i)).toBeTruthy());
  });
});

describe('when a source cannot be read', () => {
  it.each([
    ['appointments', "Today's schedule"],
    ['patient_notes', 'Recent notes'],
  ])('reports a failed %s query instead of a clean day', async (table) => {
    results[table] = { data: [], error: { message: 'connection reset' } };
    renderView();

    await waitFor(() => expect(screen.getByText(/could not be checked/i)).toBeTruthy());
    expect(screen.queryByText(/Nothing outstanding/i)).toBeNull();
    expect(screen.getByText(/Do not treat this as a clear day/i)).toBeTruthy();
  });

  it('reports a failed handoff query, which the other two cannot reveal', async () => {
    // The subtle one. The schedule and the notes both answered, so a screen
    // that only checked those two would render a signed, delivered-looking day
    // while the ledger it never read is what decides that.
    results.patient_notes = {
      data: [{ ...DRAFT_NOTE, id: 'note-2', status: 'approved' }],
      error: null,
    };
    results.emr_handoffs = { data: [], error: { message: 'permission denied' } };
    renderView();

    await waitFor(() => expect(screen.getByText(/handoff ledger could not be read/i)).toBeTruthy());
    expect(screen.queryByText(/Nothing outstanding/i)).toBeNull();
  });

  it('does not silently pass an empty day off as checked when the ledger is unreachable', async () => {
    // With no notes there is nothing to ask the ledger about, so the query is
    // skipped rather than sent with an empty list. That is the one case where
    // a clean day is honest even though the ledger was not read.
    results.emr_handoffs = { data: [], error: { message: 'permission denied' } };
    renderView();

    await waitFor(() => expect(screen.getByText(/Nothing outstanding/i)).toBeTruthy());
  });
});
