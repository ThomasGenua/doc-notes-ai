/**
 * How much of a chart a merge moves, counted before anyone confirms it.
 *
 * "Merge" on its own says nothing about what changes hands. Six counts —
 * notes, vitals, appointments, prescriptions, lab results, documents — turn
 * "these two look alike" into "and here is what will move", which is the last
 * thing worth seeing before a step that cannot be undone.
 */
export type MergeCountKey = 'notes' | 'vitals' | 'appointments' | 'prescriptions' | 'labResults' | 'documents';

export type MergeCounts = Record<MergeCountKey, number>;

export const MERGE_COUNT_TABLES: ReadonlyArray<readonly [MergeCountKey, string]> = [
  ['notes', 'patient_notes'],
  ['vitals', 'vitals'],
  ['appointments', 'appointments'],
  ['prescriptions', 'prescriptions'],
  ['labResults', 'lab_results'],
  ['documents', 'patient_documents'],
];

export interface CountClient {
  from(table: string): {
    select(columns: string, options: { count: 'exact'; head: true }): {
      eq(column: string, value: string): PromiseLike<{ count: number | null; error: { message: string } | null }>;
    };
  };
}

export const emptyMergeCounts = (): MergeCounts => ({
  notes: 0,
  vitals: 0,
  appointments: 0,
  prescriptions: 0,
  labResults: 0,
  documents: 0,
});

export function addMergeCounts(a: MergeCounts, b: MergeCounts): MergeCounts {
  const out = emptyMergeCounts();
  for (const [key] of MERGE_COUNT_TABLES) out[key] = a[key] + b[key];
  return out;
}

/** Counts per chart, or an error if any count could not be read: a partial total would understate what moves. */
export interface MergeCountResult {
  /** Set when any count could not be read; the counts are then not to be trusted. */
  error: string | null;
  perPatient: Record<string, MergeCounts>;
  total: MergeCounts;
}

export async function countRecordsToMove(client: CountClient, patientIds: readonly string[]): Promise<MergeCountResult> {
  const perPatient: Record<string, MergeCounts> = {};
  let total = emptyMergeCounts();

  for (const id of patientIds) {
    const counts = emptyMergeCounts();
    const results = await Promise.all(
      MERGE_COUNT_TABLES.map(async ([key, table]) => {
        try {
          const { count, error } = await client.from(table).select('id', { count: 'exact', head: true }).eq('patient_id', id);
          return { key, count, error };
        } catch (err) {
          return { key, count: null, error: { message: err instanceof Error ? err.message : String(err) } };
        }
      }),
    );
    for (const { key, count, error } of results) {
      if (error) return { error: error.message, perPatient: {}, total: emptyMergeCounts() };
      counts[key] = count ?? 0;
    }
    perPatient[id] = counts;
    total = addMergeCounts(total, counts);
  }

  return { error: null, perPatient, total };
}
