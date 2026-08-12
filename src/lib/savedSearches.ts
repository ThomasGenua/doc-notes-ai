import { supabase } from '@/integrations/supabase/client';

/**
 * Saved global-search queries, in Postgres rather than in the browser.
 *
 * These lived in localStorage under 'ehr_saved_searches' and were listed in
 * phiStorage.ts as retained-and-exposed — not purged at sign-out, because the
 * browser held the only copy and deleting a clinician's saved searches every
 * time they signed off is its own failure.
 *
 * The exposure that bought was real. Global search is how a clinician reaches
 * a chart here, so a saved search is usually a patient's name, and a clinician
 * saves the ones they return to — which selects for the patients they see
 * most. That list sat readable from the developer console on whatever
 * workstation they used, outside RLS and absent from the audit trail, for
 * whoever sat down next.
 *
 * With a table behind it the browser copy is redundant, so the key moves to
 * PURGED_BROWSER_STORES and is cleared at sign-out like the rest.
 */

export const LEGACY_SAVED_SEARCHES_KEY = 'ehr_saved_searches';

export interface SavedSearch {
  query: string;
  count: number;
  lastUsed: Date;
}

/** Maps a database row to what the search UI renders. */
function toSavedSearch(row: { query: string; use_count: number; last_used_at: string }): SavedSearch {
  return {
    query: row.query,
    count: row.use_count,
    lastUsed: new Date(row.last_used_at),
  };
}

export async function loadSavedSearches(): Promise<SavedSearch[]> {
  const { data, error } = await supabase
    .from('saved_searches')
    .select('query, use_count, last_used_at')
    .order('last_used_at', { ascending: false });

  if (error) return [];
  return (data ?? []).map(toSavedSearch);
}

/**
 * Saves a query, or bumps the count if it is already saved.
 *
 * Written as a read-then-write rather than an upsert with an increment because
 * the count is cosmetic ordering material — a lost increment under a race
 * costs nothing, and the alternative is a stored procedure for a number that
 * decides list order.
 */
export async function saveSearch(physicianId: string, query: string): Promise<void> {
  const trimmed = query.trim();
  if (!trimmed) return;

  const { data: existing } = await supabase
    .from('saved_searches')
    .select('id, use_count')
    .eq('physician_id', physicianId)
    .eq('query', trimmed)
    .maybeSingle();

  if (existing) {
    await supabase
      .from('saved_searches')
      .update({ use_count: (existing.use_count ?? 0) + 1, last_used_at: new Date().toISOString() })
      .eq('id', existing.id);
    return;
  }

  await supabase.from('saved_searches').insert({
    physician_id: physicianId,
    query: trimmed,
    use_count: 1,
    last_used_at: new Date().toISOString(),
  });
}

export async function removeSavedSearch(physicianId: string, query: string): Promise<void> {
  await supabase
    .from('saved_searches')
    .delete()
    .eq('physician_id', physicianId)
    .eq('query', query);
}

/**
 * Parses the pre-migration browser value, discarding what cannot be used.
 *
 * Separated from the network call so the parsing — the part that runs once per
 * browser with no second chance — is testable without a database.
 */
export function parseLegacySavedSearches(raw: unknown): SavedSearch[] {
  if (!Array.isArray(raw)) return [];

  const seen = new Set<string>();
  const out: SavedSearch[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const row = entry as Record<string, unknown>;

    const query = typeof row.query === 'string' ? row.query.trim() : '';
    if (!query || seen.has(query)) continue;
    seen.add(query);

    const count = Number(row.count);
    const lastUsed = row.lastUsed ? new Date(row.lastUsed as string) : new Date();

    out.push({
      query,
      count: Number.isFinite(count) && count > 0 ? Math.floor(count) : 1,
      // An unparseable timestamp becomes "now" rather than dropping the row:
      // the query is the content worth keeping, and the date only orders a list.
      lastUsed: Number.isNaN(lastUsed.getTime()) ? new Date() : lastUsed,
    });
  }

  return out;
}

/**
 * Moves the browser's saved searches into the database, once.
 *
 * Automatic rather than prompted, unlike the vaccine-lot import. The two differ
 * in what a wrong answer costs: a vaccine lot on a shared workstation might
 * belong to a colleague and adopting it silently would corrupt someone's stock
 * count, whereas a saved search is a string this clinician typed into their own
 * session and the worst case is inheriting a colleague's saved query — visible,
 * harmless, and removable with the existing delete button.
 *
 * The local key is cleared only after every row has been written. Returns the
 * number imported so the caller can refresh.
 */
export async function importLegacySavedSearches(physicianId: string): Promise<number> {
  let legacy: SavedSearch[];
  try {
    const raw = localStorage.getItem(LEGACY_SAVED_SEARCHES_KEY);
    if (!raw) return 0;
    legacy = parseLegacySavedSearches(JSON.parse(raw));
  } catch {
    return 0;
  }

  if (legacy.length === 0) {
    // Nothing usable in it, so the key is just an exposed remnant.
    try { localStorage.removeItem(LEGACY_SAVED_SEARCHES_KEY); } catch { /* ignore */ }
    return 0;
  }

  const { error } = await supabase.from('saved_searches').upsert(
    legacy.map((s) => ({
      physician_id: physicianId,
      query: s.query,
      use_count: s.count,
      last_used_at: s.lastUsed.toISOString(),
    })),
    { onConflict: 'physician_id,query' },
  );

  // Left in place on failure. Clearing it would destroy the only copy of the
  // thing the import just failed to move.
  if (error) return 0;

  try { localStorage.removeItem(LEGACY_SAVED_SEARCHES_KEY); } catch { /* ignore */ }
  return legacy.length;
}
