import { describe, expect, it } from 'vitest';
import { countRecordsToMove } from './patientMergeCounts';

function client(rows: Record<string, Record<string, number>>, failOn?: string) {
  const asked: string[] = [];
  return {
    asked,
    from: (table: string) => ({
      select: (_columns: string, options: { count: 'exact'; head: true }) => {
        expect(options).toEqual({ count: 'exact', head: true });
        return {
          eq: async (column: string, value: string) => {
            expect(column).toBe('patient_id');
            asked.push(`${table}:${value}`);
            if (table === failOn) return { count: null, error: { message: `${table} unavailable` } };
            return { count: rows[value]?.[table] ?? 0, error: null };
          },
        };
      },
    }),
  };
}

describe('counting what a merge moves', () => {
  it('counts each kind of record per chart and in total', async () => {
    const c = client({
      dup1: { patient_notes: 3, vitals: 2, appointments: 1, prescriptions: 4, lab_results: 5, patient_documents: 6 },
      dup2: { patient_notes: 1, vitals: 1 },
    });
    const result = await countRecordsToMove(c, ['dup1', 'dup2']);
    expect(result.error).toBeNull();
    expect(result.perPatient['dup1']).toEqual({ notes: 3, vitals: 2, appointments: 1, prescriptions: 4, labResults: 5, documents: 6 });
    expect(result.total).toEqual({ notes: 4, vitals: 3, appointments: 1, prescriptions: 4, labResults: 5, documents: 6 });
    expect(c.asked).toHaveLength(12);
  });

  it('fails as a whole rather than understating a count it could not read', async () => {
    const result = await countRecordsToMove(client({ dup1: { patient_notes: 3 } }, 'vitals'), ['dup1']);
    expect(result.error).toBe('vitals unavailable');
  });

  it('treats a missing count as none', async () => {
    const result = await countRecordsToMove(client({}), ['dup1']);
    expect(result.error).toBeNull();
    expect(result.total.notes).toBe(0);
  });
});
