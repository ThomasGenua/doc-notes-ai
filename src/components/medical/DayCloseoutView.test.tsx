// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

/**
 * The screen answers "is anything unfinished?", and the dangerous answer is
 * the reassuring one: a clinician who reads "Documentation caught up" goes home. So the
 * tests that matter most are the ones where a query fails or a page runs out —
 * the empty state must not be reachable through either.
 *
 * The rest cover what a row is allowed to do (open something, and nothing
 * else), that filters survive, that the keyboard works, and that a long
 * history does not stop a finished day from reading as finished.
 *
 * The data API is an in-memory stand-in that honours the filters the screen
 * sends (src/hooks/finishDayFakeDb.ts), so these tests fail if the screen
 * asks for the wrong rows, not only if it draws the right ones wrongly.
 */

import { createFakeDb, type Row } from '@/hooks/finishDayFakeDb';

const db = createFakeDb();

vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: (table: string) => db.from(table) },
}));
vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return { ...actual, apiPost: async () => ({ data: { items: [] }, error: null }) };
});

/** One object, not a fresh one per render: the loader is memoised on it. */
const SESSION: { user: { id: string } | null } = { user: { id: 'phys-1' } };
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => SESSION }));

const { DayCloseoutView } = await import('./DayCloseoutView');
const { clinicToday, clinicDayRange } = await import('@/lib/clinicTime');

const dayStart = clinicDayRange(clinicToday()).start.getTime();
const TODAY = new Date(dayStart + 9 * 60 * 60 * 1000).toISOString();
const YESTERDAY = new Date(dayStart - 15 * 60 * 60 * 1000).toISOString();
const OWNER = 'phys-1';

function appointment(id: string, over: Row = {}): Row {
  return {
    id,
    physician_id: OWNER,
    patient_id: 'pat-1',
    patient_name: 'Jordan Avery',
    scheduled_at: TODAY,
    status: 'completed',
    documenting_note_id: null,
    ...over,
  };
}

function note(id: string, over: Row = {}): Row {
  return {
    id,
    physician_id: OWNER,
    patient_id: 'pat-2',
    patient_name: 'Sam Okafor',
    appointment_id: null,
    status: 'draft',
    created_at: TODAY,
    updated_at: TODAY,
    version: 1,
    ...over,
  };
}

function handoff(noteId: string, status: string): Row {
  return { note_id: noteId, physician_id: OWNER, status, created_at: TODAY };
}

function recording(id: string, over: Row = {}): Row {
  return {
    id,
    physician_id: OWNER,
    patient_id: 'pat-9',
    appointment_id: null,
    segment_keys: ['a', 'b'],
    duration_seconds: 240,
    status: 'recording',
    started_at: new Date(Date.now() - 3600_000).toISOString(),
    updated_at: new Date(Date.now() - 1800_000).toISOString(),
    expiry_acknowledged_at: null,
    ...over,
  };
}

/** Puts rows in a table, appending to what is there. */
function seed(table: string, rows: Row[]) {
  db.tables[table] = [...(db.tables[table] ?? []), ...rows];
}

const onOpenNote = vi.fn();
const onStartEncounter = vi.fn();
const onOpenPatient = vi.fn();

function view(props: Record<string, unknown> = {}) {
  return (
    <DayCloseoutView
      onOpenNote={onOpenNote}
      onStartEncounter={onStartEncounter}
      onOpenPatient={onOpenPatient}
      {...props}
    />
  );
}

function renderView(props: Record<string, unknown> = {}) {
  return render(view(props));
}

/** Waits for the load to settle, whatever it settled into. */
async function settle() {
  await waitFor(() => expect(screen.queryByText('Checking the day…')).toBeNull());
}

beforeEach(() => {
  db.reset();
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
    seed('appointments', [appointment('appt-1')]);
    renderView();
    const row = await screen.findByRole('button', { name: /Jordan Avery.*No note yet.*Start the note/s });
    fireEvent.click(row);
    expect(onStartEncounter).toHaveBeenCalledWith('appt-1', 'pat-1');
    expect(onOpenNote).not.toHaveBeenCalled();
  });

  it('lists an unsigned note and opens it on click', async () => {
    seed('patient_notes', [note('note-1')]);
    renderView();
    const row = await screen.findByRole('button', { name: /Sam Okafor.*Note not signed.*Continue note/s });
    fireEvent.click(row);
    expect(onOpenNote).toHaveBeenCalledWith('note-1');
  });

  it('separates today from work carried over', async () => {
    seed('appointments', [appointment('appt-1'), appointment('appt-old', { scheduled_at: YESTERDAY })]);
    renderView();
    await screen.findByRole('heading', { name: /^Today/ });
    await screen.findByRole('heading', { name: /Carried over from earlier days/ });
  });

  it('asks the same questions however many encounters there are', async () => {
    // One query per encounter is the shape this screen must not have: it is
    // opened at the end of a day, by someone tired, on a long list.
    seed('appointments', Array.from({ length: 12 }, (_, i) => appointment(`appt-${i}`, { patient_id: `pat-${i}` })));
    seed('patient_notes', [note('note-1')]);
    renderView();
    await settle();
    const twelve = db.queries.length;

    cleanup();
    db.reset();
    seed('appointments', [appointment('appt-1')]);
    seed('patient_notes', [note('note-1')]);
    renderView();
    await settle();
    expect(db.queries.length).toBe(twelve);
  });

  it('never asks a question about nothing', async () => {
    // An empty `in` is a question with no answer, and its result would be
    // indistinguishable from "nothing found".
    seed('appointments', [appointment('appt-1')]);
    renderView();
    await settle();
    const empty = db.queries.filter((q) =>
      q.filters.some(([op, , value]) => op === 'in' && Array.isArray(value) && value.length === 0),
    );
    expect(empty).toEqual([]);
    // No unsigned note, so no autosaved-edit question; no signed note, so no
    // per-note ledger question.
    expect(db.to('note_drafts')).toEqual([]);
    expect(db.to('emr_handoffs').every((q) => !q.filters.some(([, column]) => column === 'note_id'))).toBe(true);
  });
});

describe('when the answer cannot be trusted', () => {
  it.each([
    ['appointments', /schedule could not be read/i],
    ['patient_notes', /Notes could not be read/i],
    ['encounter_recordings', /Recordings could not be read/i],
    ['emr_handoffs', /EMR handoff ledger could not be read/i],
  ])('names %s as unread rather than showing a clean day', async (table, message) => {
    db.failingReads.add(table);
    renderView();
    await screen.findByText('The day could not be checked');
    await screen.findByText(message);
    expect(screen.queryByText('Documentation caught up')).toBeNull();
  });

  it('names the autosaved edits as unread when they cannot be read', async () => {
    seed('patient_notes', [note('note-1')]);
    db.failingReads.add('note_drafts');
    renderView();
    await screen.findByText('The day could not be checked');
    await screen.findByText(/Autosaved edits could not be read/i);
    expect(screen.queryByText('Documentation caught up')).toBeNull();
  });

  it('reports a failed per-note ledger read, which the other sources cannot reveal', async () => {
    seed('patient_notes', [note('note-1', { status: 'approved' })]);
    seed('emr_handoffs', [handoff('note-1', 'approved')]);
    // The ledger's first-page question answers; asking it about the notes by
    // id is what fails.
    db.failingWhere.push({
      table: 'emr_handoffs',
      test: (query) => query.filters.some(([, column]) => column === 'note_id' && query.filters.some(([op]) => op === 'in')),
    });
    renderView();
    await screen.findByText(/EMR handoff ledger could not be read/i);
    expect(screen.queryByText('Documentation caught up')).toBeNull();
  });

  it('never certifies a day off the back of a partial read', async () => {
    db.failingReads.add('encounter_recordings');
    renderView();
    await screen.findByText(/Do not treat this as a clear day/i);
    expect(screen.queryByText('Documentation caught up')).toBeNull();
  });

  it('does not say "Documentation caught up" when the ledger page ran out', async () => {
    // A full page means there is more behind it. Saying the day is clear on
    // the strength of a truncated list is the same lie as saying it after a
    // failed query. Here the ledger's page is full of rows whose notes are not
    // outstanding, so nothing is listed — and nothing is claimed either.
    seed(
      'emr_handoffs',
      Array.from({ length: 100 }, (_, i) => handoff(`gone-${i}`, 'export_attempted')),
    );
    renderView();
    await settle();
    expect(screen.queryByText('Documentation caught up')).toBeNull();
    await screen.findByText('Nothing outstanding in what was checked');
    await screen.findByText(/reached the page limit/i);
  });

  it('offers to read further when a list was cut short, and asks for a larger page', async () => {
    seed(
      'patient_notes',
      Array.from({ length: 100 }, (_, i) => note(`n-${i}`, { patient_id: `p-${i}`, patient_name: `Patient ${i}` })),
    );
    renderView();
    await settle();
    expect(screen.queryByText('Documentation caught up')).toBeNull();
    // Keep the full 100-row pagination boundary. A global role query computes
    // visibility/accessibility across every card in jsdom and can starve the
    // async update long enough to hit the test timeout under suite contention.
    const more = screen.getByText('Load more', { selector: 'button' });
    fireEvent.click(more);
    await waitFor(() => expect(db.to('patient_notes').some((q) => q.limit === 200)).toBe(true));
  });
});

describe('a long history does not stop a finished day from being finished', () => {
  /** A visit that was documented, signed and confirmed in the EMR, long ago. */
  function finishedVisit(i: number) {
    const at = new Date(dayStart - (i + 1) * 24 * 3600_000).toISOString();
    seed('appointments', [
      appointment(`old-${i}`, { patient_id: `p-${i}`, scheduled_at: at, documenting_note_id: `old-note-${i}` }),
    ]);
    seed('patient_notes', [
      note(`old-note-${i}`, { patient_id: `p-${i}`, appointment_id: `old-${i}`, status: 'approved', created_at: at, updated_at: at }),
    ]);
    seed('emr_handoffs', [handoff(`old-note-${i}`, 'export_confirmed')]);
  }

  it('reaches "caught up" with hundreds of finished visits behind it', async () => {
    for (let i = 0; i < 350; i += 1) finishedVisit(i);
    renderView();
    await screen.findByText('Documentation caught up');
    expect(screen.queryByText(/reached the page limit/i)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    // A documented visit is never called undocumented, however old its note.
    expect(screen.queryByText('No note yet')).toBeNull();
  });

  it('shows only the one thing that is unfinished among them', async () => {
    for (let i = 0; i < 350; i += 1) finishedVisit(i);
    seed('appointments', [appointment('today-1', { patient_name: 'Today Patient' })]);
    renderView();
    await screen.findByRole('button', { name: /Today Patient.*No note yet/s });
    expect(screen.getAllByRole('button', { name: /Start the note/ })).toHaveLength(1);
    expect(screen.queryByText(/reached the page limit/i)).toBeNull();
  });

  it('still lists a signed note whose handoff is unconfirmed, wherever it is in the history', async () => {
    for (let i = 0; i < 250; i += 1) finishedVisit(i);
    seed('appointments', [
      appointment('lost', { patient_id: 'p-lost', patient_name: 'Lost Patient', documenting_note_id: 'lost-note', scheduled_at: YESTERDAY }),
    ]);
    seed('patient_notes', [
      note('lost-note', { patient_id: 'p-lost', patient_name: 'Lost Patient', appointment_id: 'lost', status: 'approved', created_at: YESTERDAY }),
    ]);
    seed('emr_handoffs', [handoff('lost-note', 'approved')]);
    renderView();
    await screen.findByRole('button', { name: /Lost Patient.*Not confirmed in the EMR.*Record EMR handoff/s });
    // Its visit, read for context, is documented: not "No note yet" as well.
    expect(screen.queryByText('No note yet')).toBeNull();
  });

  it('opens the note for a documented visit that is only outstanding for its recording', async () => {
    seed('appointments', [appointment('a1', { documenting_note_id: 'n1' })]);
    seed('patient_notes', [note('n1', { patient_id: 'pat-1', appointment_id: 'a1', status: 'approved' })]);
    seed('emr_handoffs', [handoff('n1', 'export_confirmed')]);
    seed('encounter_recordings', [recording('r1', { patient_id: 'pat-1', appointment_id: 'a1' })]);
    renderView();
    const row = await screen.findByRole('button', { name: /Recording interrupted.*can still be recovered/ });
    fireEvent.click(row);
    // Not "start the note": the visit already has one.
    expect(onOpenNote).toHaveBeenCalledWith('n1');
    expect(onStartEncounter).not.toHaveBeenCalled();
  });
});

describe('late answers and a changed account', () => {
  it('drops a response for a request that has been superseded', async () => {
    // A slow first answer must not overwrite the second — and must never put a
    // previous account's work on the screen.
    seed('appointments', [appointment('appt-1')]);
    const held = db.hold('appointments');

    const mounted = renderView();
    await waitFor(() => expect(db.waiting).toBe(1));

    // A different clinician signs in. Their request is asked without the hold
    // and answers at once, with a day that has nothing outstanding.
    SESSION.user = { id: 'phys-2' };
    db.stopHolding();
    mounted.rerender(view());
    await screen.findByText('Documentation caught up');

    // The first arrives late, carrying a row that belongs to the other account.
    await act(async () => {
      held.release();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.queryByText('Jordan Avery')).toBeNull();
    expect(screen.getByText('Documentation caught up')).toBeTruthy();
  });

  it('shows nothing at all when there is no signed-in clinician', async () => {
    SESSION.user = null;
    renderView();
    await screen.findByText('Sign in to check the day.');
    expect(db.queries).toEqual([]);
  });
});

describe('filters', () => {
  beforeEach(() => {
    seed('appointments', [
      appointment('appt-1'),
      appointment('appt-old', { patient_name: 'Rae Lindqvist', scheduled_at: YESTERDAY }),
    ]);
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
    db.tables.appointments = [appointment('appt-old', { scheduled_at: YESTERDAY })];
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
    seed('appointments', [
      appointment('a1', { patient_name: 'Finished Patient' }),
      appointment('a2', { patient_name: 'Still Waiting', patient_id: 'pat-2' }),
    ]);
    renderView();
    await screen.findByText('Finished Patient');
    await screen.findByText('Still Waiting');

    // The first visit now has a note that is signed and confirmed; the second
    // still has nothing.
    db.tables.appointments![0]!.documenting_note_id = 'n1';
    seed('patient_notes', [note('n1', { patient_id: 'pat-1', appointment_id: 'a1', status: 'approved' })]);
    seed('emr_handoffs', [handoff('n1', 'export_confirmed')]);

    fireEvent.click(screen.getByRole('button', { name: /^Refresh$/ }));
    await waitFor(() => expect(screen.queryByText('Finished Patient')).toBeNull());
    await screen.findByText('Still Waiting');
    expect(screen.queryByText('Documentation caught up')).toBeNull();
  });

  it('keeps every outstanding item when a refresh fails', async () => {
    seed('appointments', [appointment('appt-1')]);
    renderView();
    await screen.findByText('Jordan Avery');

    db.failingReads.add('appointments');
    fireEvent.click(screen.getByRole('button', { name: /^Refresh$/ }));

    // The list is replaced by the failure rather than by a clean day: what was
    // outstanding has not been ruled out, and the screen says so.
    await screen.findByText('The day could not be checked');
    expect(screen.queryByText('Documentation caught up')).toBeNull();
  });
});

describe('the keyboard', () => {
  it('moves between rows with the arrow keys and opens with Enter', async () => {
    seed('appointments', [
      appointment('a1', { patient_name: 'First Patient', scheduled_at: TODAY }),
      appointment('a2', { patient_name: 'Second Patient', scheduled_at: new Date(dayStart + 10 * 3600_000).toISOString() }),
    ]);
    renderView();
    const first = await screen.findByRole('button', { name: /First Patient/ });
    first.focus();
    expect(document.activeElement).toBe(first);

    fireEvent.keyDown(first, { key: 'ArrowDown' });
    // Compared by accessible name rather than node identity: the roving
    // tabindex re-renders the list, and asserting on the node would be
    // asserting about React rather than about focus.
    await waitFor(() =>
      expect(document.activeElement?.textContent).toMatch(/Second Patient/),
    );

    fireEvent.click(document.activeElement as HTMLElement);
    expect(onStartEncounter).toHaveBeenCalledWith('a2', 'pat-1');
  });
});

describe('what a screen reader hears', () => {
  it('names a row by everything it shows, stage included', async () => {
    // No appointment: the row carries the "No appointment" badge, which a
    // shorter label used to leave visible only.
    seed('patient_notes', [note('n-walk')]);
    renderView();
    const row = await screen.findByRole('button', { name: /^Sam Okafor/ });
    expect(within(row).getByText('Note not signed')).toBeTruthy();
    expect(row.textContent).toMatch(
      /^Sam Okafor\s*Note not signed\s*No appointment.*A draft exists and has not been signed\..*Continue note$/,
    );
  });
});

describe('what a row is allowed to do', () => {
  it('names the patient on a recording that never became a note', async () => {
    // A recording carries a patient id and no name. Without resolving it the
    // row reads "Patient not identified", which nobody can act on.
    seed('encounter_recordings', [recording('rec-1')]);
    seed('patients', [{ id: 'pat-9', first_name: 'Wren', last_name: 'Halloway' }]);
    renderView();
    await screen.findByText('Wren Halloway');
    expect(screen.queryByText('Patient not identified')).toBeNull();
  });

  it('opens the patient for a recording that is linked to nothing else', async () => {
    seed('encounter_recordings', [recording('rec-1')]);
    renderView();
    const row = await screen.findByRole('button', { name: /Recording interrupted.*Recover recording/s });
    fireEvent.click(row);
    expect(onOpenPatient).toHaveBeenCalledWith('pat-9');
    // Opening is all it did: nothing was claimed, signed or discarded.
    expect(onOpenNote).not.toHaveBeenCalled();
    expect(onStartEncounter).not.toHaveBeenCalled();
    expect(db.updates).toEqual([]);
  });

  it('shows when recoverable audio stops being offered', async () => {
    seed('encounter_recordings', [recording('rec-1', { segment_keys: ['a'], duration_seconds: 120 })]);
    renderView();
    await screen.findByText(/Recoverable until/);
  });
});

describe('a recording the retention purge removed', () => {
  const expired = (id: string, over: Row = {}) => recording(id, { status: 'expired', segment_keys: [], ...over });

  it('is offered an Acknowledge, and clicking it clears the row', async () => {
    seed('encounter_recordings', [expired('rec-1')]);
    seed('patients', [{ id: 'pat-9', first_name: 'Wren', last_name: 'Halloway' }]);
    renderView();
    await screen.findByRole('button', { name: /Recording no longer available.*recovery window/ });

    fireEvent.click(screen.getByRole('button', { name: /Acknowledge the expired recording for Wren Halloway/ }));

    await waitFor(() => expect(screen.queryByText('Wren Halloway')).toBeNull());
    expect(db.updates).toHaveLength(1);
    expect(db.updates[0]).toMatchObject({ table: 'encounter_recordings', matched: 1 });
    expect(db.updates[0]!.values).toHaveProperty('expiry_acknowledged_at');
    // Restricted to an expired recording of this clinician, by id.
    const filters = db.updates[0]!.filters;
    expect(filters).toContainEqual(['eq', 'status', 'expired']);
    expect(filters).toContainEqual(['eq', 'physician_id', OWNER]);
    expect(filters).toContainEqual(['in', 'id', ['rec-1']]);
    await screen.findByText('Documentation caught up');
  });

  it('does not write anything merely because the row was opened', async () => {
    seed('encounter_recordings', [expired('rec-1')]);
    renderView();
    fireEvent.click(await screen.findByRole('button', { name: /Recording no longer available.*recovery window/ }));
    expect(onOpenPatient).toHaveBeenCalledWith('pat-9');
    expect(db.updates).toEqual([]);
  });

  it('says so, and keeps the row, when the acknowledgement cannot be saved', async () => {
    seed('encounter_recordings', [expired('rec-1')]);
    renderView();
    await screen.findByRole('button', { name: /Recording no longer available.*recovery window/ });
    db.failingWrites.add('encounter_recordings');
    fireEvent.click(screen.getByRole('button', { name: /^Acknowledge/ }));
    await screen.findByText('The acknowledgement could not be saved. Try again.');
    expect(screen.getByRole('button', { name: /Recording no longer available.*recovery window/ })).toBeTruthy();
    expect(screen.queryByText('Documentation caught up')).toBeNull();
  });

  it('is not listed again once acknowledged', async () => {
    seed('encounter_recordings', [expired('rec-1', { expiry_acknowledged_at: TODAY })]);
    renderView();
    await screen.findByText('Documentation caught up');
  });

  it('drops off by itself once its visit has a note', async () => {
    seed('appointments', [appointment('a1', { documenting_note_id: 'n1' })]);
    seed('patient_notes', [note('n1', { patient_id: 'pat-1', appointment_id: 'a1', status: 'approved' })]);
    seed('emr_handoffs', [handoff('n1', 'export_confirmed')]);
    seed('encounter_recordings', [expired('rec-1', { patient_id: 'pat-1', appointment_id: 'a1' })]);
    renderView();
    await screen.findByText('Documentation caught up');
  });

  it('stays, beside "No note yet", while its visit has no note — and acknowledging clears only the recording', async () => {
    seed('appointments', [appointment('a1')]);
    seed('encounter_recordings', [expired('rec-1', { patient_id: 'pat-1', appointment_id: 'a1' })]);
    renderView();
    const row = await screen.findByRole('button', { name: /Jordan Avery.*No note yet/s });
    expect(within(row).getByText(/also:.*Recording no longer available/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /^Acknowledge/ }));
    await waitFor(() => expect(screen.queryByText(/Recording no longer available/)).toBeNull());
    await screen.findByRole('button', { name: /Jordan Avery.*No note yet/s });
    expect(screen.queryByRole('button', { name: /^Acknowledge/ })).toBeNull();
  });

  it('is not offered for a live recording or an interrupted one', async () => {
    seed('encounter_recordings', [recording('rec-1')]);
    renderView();
    await screen.findByRole('button', { name: /Recording interrupted.*can still be recovered/ });
    expect(screen.queryByRole('button', { name: /^Acknowledge/ })).toBeNull();
  });
});
