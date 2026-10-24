import { beforeEach, describe, expect, it, vi } from 'vitest';

const rowsByTable: Record<string, unknown[]> = {};
const queried: Array<{ table: string; filters: Array<[string, ...unknown[]]> }> = [];
let failTable: string | null = null;
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      const call = { table, filters: [] as Array<[string, ...unknown[]]> };
      queried.push(call);
      const chain: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'gte', 'lt', 'in', 'order']) {
        chain[method] = (...args: unknown[]) => { call.filters.push([method, ...args]); return chain; };
      }
      chain.then = (resolve: (v: unknown) => void) => resolve(failTable === table
        ? { data: null, error: { message: 'down' } }
        : { data: rowsByTable[table] ?? [], error: null });
      return chain;
    },
  },
}));

const { fetchLinkableVisits, pickVisitToAutoLink } = await import('./visitLink');

const visit = (id: string, status: string, over: Record<string, unknown> = {}) =>
  ({ id, patient_id: 'pat-1', scheduled_at: '2026-09-29T14:00:00Z', status, appointment_type: 'follow-up', ...over });

beforeEach(() => {
  for (const key of Object.keys(rowsByTable)) delete rowsByTable[key];
  queried.length = 0;
  failTable = null;
});

describe('pickVisitToAutoLink', () => {
  const v = (id: string, status: string) => ({ id, patientId: 'pat-1', scheduledAt: new Date(), status, appointmentType: 'follow-up' });

  it('links the only visit that is under way', () => {
    expect(pickVisitToAutoLink([v('a', 'with-provider')])?.id).toBe('a');
    expect(pickVisitToAutoLink([v('a', 'completed'), v('b', 'in-room')])?.id).toBe('b');
  });

  it('does not guess between two, or link a visit that is already over', () => {
    expect(pickVisitToAutoLink([v('a', 'in-room'), v('b', 'checked-in')])).toBeNull();
    expect(pickVisitToAutoLink([v('a', 'completed')])).toBeNull();
    expect(pickVisitToAutoLink([])).toBeNull();
  });
});

describe('fetchLinkableVisits', () => {
  const args = { physicianId: 'phys-1', patientId: 'pat-1', when: new Date('2026-09-29T15:00:00Z') };

  it('offers this patient\'s seen visits of that clinic day that no other note documents', async () => {
    rowsByTable.appointments = [visit('a1', 'completed'), visit('a2', 'in-room', { scheduled_at: '2026-09-29T18:00:00Z' })];
    rowsByTable.patient_notes = [{ id: 'other-note', appointment_id: 'a1', status: 'soap_pending' }];
    const visits = await fetchLinkableVisits(args);
    expect(visits.map(x => x.id)).toEqual(['a2']);
    const appointments = queried.find(q => q.table === 'appointments')!;
    expect(appointments.filters).toContainEqual(['eq', 'patient_id', 'pat-1']);
    expect(appointments.filters).toContainEqual(['eq', 'physician_id', 'phys-1']);
    // Only visits where the patient was seen, and only that clinic day.
    expect(appointments.filters.find(f => f[0] === 'in')?.[2]).toEqual(['checked-in', 'in-room', 'with-provider', 'checkout', 'completed']);
    const range = appointments.filters.filter(f => f[0] === 'gte' || f[0] === 'lt').map(f => f[2]);
    expect(range).toEqual(['2026-09-29T04:00:00.000Z', '2026-09-30T04:00:00.000Z']);
  });

  it('keeps offering the visit the note being edited already documents', async () => {
    rowsByTable.appointments = [visit('a1', 'completed')];
    rowsByTable.patient_notes = [{ id: 'this-note', appointment_id: 'a1', status: 'soap_pending' }];
    expect((await fetchLinkableVisits({ ...args, ownNoteId: 'this-note' })).map(x => x.id)).toEqual(['a1']);
  });

  it('does not count a rejected note as documenting a visit', async () => {
    rowsByTable.appointments = [visit('a1', 'completed')];
    rowsByTable.patient_notes = [{ id: 'rejected-note', appointment_id: 'a1', status: 'rejected' }];
    expect((await fetchLinkableVisits(args)).map(x => x.id)).toEqual(['a1']);
  });

  it('returns nothing rather than a guess when either read fails', async () => {
    rowsByTable.appointments = [visit('a1', 'completed')];
    failTable = 'patient_notes';
    expect(await fetchLinkableVisits(args)).toEqual([]);
    failTable = 'appointments';
    expect(await fetchLinkableVisits(args)).toEqual([]);
  });

  it('reads no notes when there are no visits', async () => {
    await fetchLinkableVisits(args);
    expect(queried.map(q => q.table)).toEqual(['appointments']);
  });
});
