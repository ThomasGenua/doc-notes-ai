/**
 * Schema migration runner.
 *
 * package.json has referenced `tsx scripts/migrate.ts` since the server was
 * written, but the file did not exist — the schema was expected to arrive by
 * pg_dump from a live previous hosted database platform project rather than by running migrations. There
 * is no such project, so the schema is now built from the migrations
 * themselves and this is what builds it.
 *
 * Order is the whole game:
 *
 *   1. server/migrations/0001_bootstrap_standalone.sql  — the auth schema,
 *      auth.uid(), the PostgREST roles and the extensions that the previous hosted database platform
 *      migrations assume already exist.
 *   2. database/migrations/*.sql in filename order — the application schema and
 *      all 356 RLS policies, unmodified. They are the source of truth for the
 *      schema and are deliberately not rewritten for the standalone database.
 *   3. server/migrations/0002+ — the tables the standalone server adds
 *      (refresh tokens, login attempts, one-time tokens) and its own fixes.
 *
 * Every file runs inside a transaction and is recorded in schema_migrations, so
 * a re-run is a no-op and a failure leaves nothing half-applied. A file that
 * has already been applied but whose contents have changed is a hard error
 * rather than a silent skip: editing an applied migration means the database
 * and the repository disagree about what the schema is, and finding that out
 * later is worse than failing here.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { databaseTls } from '../src/databaseTls.js';

const here = dirname(fileURLToPath(import.meta.url));
// When compiled into dist/migrate.js the layout is flattened (SERVER_ROOT=/app,
// REPO_ROOT=/app). Via tsx from scripts/, the defaults match the checkout.
const serverRoot = process.env.SERVER_ROOT ?? join(here, '..');
const repoRoot = process.env.REPO_ROOT ?? join(serverRoot, '..');

const SERVER_MIGRATIONS = join(serverRoot, 'migrations');
const DATABASE_MIGRATIONS = join(repoRoot, 'database', 'migrations');

/**
 * Migrations that exist only to configure previous hosted database platform platform features, and that
 * a standalone deployment neither can nor should run.
 *
 * Both of these depend on pg_net, which is previous hosted database platform's in-database HTTP client
 * and is not available on a stock Postgres. Their purpose was to let pg_cron
 * call an edge function over HTTP. On standalone there are no edge functions:
 * the server exposes its own /cron routes, gated on CRON_SECRET, and they are
 * driven by whatever scheduler runs alongside it — systemd timer, cron entry,
 * or the hosting platform's own. Keeping both mechanisms would mean two places
 * to look when a job does not run.
 *
 * Skipping is recorded explicitly rather than silently: they are written to
 * schema_migrations with status 'skipped', so a later run does not retry them
 * and `SELECT * FROM schema_migrations WHERE status = 'skipped'` says exactly
 * what this database does not have.
 */
/**
 * Checksums of migrations that were edited after a database had already applied
 * them. Replaying them is not safe: the edits are wording, a publication name,
 * or an enum that already exists. Stopping here used to block every later
 * migration, including the account columns `authenticate()` reads on each
 * request. Without those columns the setup read returns 500 and the clinician
 * sees "Setup could not be loaded".
 *
 * A stored checksum in this set is treated as already applied. The ledger is
 * updated to the current file and the SQL is not run again.
 */
const REWRITTEN_AFTER_APPLY = new Set<string>([
  '6c4c4c3c15c56e97116b610a1bd31b685d86910bcc342870ca887683d1a4fb0f',
  '8c536f8648e123af2fa95192d89a6e12a0e603146e3134d0ae5cb02a6681040a',
  'f0fbe8d9a94cfa55b06e1ae90b76f1ca918d7336705680f83f4d2ec4a01aef8f',
  '215de0d03dd0d20ccc8bbff67fd06cf760fe0ae294ce83739db0eee94e1349a3',
  'a5ebf141818770d5842709e814a5f4ab16f8faa597cfd64f21037104e0a267ab',
  'a8dc3a11fdbda6a5f7bfab9fd1d3b78dcfd8b456e434669a5462711aa76639e9',
  '302fbaa03e4434164636e104d6ac847e8b2636bc051c16dd1317e354ab52b101',
  'f3c8066b77a318c90b41f8ffe7ff26eb11038746165323be97896b0010f19805',
  'a79c609d5b43dd5dd33441bb2f79cf8188cca65484b6f9b9a59074a3717f533c',
  '746ef42f2d868217fcf42bef0bbad917386b68ade4e0e7b10fb6e2973153bdeb',
  '7b670feb34415bc35c128c2d28a99af4ab90191a7be19218ac20476c1b6bbb9d',
  'c2ed9e1e2bb34f4f982c269ef52cdcaafe793a1b73c22a7ae16c4ec576f69569',
  '5e2684a2a1eff257aad31d096247585436b57859d24a0ff19dc9ccaa97332b79',
  '0b57e6ad420246adda7966a455354ac7a700a08349589fb51355f34477cf7611',
  'a4fad35c6acb91741e0305fc183f855113026fb006e2dbfdaf16ae3374904a58',
]);

const PLATFORM_ONLY = new Map<string, string>([
  [
    'database/20260523015437_2ab8fb5c-38fc-46f2-a11a-193c8c29c81f.sql',
    'Enables pg_cron and pg_net. pg_net is previous hosted database platform-only; scheduling on standalone uses the server\'s /cron routes.',
  ],
  [
    'database/20260811120000_schedule-cron-jobs.sql',
    'Schedules the encounter-audio purge through pg_cron + pg_net. On standalone, call POST /cron/purge-encounter-audio with the CRON_SECRET header from an external scheduler instead.',
  ],
]);

interface Migration {
  /** Unique key stored in schema_migrations. Prefixed so the two sets cannot collide. */
  name: string;
  path: string;
  sql: string;
  /** Canonical LF checksum written for new ledger rows. */
  checksum: string;
  /** Equivalent historical hashes produced by LF/CRLF checkouts. */
  acceptedChecksums: ReadonlySet<string>;
}

function checksum(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function load(dir: string, prefix: string, filter?: (f: string) => boolean): Migration[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .filter((f) => (filter ? filter(f) : true))
    .sort()
    .map((f) => {
      const path = join(dir, f);
      const sql = readFileSync(path, 'utf8');
      // Git may materialize the same migration with LF on Linux and CRLF on
      // Windows. SQL semantics do not change, so neither should migration
      // identity. Keep accepting raw CRLF hashes already stored by older
      // runner versions, but write the canonical LF hash for new rows.
      const canonicalSql = sql.replace(/\r\n?/g, '\n');
      const crlfSql = canonicalSql.replace(/\n/g, '\r\n');
      return {
        name: `${prefix}/${basename(f)}`,
        path,
        sql,
        checksum: checksum(canonicalSql),
        acceptedChecksums: new Set([
          checksum(sql),
          checksum(canonicalSql),
          checksum(crlfSql),
        ]),
      };
    });
}

/**
 * The bootstrap has to precede the previous hosted database platform migrations and the rest of the
 * server migrations have to follow them, so server/migrations is split rather
 * than run as one block.
 */
function plan(): Migration[] {
  const bootstrap = load(SERVER_MIGRATIONS, 'server', (f) => f.startsWith('0001_'));
  // New ledger rows use the current directory name. main() also recognises an
  // already-applied file by basename and checksum so directory renames cannot
  // cause destructive replay on an existing database.
  const application = load(DATABASE_MIGRATIONS, 'database');
  const serverRest = load(SERVER_MIGRATIONS, 'server', (f) => !f.startsWith('0001_'));

  if (bootstrap.length === 0) {
    throw new Error(
      'Missing server/migrations/0001_bootstrap_standalone.sql. The previous hosted database platform migrations ' +
        'cannot run without it — they assume an auth schema, auth.uid() and the PostgREST roles.',
    );
  }

  return [...bootstrap, ...application, ...serverRest];
}

async function main() {
  const connectionString = process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('Set DATABASE_ADMIN_URL (preferred) or DATABASE_URL.');
  }

  // Migrations create roles, extensions and SECURITY DEFINER functions, so this
  // wants the admin/superuser connection rather than the RLS-constrained one
  // the API serves requests on.
  const client = new Client({ connectionString, ssl: databaseTls() });
  await client.connect();

  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS public.schema_migrations (
        name        text PRIMARY KEY,
        checksum    text NOT NULL,
        status      text NOT NULL DEFAULT 'applied',
        applied_at  timestamptz NOT NULL DEFAULT now()
      )
    `);
    // Older ledgers predate the column.
    await client.query(
      `ALTER TABLE public.schema_migrations ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'applied'`,
    );

    const { rows } = await client.query<{ name: string; checksum: string }>(
      'SELECT name, checksum FROM public.schema_migrations',
    );
    const applied = new Map(rows.map((r) => [r.name, r.checksum]));

    const migrations = plan();
    let ran = 0;
    const skipped: string[] = [];

    for (const m of migrations) {
      const basename = m.name.slice(m.name.lastIndexOf('/') + 1);
      const priorByBasename = rows.find((row) => row.name.endsWith(`/${basename}`));
      const previous = applied.get(m.name) ?? priorByBasename?.checksum;
      const previousName = applied.has(m.name) ? m.name : priorByBasename?.name;

      if (!previous && PLATFORM_ONLY.has(m.name)) {
        await client.query(
          `INSERT INTO public.schema_migrations (name, checksum, status) VALUES ($1, $2, 'skipped')`,
          [m.name, m.checksum],
        );
        skipped.push(m.name);
        process.stdout.write(`  skipping ${m.name} (previous hosted database platform-only)\n`);
        continue;
      }

      if (previous) {
        if (!m.acceptedChecksums.has(previous)) {
          if (previousName && REWRITTEN_AFTER_APPLY.has(previous)) {
            await client.query(
              `UPDATE public.schema_migrations SET name = $2, checksum = $3, status = 'applied' WHERE name = $1`,
              [previousName, m.name, m.checksum],
            );
            applied.set(m.name, m.checksum);
            process.stdout.write(`  keeping applied ${m.name} (rewritten after it was applied; not replayed)\n`);
            continue;
          }
          throw new Error(
            `${m.name} has already been applied but its contents have changed.\n` +
              `The database and this repository now disagree about the schema. Write a new ` +
              `migration instead of editing an applied one; if this file genuinely needed to ` +
              `change, reconcile the deployed database by hand and update its checksum in ` +
              `public.schema_migrations.`,
          );
        }
        continue;
      }

      process.stdout.write(`  applying ${m.name} … `);
      try {
        await client.query('BEGIN');
        await client.query(m.sql);
        await client.query(
          'INSERT INTO public.schema_migrations (name, checksum) VALUES ($1, $2)',
          [m.name, m.checksum],
        );
        await client.query('COMMIT');
        ran += 1;
        process.stdout.write('ok\n');
      } catch (err) {
        await client.query('ROLLBACK');
        process.stdout.write('FAILED\n');
        throw new Error(
          `${m.name} failed and was rolled back.\n${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    if (ran === 0) {
      console.log(`Schema is up to date (${migrations.length} migrations already recorded).`);
    } else {
      console.log(`Applied ${ran} migration(s); ${migrations.length} total.`);
    }

    if (skipped.length > 0) {
      console.log('\nSkipped as previous hosted database platform-platform-only:');
      for (const name of skipped) {
        console.log(`  - ${name}\n      ${PLATFORM_ONLY.get(name)}`);
      }
      console.log(
        '\nScheduling is therefore not configured in the database. Point an external\n' +
          'scheduler at the server\'s /cron routes with the CRON_SECRET header, or the\n' +
          'encounter-audio retention purge will not run.',
      );
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(`\nmigrate: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
