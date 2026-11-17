import { withActor, type Actor } from '../db.js';
import { codingJurisdictionOf, type CodingJurisdiction } from './codingJurisdiction.js';

/**
 * The jurisdiction of the practice this user belongs to.
 *
 * Kept apart from codingJurisdiction.ts so the registry, which is tested
 * without a database, does not import one.
 *
 * Membership precedence matches src/lib/practice.ts (owner, admin, provider,
 * staff; earliest join breaks ties; inactive memberships do not count), so the
 * server prompts for the same country the client is showing screens for.
 */
export async function practiceCodingJurisdiction(actor: Actor): Promise<CodingJurisdiction> {
  const country = await withActor(actor, async (tx) => {
    const { rows } = await tx.query<{ country: string | null }>(
      `SELECT p.country
         FROM public.practice_members m
         JOIN public.practices p ON p.id = m.practice_id
        WHERE m.user_id = $1
          AND m.is_active IS DISTINCT FROM false
        ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1
                             WHEN 'provider' THEN 2 WHEN 'staff' THEN 3 ELSE 4 END,
                 m.joined_at ASC NULLS LAST
        LIMIT 1`,
      [actor.userId],
    );
    return rows[0]?.country ?? null;
  });
  return codingJurisdictionOf(country);
}
