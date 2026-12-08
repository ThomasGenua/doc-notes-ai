import { regionalPractice } from '../account/workspace-region.js';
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
  const practice = await withActor(actor, tx => regionalPractice(tx, actor));
  return codingJurisdictionOf(practice?.country);
}
