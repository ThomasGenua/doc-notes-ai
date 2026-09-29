// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';

/**
 * What the hook asks the data API for, rather than what it draws.
 *
 * The first version read every visit and every note the clinician had ever
 * written and worked out the unfinished ones in the browser, which is why a
 * finished day stopped being finishable after about a hundred of either. These
 * tests hold the questions: only unfinished work is asked for; the ids that
 * follow are asked for in batches; and the row that keeps a "link unresolved"
 * possible — an unlinked note beside an undocumented visit — is still read.
 */

import { createFakeDb, type Row } from './finishDayFakeDb';

const db = createFakeDb();

vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: (table: string) => db.from(table) },
}));

const SESSION: { user: { id: string } | null } = { user: { id: 'phys-1' } };
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => SESSION }));

const { useFinishDay, FINISH_DAY_ID_BATCH, FINISH_DAY_PAGE_SIZE } = await import('./useFinishDay');
const { clinicToday, clinicDayRange } = await import('@/lib/clinicTime');

const DAY = clinicToday();
const dayStart = clinicDayRange(DAY).start.getTime();
const TODAY = new Date(dayStart + 9 * 3600_000).toISOString();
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
    patient_id: 'pat-1',
    patient_name: 'Jordan Avery',
    appointment_id: null,
    status: 'draft',
    created_at: TODAY,
    updated_at: TODAY,
    version: 1,
    ...over,
  };
}

const seed = (table: string, rows: Row[]) => {
  db.tables[table] = [...(db.tables[table] ?? []), ...rows];
};

/** The `in` lists sent to a table for a column. */
function listsFor(table: string, column: string): unknown[][] {
  return db
    .to(table)
    .flatMap((q) => q.filters.filter(([op, col]) => op === 'in' && col === column).map(([, , value]) => value as unknown[]));
}

async function loaded() {
  const hook = renderHook(() => useFinishDay(DAY));
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  return hook;
}

beforeEach(() => {
  db.reset();
  SESSION.user = { id: OWNER };
});
afterEach(cleanup);

describe('the first questions name unfinished work and nothing else', () => {
  it('asks for visits with no documenting note, unsigned notes, unconfirmed handoffs and open recordings', async () => {
    await loaded();

    const visits = db.to('appointments')[0]!;
    expect(visits.filters).toContainEqual(['eq', 'physician_id', OWNER]);
    expect(visits.filters).toContainEqual(['is', 'documenting_note_id', null]);
    expect(visits.filters).toContainEqual(['in', 'status', ['checked-in', 'in-room', 'with-provider', 'checkout', 'completed']]);
    expect(visits.limit).toBe(FINISH_DAY_PAGE_SIZE);

    const notes = db.to('patient_notes')[0]!;
    expect(notes.filters).toContainEqual(['in', 'status', ['draft', 'transcript_pending', 'soap_pending']]);
    expect(notes.limit).toBe(FINISH_DAY_PAGE_SIZE);

    const ledger = db.to('emr_handoffs')[0]!;
    expect(ledger.filters).toContainEqual(['neq', 'status', 'export_confirmed']);
    expect(ledger.limit).toBe(FINISH_DAY_PAGE_SIZE);

    const recordings = db.to('encounter_recordings')[0]!;
    expect(recordings.filters).toContainEqual(['in', 'status', ['recording', 'expired']]);
    // An acknowledged expired recording is not asked for again.
    expect(recordings.filters).toContainEqual(['is', 'expiry_acknowledged_at', null]);
  });

  it('reads nothing about finished visits, confirmed notes or acknowledged recordings', async () => {
    seed('appointments', [appointment('a1', { documenting_note_id: 'n1' })]);
    seed('patient_notes', [note('n1', { appointment_id: 'a1', status: 'approved' })]);
    seed('emr_handoffs', [{ note_id: 'n1', physician_id: OWNER, status: 'export_confirmed', created_at: TODAY }]);
    seed('encounter_recordings', [
      { id: 'r1', physician_id: OWNER, patient_id: 'pat-1', appointment_id: 'a1', segment_keys: [], duration_seconds: 0, status: 'expired', started_at: TODAY, updated_at: TODAY, expiry_acknowledged_at: TODAY },
    ]);
    const hook = await loaded();
    expect(hook.result.current.encounters).toEqual([]);
    expect(hook.result.current.complete).toBe(true);
    // Nothing was outstanding, so nothing was asked about by id.
    expect(listsFor('patient_notes', 'id')).toEqual([]);
    expect(listsFor('patient_notes', 'appointment_id')).toEqual([]);
    expect(listsFor('appointments', 'id')).toEqual([]);
    expect(db.to('note_drafts')).toEqual([]);
  });
});

describe('what follows is asked for by id, in batches', () => {
  it('never sends more than a batch of ids in one filter', async () => {
    const count = FINISH_DAY_PAGE_SIZE + 50;
    seed(
      'appointments',
      Array.from({ length: count }, (_, i) => appointment(`v-${String(i).padStart(3, '0')}`, { patient_id: `p-${i}`, scheduled_at: new Date(dayStart + 3600_000 + i * 1000).toISOString() })),
    );
    const hook = renderHook(() => useFinishDay(DAY));
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    // The first page is full, so it says so and offers to read on.
    expect(hook.result.current.complete).toBe(false);

    act(() => hook.result.current.loadMore());
    await waitFor(() => expect(hook.result.current.pageSize).toBe(2 * FINISH_DAY_PAGE_SIZE));
    await waitFor(() => expect(hook.result.current.complete).toBe(true));

    const lists = listsFor('patient_notes', 'appointment_id');
    expect(Math.max(...lists.map((list) => list.length))).toBeLessThanOrEqual(FINISH_DAY_ID_BATCH);
    // The last load asked about every one of the visits, split across batches.
    const lastLoad = lists.slice(-2);
    expect(lastLoad.map((list) => list.length).sort((a, b) => a - b)).toEqual([50, FINISH_DAY_ID_BATCH]);
    expect(new Set(lastLoad.flat()).size).toBe(count);
    expect(hook.result.current.encounters).toHaveLength(count);
  });

  it('asks for the autosaved edits of unsigned notes only, and never for their text', async () => {
    seed('patient_notes', [
      note('unsigned', { status: 'soap_pending' }),
      note('signed', { status: 'approved', patient_id: 'pat-2' }),
    ]);
    seed('emr_handoffs', [{ note_id: 'signed', physician_id: OWNER, status: 'approved', created_at: TODAY }]);
    await loaded();
    const drafts = db.to('note_drafts');
    expect(drafts).toHaveLength(1);
    expect(listsFor('note_drafts', 'note_id')).toEqual([['unsigned']]);
    expect(drafts[0]!.select).toBe('note_id, base_version, updated_at');
  });

  it('asks for the ledger status of signed notes by id, and for signed notes it found in the ledger', async () => {
    seed('patient_notes', [note('signed', { status: 'approved', patient_id: 'pat-2' })]);
    seed('emr_handoffs', [{ note_id: 'signed', physician_id: OWNER, status: 'export_attempted', created_at: TODAY }]);
    const hook = await loaded();
    expect(listsFor('patient_notes', 'id')).toEqual([['signed']]);
    expect(listsFor('emr_handoffs', 'note_id')).toEqual([['signed']]);
    expect(hook.result.current.encounters!.map((e) => e.outstanding)).toEqual([['not-in-emr']]);
  });

  it('does not treat a note as signed-and-unconfirmed just because the ledger has a row for it', async () => {
    // The ledger row belongs to a note that is not approved (it should not
    // happen, and must not produce a phantom row if it does).
    seed('patient_notes', [note('odd', { status: 'rejected', patient_id: 'pat-2' })]);
    seed('emr_handoffs', [{ note_id: 'odd', physician_id: OWNER, status: 'approved', created_at: TODAY }]);
    const hook = await loaded();
    expect(hook.result.current.encounters).toEqual([]);
  });
});

describe('the reads that keep the rest of the classifier honest', () => {
  it('reads the notes filed against an undocumented visit, so a rejected one is still reported', async () => {
    seed('appointments', [appointment('a1')]);
    seed('patient_notes', [note('rejected-1', { appointment_id: 'a1', status: 'rejected' })]);
    const hook = await loaded();
    expect(listsFor('patient_notes', 'appointment_id')).toEqual([['a1']]);
    const [row] = hook.result.current.encounters!;
    expect(row!.stage).toBe('not-documented');
    expect(row!.hadRejectedNote).toBe(true);
  });

  it('reads the same patient\'s unlinked notes that day, so an ambiguity is not mistaken for a walk-in', async () => {
    seed('appointments', [appointment('a1', { patient_id: 'pat-1' })]);
    // Signed and confirmed, and filed against no visit: invisible to any
    // question about unfinished work, and exactly what the classifier must see.
    seed('patient_notes', [note('loose', { patient_id: 'pat-1', status: 'approved' })]);
    seed('emr_handoffs', [{ note_id: 'loose', physician_id: OWNER, status: 'export_confirmed', created_at: TODAY }]);
    const hook = await loaded();
    const stagesOf = hook.result.current.encounters!.map((e) => [e.key, e.outstanding]);
    expect(stagesOf).toContainEqual(['appointment:a1', ['not-documented']]);
    expect(stagesOf).toContainEqual(['note:loose', ['needs-link']]);
  });

  it('does not read unlinked notes of patients who have nothing undocumented', async () => {
    seed('patient_notes', [note('loose', { patient_id: 'pat-7', status: 'approved' })]);
    seed('emr_handoffs', [{ note_id: 'loose', physician_id: OWNER, status: 'export_confirmed', created_at: TODAY }]);
    const hook = await loaded();
    expect(listsFor('patient_notes', 'patient_id')).toEqual([]);
    expect(hook.result.current.encounters).toEqual([]);
  });

  it('bounds the unlinked-notes read to the days of the visits', async () => {
    seed('appointments', [appointment('a1')]);
    await loaded();
    const unlinked = db.to('patient_notes').find((q) => q.filters.some(([, col]) => col === 'patient_id'))!;
    expect(unlinked.filters).toContainEqual(['is', 'appointment_id', null]);
    const ops = unlinked.filters.map(([op, col]) => `${op}:${col}`);
    expect(ops).toContain('gte:created_at');
    expect(ops).toContain('lt:created_at');
  });

  it('reads a documented visit that a recording points at, so it is not called undocumented', async () => {
    seed('appointments', [appointment('a1', { documenting_note_id: 'n1' })]);
    seed('encounter_recordings', [
      { id: 'r1', physician_id: OWNER, patient_id: 'pat-1', appointment_id: 'a1', segment_keys: ['k'], duration_seconds: 60, status: 'recording', started_at: TODAY, updated_at: TODAY, expiry_acknowledged_at: null },
    ]);
    const hook = await loaded();
    expect(listsFor('appointments', 'id')).toEqual([['a1']]);
    const outstanding = hook.result.current.encounters!.flatMap((e) => e.outstanding);
    expect(outstanding).not.toContain('not-documented');
  });
});

describe('completeness', () => {
  it('is complete when every first-page question came back short', async () => {
    seed('appointments', [appointment('a1')]);
    const hook = await loaded();
    expect(hook.result.current.allSourcesRead).toBe(true);
    expect(hook.result.current.complete).toBe(true);
  });

  it('is not complete when a first-page question came back full', async () => {
    seed(
      'patient_notes',
      Array.from({ length: FINISH_DAY_PAGE_SIZE }, (_, i) => note(`n-${i}`, { patient_id: `p-${i}` })),
    );
    const hook = await loaded();
    expect(hook.result.current.complete).toBe(false);
    expect(hook.result.current.sources.find((s) => s.name === 'notes')!.complete).toBe(false);
  });

  it('is not readable when any read fails, and shows no list', async () => {
    db.failingReads.add('note_drafts');
    seed('patient_notes', [note('n1', { status: 'soap_pending' })]);
    const hook = await loaded();
    expect(hook.result.current.allSourcesRead).toBe(false);
    expect(hook.result.current.encounters).toBeNull();
    expect(hook.result.current.sources.find((s) => s.name === 'drafts')!.error).toMatch(/Autosaved edits/);
  });
});

describe('acknowledging an expired recording', () => {
  const expired = (id: string): Row => ({
    id, physician_id: OWNER, patient_id: 'pat-1', appointment_id: null, segment_keys: [], duration_seconds: 0,
    status: 'expired', started_at: TODAY, updated_at: TODAY, expiry_acknowledged_at: null,
  });

  it('writes the acknowledgement for the named recordings, and reloads without them', async () => {
    seed('encounter_recordings', [expired('r1'), expired('r2')]);
    const hook = await loaded();
    expect(hook.result.current.encounters).toHaveLength(2);

    let saved = false;
    await act(async () => {
      saved = await hook.result.current.acknowledgeExpired(['r1']);
    });
    expect(saved).toBe(true);
    expect(db.updates).toHaveLength(1);
    expect(db.updates[0]!.matched).toBe(1);
    expect(db.tables.encounter_recordings!.find((r) => r.id === 'r1')!.expiry_acknowledged_at).toBeTruthy();
    expect(db.tables.encounter_recordings!.find((r) => r.id === 'r2')!.expiry_acknowledged_at).toBeNull();
    await waitFor(() => expect(hook.result.current.encounters).toHaveLength(1));
  });

  it('only ever touches an expired recording of the signed-in clinician', async () => {
    seed('encounter_recordings', [
      { ...expired('mine'), status: 'recording', segment_keys: ['k'] },
      { ...expired('theirs'), physician_id: 'phys-2' },
    ]);
    const hook = await loaded();
    await act(async () => {
      await hook.result.current.acknowledgeExpired(['mine', 'theirs']);
    });
    expect(db.updates[0]!.matched).toBe(0);
    expect(db.tables.encounter_recordings!.every((r) => r.expiry_acknowledged_at === null)).toBe(true);
  });

  it('reports failure without pretending it worked', async () => {
    seed('encounter_recordings', [expired('r1')]);
    const hook = await loaded();
    db.failingWrites.add('encounter_recordings');
    let saved = true;
    await act(async () => {
      saved = await hook.result.current.acknowledgeExpired(['r1']);
    });
    expect(saved).toBe(false);
    expect(hook.result.current.encounters).toHaveLength(1);
  });

  it('does nothing for an empty list', async () => {
    const hook = await loaded();
    let saved = true;
    await act(async () => {
      saved = await hook.result.current.acknowledgeExpired([]);
    });
    expect(saved).toBe(false);
    expect(db.updates).toEqual([]);
  });
});
