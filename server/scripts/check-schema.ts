/**
 * Structural invariants that a typecheck cannot see and a unit test would not
 * think to look for.
 *
 *   npm run check:schema
 *
 * This exists because of a specific bug. `pgx_panels.physician_id` referenced
 * `auth.users`, which under Supabase held the accounts and here is an empty
 * shim kept only so the Supabase-era migrations still parse. Every insert
 * carrying a physician violated the constraint, so no pharmacogenomic panel
 * could be saved at all — the table behind the DPYD/CYP2C19 prescribing alerts
 * had no way to hold the data those alerts read. It shipped, it typechecked,
 * and it was found by accident while writing an unrelated migration.
 *
 * The common shape of all four checks below is that they are cheap to run
 * against a migrated database and impossible to see by reading a diff.
 */
import pg from 'pg';

const url = process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL;
if (!url) {
  console.error('check-schema: DATABASE_ADMIN_URL or DATABASE_URL is required');
  process.exit(2);
}

const client = new pg.Client({ connectionString: url });
await client.connect();

const failures: string[] = [];
const note = (check: string, rows: string[], explain: string) => {
  if (rows.length === 0) return;
  failures.push(`${check}\n  ${explain}\n${rows.map((r) => `    - ${r}`).join('\n')}`);
};

/**
 * 1. Nothing may reference auth.users.
 *
 * It is empty by construction and nothing writes to it, so a foreign key
 * pointing at it can never be satisfied. Accounts live in public.users.
 */
{
  const { rows } = await client.query<{ tbl: string; con: string }>(`
    SELECT conrelid::regclass::text AS tbl, conname AS con
      FROM pg_constraint
     WHERE contype = 'f' AND confrelid = 'auth.users'::regclass
     ORDER BY 1`);
  note(
    'FOREIGN KEY -> auth.users',
    rows.map((r) => `${r.tbl}.${r.con}`),
    'auth.users is an empty compatibility shim; accounts are in public.users. A row can never satisfy this.',
  );
}

/**
 * 2. RLS enabled with no policy is a deny-all table.
 *
 * Postgres does not warn about this. The table simply returns nothing for
 * every non-BYPASSRLS caller, which reads as "no data" rather than as a
 * misconfiguration — the same failure signature as an empty table.
 */
{
  const { rows } = await client.query<{ tbl: string }>(`
    SELECT c.relname AS tbl
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity
       AND NOT EXISTS (SELECT 1 FROM pg_policies p
                        WHERE p.schemaname = 'public' AND p.tablename = c.relname)
     ORDER BY 1`);
  note(
    'RLS ENABLED WITH NO POLICIES',
    rows.map((r) => `public.${r.tbl}`),
    'Denies every authenticated read and write, indistinguishable from an empty table.',
  );
}

/**
 * 3. A table carrying patient or physician identifiers must have RLS on.
 *
 * These columns are the marker for per-custodian data. RLS is the backstop
 * under the application's own authorization, and a PHI table without it is
 * protected by exactly one layer.
 */
{
  const { rows } = await client.query<{ tbl: string }>(`
    SELECT DISTINCT c.relname AS tbl
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
     WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity
       AND a.attname IN ('patient_id', 'physician_id')
     ORDER BY 1`);
  note(
    'PHI-SHAPED TABLE WITHOUT RLS',
    rows.map((r) => `public.${r.tbl}`),
    'Has patient_id or physician_id but row-level security is off.',
  );
}

/**
 * 4. The migration ledger must not contain a failed entry.
 *
 * A migration recorded as anything other than applied or skipped means the
 * schema is not the schema the repository describes.
 */
{
  const { rows } = await client.query<{ name: string; status: string }>(`
    SELECT name, status FROM public.schema_migrations
     WHERE status NOT IN ('applied', 'skipped') ORDER BY name`);
  note(
    'MIGRATION LEDGER NOT CLEAN',
    rows.map((r) => `${r.name} (${r.status})`),
    'The database does not match the migrations in the repository.',
  );
}

await client.end();

if (failures.length > 0) {
  console.error(`\ncheck-schema: ${failures.length} invariant(s) violated\n`);
  console.error(failures.join('\n\n'));
  process.exit(1);
}

console.log('check-schema: all invariants hold');
