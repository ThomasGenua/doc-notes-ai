import { RoutingRefusal } from './us-routing.js';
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
      `SELECT country FROM private.preferred_practice($1)`,
      [actor.userId],
    );
    return rows[0]?.country ?? null;
  }).catch(() => {
    const refusal = new RoutingRefusal('transfer', 'unknown practice', 'Restore access to practice jurisdiction before retrying.');
    refusal.log();
    throw refusal;
  });
  return codingJurisdictionOf(country);
}
