import { describe, it, expect, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

const { parseLegacySavedSearches } = await import('./savedSearches');

/**
 * The parser runs once per browser, on the only copy of the data, and then the
 * key is deleted. A dropped entry here is a saved search that silently does not
 * survive the upgrade.
 */
describe('parseLegacySavedSearches', () => {
  it('carries a well-formed entry across', () => {
    const out = parseLegacySavedSearches([
      { query: 'Okonkwo', count: 4, lastUsed: '2026-08-01T10:00:00.000Z' },
    ]);
    expect(out).toEqual([
      { query: 'Okonkwo', count: 4, lastUsed: new Date('2026-08-01T10:00:00.000Z') },
    ]);
  });

  it('keeps the good entries when one is malformed', () => {
    const out = parseLegacySavedSearches([
      { query: 'a', count: 1 },
      null,
      'nonsense',
      { count: 3 },
      { query: 'b', count: 2 },
    ]);
    expect(out.map((s) => s.query)).toEqual(['a', 'b']);
  });

  it('drops an entry with no query, since the query is the whole content', () => {
    expect(parseLegacySavedSearches([{ query: '   ', count: 2 }])).toEqual([]);
  });

  it('deduplicates, because the table has one row per query per clinician', () => {
    // Two rows with the same query would violate the unique index and fail the
    // whole upsert, losing every search rather than one.
    const out = parseLegacySavedSearches([
      { query: 'Okonkwo', count: 1 },
      { query: 'Okonkwo', count: 9 },
    ]);
    expect(out).toHaveLength(1);
  });

  it('trims, so " name" and "name" do not become two rows', () => {
    const out = parseLegacySavedSearches([{ query: '  Okonkwo  ', count: 1 }, { query: 'Okonkwo', count: 1 }]);
    expect(out).toHaveLength(1);
    expect(out[0].query).toBe('Okonkwo');
  });

  it('defaults a missing or nonsensical count to 1 rather than dropping the row', () => {
    expect(parseLegacySavedSearches([{ query: 'a' }])[0].count).toBe(1);
    expect(parseLegacySavedSearches([{ query: 'a', count: -3 }])[0].count).toBe(1);
    expect(parseLegacySavedSearches([{ query: 'a', count: 'many' }])[0].count).toBe(1);
  });

  it('falls back to now for an unparseable timestamp', () => {
    // The date only orders a list; the query is what must survive.
    const out = parseLegacySavedSearches([{ query: 'a', count: 1, lastUsed: 'last Tuesday' }]);
    expect(out).toHaveLength(1);
    expect(Number.isNaN(out[0].lastUsed.getTime())).toBe(false);
  });

  it('survives the shapes storage holds when something has gone wrong', () => {
    expect(parseLegacySavedSearches(null)).toEqual([]);
    expect(parseLegacySavedSearches(undefined)).toEqual([]);
    expect(parseLegacySavedSearches({})).toEqual([]);
    expect(parseLegacySavedSearches('[]')).toEqual([]);
  });
});
