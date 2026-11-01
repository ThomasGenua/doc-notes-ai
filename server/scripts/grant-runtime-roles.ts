import { Client } from 'pg';
import { databaseTls } from '../src/databaseTls.js';
import { grantRuntimeRoles, runtimeRole } from '../src/db-role-grants.js';

async function main() {
  const role = runtimeRole(process.env.DATABASE_URL ?? '');
  if (!process.env.DATABASE_ADMIN_URL) throw new Error('Missing admin connection');
  const client = new Client({ connectionString: process.env.DATABASE_ADMIN_URL, ssl: databaseTls(), connectionTimeoutMillis: 10000 });
  try { await client.connect(); await grantRuntimeRoles(client, role); }
  finally { await client.end(); }
  console.log('Runtime role membership configured; the API login remains RLS-constrained.');
}
main().catch(() => {
  console.error('Runtime role grants failed. Check database permissions and distinct, RLS-constrained API credentials.');
  process.exitCode = 1;
});
