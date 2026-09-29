import { describe, expect, it } from 'vitest';
import { format } from 'date-fns';
import { fetchPatients, patientFromRow, type PatientRowShape } from './patientRows';

const row = (over: Partial<PatientRowShape> = {}): PatientRowShape => ({
  id: 'p1', first_name: 'Ada', last_name: 'Okoye', date_of_birth: '1962-04-11', gender: 'Female', phone: null, email: null,
  address: null, allergies: null, medical_history: null, current_medications: null, emergency_contact_name: null,
  emergency_contact_phone: null, created_at: '2024-01-01T00:00:00Z', updated_at: '2024-01-02T00:00:00Z', archived_at: null,
  archive_reason: null, legal_hold: false, retention_until: '2033-12-31', photo_url: 'doc-1/photo.jpg', ...over,
});

describe('a chart from its row', () => {
  it('keeps the date of birth and retention date on the day they were stored', () => {
    const patient = patientFromRow(row());
    // new Date('1962-04-11') would read as the 10th in Toronto.
    expect(format(patient.dateOfBirth!, 'yyyy-MM-dd')).toBe('1962-04-11');
    expect(format(patient.retentionUntil!, 'yyyy-MM-dd')).toBe('2033-12-31');
  });

  it('carries the photo, so saving the chart does not erase it', () => {
    expect(patientFromRow(row()).photoUrl).toBe('doc-1/photo.jpg');
    expect(patientFromRow(row({ photo_url: null })).photoUrl).toBeUndefined();
  });

  it('carries the hold and archive state', () => {
    const patient = patientFromRow(row({ legal_hold: true, archived_at: '2025-01-01T00:00:00Z', archive_reason: 'moved' }));
    expect(patient.legalHold).toBe(true);
    expect(patient.archiveReason).toBe('moved');
    expect(patient.archivedAt).toBeInstanceOf(Date);
  });

  it('turns empty columns into empty lists and undefined', () => {
    const patient = patientFromRow(row({ date_of_birth: null, retention_until: null }));
    expect(patient.allergies).toEqual([]);
    expect(patient.dateOfBirth).toBeUndefined();
    expect(patient.retentionUntil).toBeUndefined();
  });
});

describe('loading every chart', () => {
  function client(total: number, failAt?: number) {
    const calls: Array<{ archived: boolean; range: [number, number]; orders: string[] }> = [];
    const all = Array.from({ length: total }, (_, i) => row({ id: `p${i}`, last_name: `L${i}` }));
    const make = (archived: boolean) => {
      const orders: string[] = [];
      const query = {
        order: (column: string) => { orders.push(column); return query; },
        range: async (from: number, to: number) => {
          calls.push({ archived, range: [from, to], orders: [...orders] });
          if (failAt !== undefined && from >= failAt) return { data: null, error: { message: 'boom' } };
          return { data: all.slice(from, Math.min(to, from + 999) + 1), error: null };
        },
      };
      return query;
    };
    return {
      calls,
      from: () => ({
        select: () => ({
          eq: () => Object.assign(make(true), { is: () => make(false) }),
        }),
      }),
    };
  }

  it('reads past the first thousand', async () => {
    const c = client(2400);
    const result = await fetchPatients(c as never, 'doc');
    expect(result.error).toBeNull();
    expect(result.data).toHaveLength(2400);
    expect(c.calls.map((x) => x.range)).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
    // Ordered by name, then id, so pages neither repeat nor skip.
    expect(c.calls[0]!.orders).toEqual(['last_name', 'id']);
    expect(c.calls.every((x) => x.archived === false)).toBe(true);
  });

  it('includes archived charts only when asked', async () => {
    const c = client(3);
    await fetchPatients(c as never, 'doc', { includeArchived: true });
    expect(c.calls[0]!.archived).toBe(true);
  });

  it('reports a failure, and no charts, instead of a short list', async () => {
    const result = await fetchPatients(client(2400, 1000) as never, 'doc');
    expect(result.data).toBeNull();
    expect(result.error?.message).toBe('boom');
  });
});
