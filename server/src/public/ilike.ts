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
