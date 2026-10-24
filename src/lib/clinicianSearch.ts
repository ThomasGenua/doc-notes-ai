/**
 * ILIKE metacharacters, escaped so they match themselves.
 *
 * The same rule as `server/src/public/ilike.ts`. A search box that wraps the
 * query in `%…%` otherwise treats `%` and `_` as wildcards, and a search for
 * `%` lists every chart.
 */
export function escapeIlike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * A contains-pattern for clinician search, or null when the query is too
 * short to run. One character, or a lone wildcard, is not a search.
 */
export function clinicianSearchPattern(raw: string): string | null {
  const trimmed = raw.trim().slice(0, 200);
  if (trimmed.length < 2) return null;
  return `%${escapeIlike(trimmed)}%`;
}
