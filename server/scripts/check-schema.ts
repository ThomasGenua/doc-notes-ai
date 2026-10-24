/**
 * Structural invariants that a typecheck cannot see and a unit test would not
 * think to look for.
 *
 *   npm run check:schema
 *
 * This exists because of a specific bug. `pgx_panels.physician_id` referenced
 * `auth.users`, which under previous hosted database platform held the accounts and here is an empty
 * shim kept only so the previous hosted database platform-era migrations still parse. Every insert
 * carrying a physician violated the constraint, so no pharmacogenomic panel
 * could be saved at all — the table behind the DPYD/CYP2C19 prescribing alerts
 * had no way to hold the data those alerts read. It shipped, it typechecked,
 * and it was found by accident while writing an unrelated migration.
 *
 * The common shape of every check below is that it is cheap to run against a
 * migrated database and impossible to see by reading a diff. Check 5 was added
 * after the same class of bug hit again from the other direction: the schema
 * was fine and the application's own permission table had simply never been
 * told about two-thirds of the permissions the UI gates on.
 */
import pg from 'pg';
import { databaseTls } from '../src/databaseTls.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const url = process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL;
if (!url) {
  console.error('check-schema: DATABASE_ADMIN_URL or DATABASE_URL is required');
  process.exit(2);
}

const client = new pg.Client({ connectionString: url, ssl: databaseTls() });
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

/**
 * 5. Every permission the sidebar gates a view on must be granted to some role.
 *
 * role_permissions was seeded once, in the migration that created it, against
 * the permission set the sidebar used at that moment. VIEW_PERMISSIONS then
 * grew to 25 distinct permissions as prescriptions, labs, vitals,
 * immunizations, appointments, telehealth, tasks, reports and analytics were
 * each put behind one — and nobody extended the grants. The result was that a
 * freshly registered physician, which useRoleAccess itself calls the default
 * persona, found most of the clinical application gated shut. Not broken:
 * simply never granted, and therefore invisible rather than errored.
 *
 * A permission granted to nobody is indistinguishable, from the sidebar, from
 * a view that does not exist. That is why this belongs with the other
 * invariants: it is a mismatch between two files that a typecheck cannot see
 * and no test would think to look for.
 *
 * The permission names are read out of the frontend source rather than
 * imported, because this script runs from server/ under its own tsconfig and a
 * cross-package import would have to be carried by the build. A regex over a
 * literal map is a fair trade when the alternative is no check at all — and
 * the parse asserts it found a plausible number of entries, so a refactor that
 * changes the shape of that map fails loudly here instead of silently checking
 * nothing.
 */
{
  const source = readFileSync(
    fileURLToPath(new URL('../../src/hooks/useRoleAccess.tsx', import.meta.url)),
    'utf8',
  );
  const block = /export const VIEW_PERMISSIONS[^=]*=\s*\{([\s\S]*?)\n\};/.exec(source);
  if (!block) {
    failures.push(
      'VIEW_PERMISSIONS NOT FOUND\n  Could not locate the VIEW_PERMISSIONS map in ' +
        'src/hooks/useRoleAccess.tsx — this check is not running.',
    );
  } else {
    const required = new Set<string>();
    for (const m of block[1].matchAll(/\[([^\]]*)\]/g)) {
      for (const p of m[1].matchAll(/["']([a-z_]+)["']/g)) required.add(p[1]);
    }

    // The guard on the guard. If the map is ever reformatted into something
    // this regex cannot read, "nothing required" would pass silently.
    if (required.size < 10) {
      failures.push(
        `VIEW_PERMISSIONS PARSE LOOKS WRONG\n  Found only ${required.size} permission(s); ` +
          'the map is expected to reference far more. The parser, not the schema, is at fault.',
      );
    }

    const { rows } = await client.query<{ permission: string }>(
      `SELECT DISTINCT permission FROM public.role_permissions`,
    );
    const granted = new Set(rows.map((r) => r.permission));

    note(
      'PERMISSION GRANTED TO NO ROLE',
      [...required].filter((p) => !granted.has(p)).sort(),
      'src/hooks/useRoleAccess.tsx gates a view on this permission, but no role in ' +
        'role_permissions has it — so that view is invisible to every user, including admins.',
    );
  }
}

/**
 * 6. A practice with no members is a practice nobody can reach.
 *
 * Every update and delete policy on `practices` requires an admin or owner
 * membership, the jurisdiction is read through membership, and the SELECT
 * policy only shows it to members or its creator. So a practice with no
 * members cannot be administered and is invisible to everyone but one person.
 *
 * They were produced two ways, both fixed: the owner membership insert was
 * refused by RLS while the UI only logged the failure, and the practice and
 * membership were two separate requests with no transaction across them.
 * 20260814101000 adopts the ones that record a creator; this reports whatever
 * is left, because an unreachable practice should be visible rather than
 * merely tolerated.
 */
{
  const { rows } = await client.query<{ id: string; name: string }>(`
    SELECT p.id::text, p.name
      FROM public.practices p
     WHERE NOT EXISTS (SELECT 1 FROM public.practice_members pm WHERE pm.practice_id = p.id)
     ORDER BY p.name`);
  note(
    'PRACTICE WITH NO MEMBERS',
    rows.map((r) => `${r.name} (${r.id})`),
    'Nobody can administer or see this practice. If it records a created_by, ' +
      're-run the adoption migration; if not, someone has to decide who owns it.',
  );
}

/**
 * 7. No function body may read auth.users.
 *
 * Check 1 forbids a foreign key to auth.users because the table is an empty
 * shim that no row can satisfy. A function that READS it is the same mistake
 * with a quieter failure: not an error, just NULL, forever.
 *
 * This is not hypothetical either, and it is the most expensive bug this file
 * has been asked to hold. private.current_portal_patient_id() is the patient
 * portal's whole identity — every portal policy compares patient_id against
 * it — and it resolved the caller by joining auth.users to get their email.
 * 20260730080000 fixed that, with a comment explaining that after the
 * standalone cutover a user exists only in public.users, so the old lookup
 * returns NULL and "every portal patient loses access to their own record".
 * Three weeks later 20260821195648, a generated migration whose stated
 * purpose was two unrelated policies, re-created the function from its
 * pre-fix text. Nothing failed. No test covered it. Every portal patient was
 * refused their own chart, by the policies written to admit them, until it
 * was found by building this schema from empty and querying the function.
 *
 * So: the shim exists so the Supabase-era migrations still parse, nothing
 * writes to it, and therefore nothing may depend on reading it. A future
 * migration that reverts this a third time fails here instead of shipping.
 */
{
  const { rows } = await client.query<{ fn: string }>(`
    SELECT n.nspname || '.' || p.proname AS fn
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname IN ('public', 'private')
       -- Aggregates and window functions have no body to read, and
       -- pg_get_functiondef raises on them.
       AND p.prokind IN ('f', 'p')
       AND pg_get_functiondef(p.oid) ~ 'auth[.]users'
     ORDER BY 1`);
  note(
    'FUNCTION READS auth.users',
    rows.map((r) => `${r.fn}()`),
    'auth.users is an empty shim; accounts are in public.users. A lookup through it ' +
      'returns NULL rather than failing — which, in an identity function used by RLS ' +
      'policies, silently refuses every user it was written to admit.',
  );
}

/**
 * 8. The API role may not hold TRUNCATE on anything in public.
 *
 * This schema leans on RLS as the backstop under the application's own
 * authorization, and the grants are broad — 0005 swept SELECT/INSERT/UPDATE/
 * DELETE onto every public table for `authenticated` and `service_role`, and
 * individual migrations add `GRANT ALL ... TO service_role` freely. That is
 * survivable for the four row-level statements, because a table with row
 * security on and no matching policy answers them by affecting no rows.
 *
 * ROW SECURITY DOES NOT APPLY TO TRUNCATE. There is no per-row check to fail,
 * so the privilege is the entire authorisation, and `gptdoc_api` — the role
 * every authenticated request runs as — is a member of both grantees. On a
 * freshly migrated database service_role held TRUNCATE on 54 public tables and
 * `TRUNCATE public.patient_ai_consent_events` succeeded as gptdoc_api: the
 * consent ledger, the note revision history and audit_logs could all be
 * emptied by the connection that serves ordinary requests. 0013 took it away.
 *
 * It is here rather than left to the migration because of how it would come
 * back. Almost every table in this schema acquired TRUNCATE the same way — a
 * `GRANT ALL ON public.x TO service_role` written to make a new table work —
 * and that line is indistinguishable, in review, from the dozens already in
 * the repository that predate the revoke.
 */
{
  const { rows } = await client.query<{ tbl: string; grantee: string }>(`
    SELECT table_name AS tbl, grantee
      FROM information_schema.role_table_grants
     WHERE table_schema = 'public'
       AND privilege_type = 'TRUNCATE'
       AND grantee IN ('anon', 'authenticated', 'service_role')
     ORDER BY 1, 2`);
  note(
    'TRUNCATE GRANTED TO AN API ROLE',
    rows.map((r) => `public.${r.tbl} -> ${r.grantee}`),
    'Row security does not apply to TRUNCATE, and gptdoc_api is a member of both ' +
      'authenticated and service_role — so this privilege lets the connection that ' +
      'serves ordinary requests empty the table, audit trails included. Grant the ' +
      'statements the table actually needs instead of ALL.',
  );
}

/**
 * 9. A measurement table may not carry a free-text column with no CHECK.
 *
 * pilot_metric_events and note_review_sessions exist specifically to hold
 * telemetry that structurally cannot be clinical text -- both tables' own
 * comments say so, and pilotMetrics.ts's client-side field mapping is an
 * allow-list that agrees. But that agreement lived only in prose: nothing
 * ran that would fail if a future column landed as unconstrained `text`.
 * `note_review_sessions.close_reason` already invites exactly that kind of
 * follow-up ("why did they say they left") -- a `close_note text` column,
 * unconstrained, would pass typecheck, RLS, and every existing test, with a
 * table comment as the only thing standing in its way.
 *
 * So: every text/varchar/json/jsonb column on a table in MEASUREMENT_TABLES
 * must have a CHECK constraint that mentions it and enumerates a closed set
 * (`IN (...)`) -- the same shape close_reason and every enum column on these
 * two tables already uses. A column that needs genuinely free text belongs on
 * a clinical table with its own audit trail, not here.
 */
{
  const MEASUREMENT_TABLES = ['pilot_metric_events', 'note_review_sessions'];
  const { rows } = await client.query<{ tbl: string; col: string }>(
    `SELECT c.relname AS tbl, a.attname AS col
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
       JOIN pg_type t ON t.oid = a.atttypid
      WHERE n.nspname = 'public'
        AND c.relname = ANY(ARRAY['${MEASUREMENT_TABLES.join("','")}'])
        AND t.typname IN ('text', 'varchar', 'json', 'jsonb')
        AND NOT EXISTS (
          -- Postgres normalises "x IN (a, b, c)" to "x = ANY (ARRAY[a, b, c])"
          -- in the stored constraint definition, so that is the text pattern
          -- to look for, not the literal "IN (" a migration file was written with.
          SELECT 1 FROM pg_constraint con
           WHERE con.conrelid = c.oid AND con.contype = 'c'
             AND pg_get_constraintdef(con.oid) ~ (a.attname || '.*= ANY \\(ARRAY\\[')
        )
      ORDER BY 1, 2`,
  );
  note(
    'UNCHECKED TEXT COLUMN ON A MEASUREMENT TABLE',
    rows.map((r) => `${r.tbl}.${r.col}`),
    'Measurement tables (pilot_metric_events, note_review_sessions) hold no clinical ' +
      'text by design. A text/varchar/json/jsonb column with no enumerated CHECK could ' +
      'hold anything, silently -- add a closed CHECK (col IN (...)) or move the column ' +
      'to a table with an audit trail.',
  );
}

await client.end();

if (failures.length > 0) {
  console.error(`\ncheck-schema: ${failures.length} invariant(s) violated\n`);
  console.error(failures.join('\n\n'));
  process.exit(1);
}

console.log('check-schema: all invariants hold');
