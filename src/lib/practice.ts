import { api } from '@/lib/api/client';

/**
 * Which practice a clinician belongs to.
 *
 * Four call sites used to answer this with `practices.owner_id = <user>`.
 * There is no such column and never was — `practices` is linked to users
 * through `practice_members`, which is what every RLS policy on the table
 * uses. Those queries returned a 500 on every call, and the two that swallowed
 * the error (the jurisdiction hook, the EDI exporter) did so silently.
 *
 * So the resolution lives here once, rather than being re-invented per screen.
 * The ranking below is the only part with a real decision in it, and it is
 * separated out so it can be tested without a database.
 */

/** Roles as `practice_members.role` constrains them, best claim first. */
export const MEMBERSHIP_PRECEDENCE = ['owner', 'admin', 'provider', 'staff'] as const;

export interface MembershipRow {
  practice_id: string;
  role: string | null;
  is_active?: boolean | null;
  joined_at?: string | null;
}

function rank(role: string | null): number {
  const index = (MEMBERSHIP_PRECEDENCE as readonly string[]).indexOf(role ?? '');
  // An unrecognised role sorts last rather than first. The alternative — a
  // role the schema's CHECK does not allow winning over a real 'owner' row —
  // would pick a practice on the strength of data nobody meant to write.
  return index === -1 ? MEMBERSHIP_PRECEDENCE.length : index;
}

/**
 * The membership that decides "your practice" when there is more than one.
 *
 * Inactive rows are excluded outright: `is_active = false` is how a departure
 * is recorded, and a clinician who has left a clinic must not still be billing
 * under its jurisdiction.
 *
 * Ties break toward the earliest join. Someone who covers a second clinic one
 * day a week should keep the settings of the practice they actually work in,
 * and length of membership is the only signal available here to say which that
 * is.
 */
export function preferredMembership(rows: readonly MembershipRow[]): MembershipRow | null {
  const active = rows.filter((row) => row.is_active !== false && Boolean(row.practice_id));
  if (active.length === 0) return null;

  return [...active].sort((a, b) => {
    const byRole = rank(a.role) - rank(b.role);
    if (byRole !== 0) return byRole;

    // Missing timestamps sort last, so a row that carries one is preferred
    // over a row that does not rather than being ordered arbitrarily.
    const at = a.joined_at ? Date.parse(a.joined_at) : Number.POSITIVE_INFINITY;
    const bt = b.joined_at ? Date.parse(b.joined_at) : Number.POSITIVE_INFINITY;
    return at === bt ? a.practice_id.localeCompare(b.practice_id) : at - bt;
  })[0];
}

/**
 * The id of the practice this user belongs to, or null.
 *
 * Null covers both "no membership" and "the read failed"; callers that need to
 * tell those apart should query themselves. Every current caller treats both
 * the same way — there is no practice to read settings from either way — but
 * they log the failure rather than discarding it, which is the part that was
 * missing before.
 */
export async function currentMembership(userId: string): Promise<MembershipRow | null> {
  const { data, error } = await api
    .from('practice_members')
    .select('practice_id, role, is_active, joined_at')
    .eq('user_id', userId);

  if (error) throw new Error('Practice membership could not be loaded.');
  return preferredMembership((data ?? []) as MembershipRow[]);
}

export async function currentPracticeId(userId: string): Promise<string | null> {
  try { return (await currentMembership(userId))?.practice_id ?? null; }
  catch { console.error('Practice membership could not be loaded.'); return null; }
}
