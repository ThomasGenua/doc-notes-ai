import type { TestContext } from 'node:test';
import type { Pool } from 'pg';

/**
 * Separate test files have separate fetch mocks but share a real database.
 * Reserve the mocked provider before exercising it. This two-key fixture lock
 * cannot overlap the production single-key lock, whose 429 is still tested.
 */
export async function reserveMockPubMed(t: TestContext, pool: Pool): Promise<void> {
  const client = await pool.connect();
  // Destroying this test-only session also releases the lock on a failed test.
  t.after(() => client.release(true));
  await client.query("SET lock_timeout = '30s'");
  await client.query("SELECT pg_advisory_lock(hashtext('gptdoc:db-tests'), hashtext('mock-pubmed'))");
}
