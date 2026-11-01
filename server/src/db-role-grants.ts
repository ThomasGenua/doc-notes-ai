import type { Client } from 'pg';

/** Never put connection strings/passwords into SQL, child-process arguments or logs. */
export function runtimeRole(url: string): string {
  try {
    const parsed = new URL(url);
    if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) throw new Error();
    const role = decodeURIComponent(parsed.username);
    if (!role || role.includes('\0')) throw new Error();
    return role;
  } catch { throw new Error('A valid PostgreSQL runtime login is required'); }
}
const identifier = (value: string) => '"' + value.replaceAll('"', '""') + '"';

export async function grantRuntimeRoles(client: Pick<Client, 'query'>, apiRole: string): Promise<void> {
  const { rows } = await client.query<{ rolname: string; rolsuper: boolean; rolbypassrls: boolean; rolcanlogin: boolean }>(
    'SELECT rolname, rolsuper, rolbypassrls, rolcanlogin FROM pg_roles WHERE rolname = $1', [apiRole]);
  const role = rows[0];
  if (!role || !role.rolcanlogin || role.rolsuper || role.rolbypassrls) {
    throw new Error('Refusing grants: API login must exist and must enforce row-level security');
  }
  const admin = (await client.query<{ name: string }>('SELECT current_user AS name')).rows[0]!.name;
  if (admin === apiRole) throw new Error('Migration and runtime logins must be distinct');
  await client.query('BEGIN');
  try {
    await client.query(`GRANT authenticated, service_role TO ${identifier(apiRole)}`);
    await client.query(`GRANT service_role TO ${identifier(admin)}`);
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; }
}
