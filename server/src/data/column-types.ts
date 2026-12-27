/**
 * Which columns are json or jsonb, so a value bound to one is sent as JSON.
 *
 * node-pg serialises a JavaScript ARRAY into a Postgres array literal —
 * `{"a","b"}` — which is correct for a real array column like
 * `patients.allergies text[]` and is not JSON. Bound to a jsonb column,
 * Postgres tries to parse that literal as JSON and fails with
 * `invalid input syntax for type json`, complaining that it expected `:` and
 * found `,`.
 *
 * So the data route could write jsonb only by accident: a plain OBJECT happens
 * to work, because node-pg stringifies objects, while an ARRAY never did. That
 * is why attaching a drafted note failed — `patient_notes.sections` is a jsonb
 * array of the note's sections, and every attach 400'd once a template had
 * split the note up. `transcript_turns` is the same shape and would have failed
 * next, as would `custom_forms.fields`.
 *
 * Guessing from the value is not good enough — an array is a legitimate value
 * for both kinds of column, and the two need opposite encodings. The catalog is
 * the only thing that actually knows, so it is read once and cached.
 */
let cache: Promise<Map<string, Set<string>>> | null = null;

async function load(): Promise<Map<string, Set<string>>> {
  // Imported here rather than at module scope so that encodeJson — which is
  // pure and is most of what is worth testing — can be exercised without a
  // database or the environment config that opening one validates.
  const { withoutActor } = await import('../db.js');

  return withoutActor(async (tx) => {
    const { rows } = await tx.query(
      `SELECT table_name, column_name
         FROM information_schema.columns
        WHERE table_schema = 'public' AND data_type IN ('json', 'jsonb')`,
    );
    const map = new Map<string, Set<string>>();
    for (const row of rows as Array<{ table_name: string; column_name: string }>) {
      let columns = map.get(row.table_name);
      if (!columns) map.set(row.table_name, (columns = new Set()));
      columns.add(row.column_name);
    }
    return map;
  });
}

export function jsonColumns(): Promise<Map<string, Set<string>>> {
  // A failed load must not be cached, or one transient error at boot leaves
  // every jsonb write broken until the process restarts.
  if (!cache) {
    cache = load().catch((err) => {
      cache = null;
      throw err;
    });
  }
  return cache;
}

/** Test seam: forget the cached catalog. */
export function resetJsonColumns(): void {
  cache = null;
}

/**
 * Encodes a row's values for binding.
 *
 * Only json/jsonb columns are touched, and only when the value is not already
 * a string — a caller that sent JSON text meant it, and re-encoding would store
 * a JSON string containing JSON.
 */
export function encodeJson(
  table: string,
  row: Record<string, unknown>,
  map: Map<string, Set<string>>,
): Record<string, unknown> {
  const jsonish = map.get(table);
  if (!jsonish) return row;

  // Object.fromEntries defines own properties only, so a column named like
  // __proto__ becomes an ordinary key instead of walking the prototype chain.
  return Object.fromEntries(
    Object.entries(row).map(([column, value]) => [
      column,
      jsonish.has(column) && value !== null && value !== undefined && typeof value !== 'string'
        ? JSON.stringify(value)
        : value,
    ]),
  );
}
