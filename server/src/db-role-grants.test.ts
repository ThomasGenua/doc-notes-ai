import { it } from 'node:test';
import assert from 'node:assert/strict';
import type { Client } from 'pg';
import { grantRuntimeRoles, runtimeRole } from './db-role-grants.js';

it('extracts a login without treating connection text as SQL or exposing credentials', () => {
  assert.equal(runtimeRole('postgres://api%22role:synthetic@localhost/db'), 'api"role');
  assert.throws(() => runtimeRole('https://private.invalid/secret'), { message: 'A valid PostgreSQL runtime login is required' });
});
it('quotes role identifiers and grants only the named groups transactionally', async () => {
  const calls: string[] = [];
  const client = { query: async (sql: string) => {
    calls.push(sql);
    return { rows: sql.includes('pg_roles') ? [{ rolcanlogin: true, rolsuper: false, rolbypassrls: false }] : [{ name: 'admin' }] };
  } } as unknown as Pick<Client, 'query'>;
  await grantRuntimeRoles(client, 'api"role');
  assert.deepEqual(calls.slice(2), ['BEGIN', 'GRANT authenticated, service_role TO "api""role"', 'GRANT service_role TO "admin"', 'COMMIT']);
});
it('refuses elevated or missing API logins before changing membership', async () => {
  for (const role of [null, { rolcanlogin: true, rolsuper: true }, { rolcanlogin: true, rolbypassrls: true }, { rolcanlogin: false }]) {
    let calls = 0;
    const client = { query: async () => { calls++; return { rows: role ? [role] : [] }; } } as unknown as Pick<Client, 'query'>;
    await assert.rejects(grantRuntimeRoles(client, 'api'), /enforce row-level security/);
    assert.equal(calls, 1);
  }
});
it('rolls back if either grant fails', async () => {
  const calls: string[] = [];
  const client = { query: async (sql: string) => {
    calls.push(sql);
    if (sql.startsWith('GRANT service_role TO')) throw new Error('Synthetic grant refusal');
    return { rows: sql.includes('pg_roles') ? [{ rolcanlogin: true, rolsuper: false, rolbypassrls: false }] : [{ name: 'admin' }] };
  } } as unknown as Pick<Client, 'query'>;
  await assert.rejects(grantRuntimeRoles(client, 'api'), /Synthetic grant refusal/);
  assert.equal(calls.at(-1), 'ROLLBACK');
  assert.ok(!calls.includes('COMMIT'));
});
it('refuses a shared admin/runtime login without opening a transaction', async () => {
  const calls: string[] = [];
  const client = { query: async (sql: string) => {
    calls.push(sql);
    return { rows: sql.includes('pg_roles') ? [{ rolcanlogin: true, rolsuper: false, rolbypassrls: false }] : [{ name: 'api' }] };
  } } as unknown as Pick<Client, 'query'>;
  await assert.rejects(grantRuntimeRoles(client, 'api'), /must be distinct/);
  assert.equal(calls.length, 2);
});
