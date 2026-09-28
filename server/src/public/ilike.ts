/**
 * ILIKE metacharacters, escaped so they match themselves.
 *
 * The public directory requires a city, region, or specialty so a request
 * cannot dump every opted-in listing. That rule is void if the filter is
 * `%` or `_`: those are wildcards, and `ILIKE '%' || $1 || '%'` then matches
 * every row. A search for a percent sign has to search for a percent sign.
 */
export function escapeIlike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * A directory filter has to name something. One character — `a`, `%`, `_` —
 * matches nearly every listing, which is the dump the route refuses when
 * no filter is sent at all. Two characters is the length of a province code.
 */
export function directorySearchTerm(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().slice(0, 200);
  return trimmed.length >= 2 ? trimmed : null;
}
