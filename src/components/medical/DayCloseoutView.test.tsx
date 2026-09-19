// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

/**
 * The screen answers "is anything unfinished?", and the dangerous answer is
 * the reassuring one: a clinician who reads "Documentation caught up" goes home. So the
 * tests that matter most are the ones where a query fails or a page runs out —
 * the empty state must not be reachable through either.
 *
 * The rest cover what a row is allowed to do (open something, and nothing
 * else), that filters survive, and that the keyboard works.
 */

type Result = { data: unknown[]; error: { message: string } | null };

const results: Record<string, Result> = {};
/** Set to delay a table's answer, so a late response can be tested. */
let gate: { table: string; release: () => void; promise: Promise<void> } | null = null;
const queried: string[] = [];

function builder(table: string): Record<string, unknown> {
  const b: Record<string, unknown> = {
    then: async (resolve: (v: Result) => unknown) => {
      queried.push(table);
      if (gate && gate.table === table) await gate.promise;
      return resolve(results[table] ?? { data: [], error: null });
    },
  };
  for (const method of ['select', 'eq', 'in', 'gte', 'lt', 'order', 'limit', 'neq', 'range']) {
    b[method] = () => b;
  }
  return b;
}

vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: (table: string) => builder(table) },
}));

/** One object, not a fresh one per render: the loader is memoised on it. */
const SESSION: { user: { id: string } | null } = { user: { id: 'phys-1' } };
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => SESSION }));

const { DayCloseoutView } = await import('./DayCloseoutView');
const { clinicToday, clinicDayRange } = await import('@/lib/clinicTime');

const dayStart = clinicDayRange(clinicToday()).start.getTime();
const TODAY = new Date(dayStart + 9 * 60 * 60 * 1000).toISOString();
const YESTERDAY = new Date(dayStart - 15 * 60 * 60 * 1000).toISOString();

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
  updated_at: TODAY,
  version: 1,
};

const onOpenNote = vi.fn();
const onStartEncounter = vi.fn();
const onOpenPatient = vi.fn();

function renderView(props: Record<string, unknown> = {}) {
  return render(
    <DayCloseoutView
      onOpenNote={onOpenNote}
      onStartEncounter={onStartEncounter}
      onOpenPatient={onOpenPatient}
      {...props}
    />,
  );
}

/** Waits for the load to settle, whatever it settled into. */
async function settle() {
  await waitFor(() => expect(screen.queryByText('Checking the day…')).toBeNull());
}

beforeEach(() => {
  for (const key of Object.keys(results)) delete results[key];
  queried.length = 0;
  gate = null;
  SESSION.user = { id: 'phys-1' };
  onOpenNote.mockReset();
  onStartEncounter.mockReset();
  onOpenPatient.mockReset();
});
afterEach(cleanup);

describe('when every source can be read', () => {
  it('claims a clean day only when there is genuinely nothing left', async () => {
    renderView();
    await screen.findByText('Documentation caught up');
    // And says what that covers, rather than implying the whole day is clear.
    await screen.findByText(/not a check of everything you owe today/i);
  });

  it('lists a visit with no note and starts the encounter on click', async () => {
    results.appointments = { data: [APPOINTMENT], error: null };
    renderView();
    const row = await screen.findByRole('button', { name: /Jordan Avery.*No note yet.*Start the note/s });
    fireEvent.click(row);
    expect(onStartEncounter).toHaveBeenCalledWith('appt-1', 'pat-1');
    expect(onOpenNote).not.toHaveBeenCalled();
  });

  it('lists an unsigned note and opens it on click', async () => {
    results.patient_notes = { data: [DRAFT_NOTE], error: null };
    renderView();
    const row = await screen.findByRole('button', { name: /Sam Okafor.*Note not signed.*Continue note/s });
    fireEvent.click(row);
    expect(onOpenNote).toHaveBeenCalledWith('note-1');
  });

  it('separates today from work carried over', async () => {
    results.appointments = {
      data: [APPOINTMENT, { ...APPOINTMENT, id: 'appt-old', scheduled_at: YESTERDAY }],
      error: null,
    };
    renderView();
    await screen.findByRole('heading', { name: /^Today/ });
    await screen.findByRole('heading', { name: /Carried over from earlier days/ });
  });

  it('reads a fixed set of sources, however many encounters there are', async () => {
    // One query per encounter is the shape this screen must not have: it is
    // opened at the end of a day, by someone tired, on a long list.
    results.appointments = {
      data: Array.from({ length: 12 }, (_, i) => ({ ...APPOINTMENT, id: `appt-${i}` })),
      error: null,
    };
    results.patient_notes = { data: [DRAFT_NOTE], error: null };
    renderView();
    await settle();
    expect(queried.sort()).toEqual([
      'appointments',
      'emr_handoffs',
      'encounter_recordings',
      'note_drafts',
      'patient_notes',
      'tasks',
    ]);
  });

  it('does not ask the ledger about nothing', async () => {
    // An empty `in` is a question with no answer, and its result would be
    // indistinguishable from "no handoff confirmed".
    renderView();
    await settle();
    expect(queried).not.toContain('emr_handoffs');
  });
});

describe('when the answer cannot be trusted', () => {
  it.each([
    ['appointments', /schedule could not be read/i],
    ['patient_notes', /Notes could not be read/i],
    ['note_drafts', /Autosaved edits could not be read/i],
    ['encounter_recordings', /Recordings could not be read/i],
  ])('names %s as unread rather than showing a clean day', async (table, message) => {
    results[table] = { data: [], error: { message: 'boom' } };
    renderView();
    await screen.findByText('The day could not be checked');
    await screen.findByText(message);
    expect(screen.queryByText('Documentation caught up')).toBeNull();
  });

  it('reports a failed handoff query, which the other sources cannot reveal', async () => {
    results.patient_notes = { data: [{ ...DRAFT_NOTE, status: 'approved' }], error: null };
    results.emr_handoffs = { data: [], error: { message: 'boom' } };
    renderView();
    await screen.findByText(/EMR handoff ledger could not be read/i);
    expect(screen.queryByText('Documentation caught up')).toBeNull();
  });

  it('never certifies a day off the back of a partial read', async () => {
    results.encounter_recordings = { data: [], error: { message: 'boom' } };
    renderView();
    await screen.findByText(/Do not treat this as a clear day/i);
    expect(screen.queryByText('Documentation caught up')).toBeNull();
  });

  it('does not say "Documentation caught up" when a page ran out', async () => {
    // A full page means there is more behind it. Saying the day is clear on
    // the strength of a truncated list is the same lie as saying it after a
    // failed query.
    results.patient_notes = {
      data: Array.from({ length: 100 }, (_, i) => ({
        ...DRAFT_NOTE,
        id: `n-${i}`,
        status: 'approved',
        appointment_id: null,
      })),
      error: null,
    };
    results.emr_handoffs = {
      data: Array.from({ length: 100 }, (_, i) => ({ note_id: `n-${i}`, status: 'export_confirmed' })),
      error: null,
    };
    renderView();
    await settle();
    expect(screen.queryByText('Documentation caught up')).toBeNull();
    await screen.findByText('Nothing outstanding in what was checked');
    await screen.findByText(/reached the page limit/i);
  });

  it('offers to read further when a list was cut short', async () => {
    results.note_drafts = {
      data: Array.from({ length: 100 }, (_, i) => ({
        note_id: `n-${i}`,
        base_version: 1,
        updated_at: TODAY,
      })),
      error: null,
    };
    renderView();
    await settle();
    const more = await screen.findByRole('button', { name: 'Load more' });
    fireEvent.click(more);
    await waitFor(() => expect(queried.filter((t) => t === 'note_drafts').length).toBeGreaterThan(1));
  });
});

describe('late answers and a changed account', () => {
  it('drops a response for a request that has been superseded', async () => {
    let release!: () => void;
    const promise = new Promise<void>((r) => { release = r; });
    gate = { table: 'appointments', release, promise };
    results.appointments = { data: [APPOINTMENT], error: null };

    renderView();
    // Second request supersedes the first while it is still gated.
    fireEvent.click(screen.getByRole('button', { name: /^Refresh$/ }));

    results.appointments = { data: [], error: null };
    gate = null;
    await act(async () => { release(); await promise; });
    await settle();

    // The superseded answer carried a row; the current one does not.
    expect(screen.queryByText('Jordan Avery')).toBeNull();
  });

  it('shows nothing at all when there is no signed-in clinician', async () => {
    SESSION.user = null;
    renderView();
    await screen.findByText('Sign in to check the day.');
    expect(queried).toEqual([]);
  });
});

describe('filters', () => {
  beforeEach(() => {
    results.appointments = {
      data: [APPOINTMENT, { ...APPOINTMENT, id: 'appt-old', patient_name: 'Rae Lindqvist', scheduled_at: YESTERDAY }],
      error: null,
    };
  });

  it('narrows to today and to carried-over work', async () => {
    renderView();
    await screen.findByText('Jordan Avery');

    fireEvent.click(screen.getByRole('button', { name: 'Carried over' }));
    await waitFor(() => expect(screen.queryByText('Jordan Avery')).toBeNull());
    await screen.findByText('Rae Lindqvist');

    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    await waitFor(() => expect(screen.queryByText('Rae Lindqvist')).toBeNull());
    await screen.findByText('Jordan Avery');
  });

  it('says why the list is empty under a filter, without claiming a clean day', async () => {
    results.appointments = { data: [{ ...APPOINTMENT, scheduled_at: YESTERDAY }], error: null };
    renderView();
    fireEvent.click(await screen.findByRole('button', { name: 'Today' }));
    await screen.findByText('Nothing matches these filters');
    expect(screen.queryByText('Documentation caught up')).toBeNull();
  });

  it('keeps the filter the parent owns', async () => {
    // Held by the parent so opening a note and coming back does not reset the
    // list and hide the row that was just worked on.
    const onFiltersChange = vi.fn();
    renderView({ filters: { when: 'carried-over', stage: 'all' }, onFiltersChange });
    await screen.findByText('Rae Lindqvist');
    expect(screen.queryByText('Jordan Avery')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(onFiltersChange).toHaveBeenCalledWith({ when: 'today', stage: 'all' });
  });
});

describe('after work is finished', () => {
  it('drops only the row that was completed, and keeps the rest', async () => {
    results.appointments = {
      data: [
        { ...APPOINTMENT, id: 'a1', patient_name: 'Finished Patient' },
        { ...APPOINTMENT, id: 'a2', patient_name: 'Still Waiting' },
      ],
      error: null,
    };
    renderView();
    await screen.findByText('Finished Patient');
    await screen.findByText('Still Waiting');

    // The first visit now has a note; the second still has nothing.
    results.appointments = {
      data: [
        { ...APPOINTMENT, id: 'a1', patient_name: 'Finished Patient' },
        { ...APPOINTMENT, id: 'a2', patient_name: 'Still Waiting' },
      ],
      error: null,
    };
    results.patient_notes = {
      data: [{ ...DRAFT_NOTE, id: 'n1', appointment_id: 'a1', status: 'approved' }],
      error: null,
    };
    results.emr_handoffs = { data: [{ note_id: 'n1', status: 'export_confirmed' }], error: null };

    fireEvent.click(screen.getByRole('button', { name: /^Refresh$/ }));
    await waitFor(() => expect(screen.queryByText('Finished Patient')).toBeNull());
    await screen.findByText('Still Waiting');
    expect(screen.queryByText('Documentation caught up')).toBeNull();
  });

  it('keeps every outstanding item when a refresh fails', async () => {
    results.appointments = { data: [APPOINTMENT], error: null };
    renderView();
    await screen.findByText('Jordan Avery');

    results.appointments = { data: [], error: { message: 'boom' } };
    fireEvent.click(screen.getByRole('button', { name: /^Refresh$/ }));

    // The list is replaced by the failure rather than by a clean day: what was
    // outstanding has not been ruled out, and the screen says so.
    await screen.findByText('The day could not be checked');
    expect(screen.queryByText('Documentation caught up')).toBeNull();
  });
});

describe('the keyboard', () => {
  it('moves between rows with the arrow keys and opens with Enter', async () => {
    results.appointments = {
      data: [
        { ...APPOINTMENT, id: 'a1', patient_name: 'First Patient', scheduled_at: TODAY },
        { ...APPOINTMENT, id: 'a2', patient_name: 'Second Patient', scheduled_at: new Date(dayStart + 10 * 3600_000).toISOString() },
      ],
      error: null,
    };
    renderView();
    const first = await screen.findByRole('button', { name: /First Patient/ });
    first.focus();
    expect(document.activeElement).toBe(first);

    fireEvent.keyDown(first, { key: 'ArrowDown' });
    // Compared by accessible name rather than node identity: the roving
    // tabindex re-renders the list, and asserting on the node would be
    // asserting about React rather than about focus.
    await waitFor(() =>
      expect(document.activeElement?.getAttribute('aria-label')).toMatch(/Second Patient/),
    );

    fireEvent.click(document.activeElement as HTMLElement);
    expect(onStartEncounter).toHaveBeenCalledWith('a2', 'pat-1');
  });
});

describe('what a row is allowed to do', () => {
  it('names the patient on a recording that never became a note', async () => {
    // A recording carries a patient id and no name. Without resolving it the
    // row reads "Patient not identified", which nobody can act on.
    results.encounter_recordings = {
      data: [{
        id: 'rec-1',
        patient_id: 'pat-9',
        appointment_id: null,
        segment_keys: ['a', 'b'],
        duration_seconds: 240,
        status: 'recording',
        started_at: new Date(Date.now() - 3600_000).toISOString(),
        updated_at: new Date(Date.now() - 1800_000).toISOString(),
      }],
      error: null,
    };
    results.patients = {
      data: [{ id: 'pat-9', first_name: 'Wren', last_name: 'Halloway' }],
      error: null,
    };
    renderView();
    await screen.findByText('Wren Halloway');
    expect(screen.queryByText('Patient not identified')).toBeNull();
  });

  it('opens the patient for a recording that is linked to nothing else', async () => {
    results.encounter_recordings = {
      data: [{
        id: 'rec-1',
        patient_id: 'pat-9',
        appointment_id: null,
        segment_keys: ['a', 'b'],
        duration_seconds: 240,
        status: 'recording',
        started_at: new Date(Date.now() - 3600_000).toISOString(),
        updated_at: new Date(Date.now() - 1800_000).toISOString(),
      }],
      error: null,
    };
    renderView();
    const row = await screen.findByRole('button', { name: /Recording interrupted.*Recover recording/s });
    fireEvent.click(row);
    expect(onOpenPatient).toHaveBeenCalledWith('pat-9');
    // Opening is all it did: nothing was claimed, signed or discarded.
    expect(onOpenNote).not.toHaveBeenCalled();
    expect(onStartEncounter).not.toHaveBeenCalled();
  });

  it('shows when recoverable audio stops being offered', async () => {
    results.encounter_recordings = {
      data: [{
        id: 'rec-1',
        patient_id: 'pat-9',
        appointment_id: null,
        segment_keys: ['a'],
        duration_seconds: 120,
        status: 'recording',
        started_at: new Date(Date.now() - 3600_000).toISOString(),
        updated_at: new Date(Date.now() - 1800_000).toISOString(),
      }],
      error: null,
    };
    renderView();
    await screen.findByText(/Recoverable until/);
  });
});
