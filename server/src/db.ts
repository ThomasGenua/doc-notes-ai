import pg from 'pg';
import { config } from './config.js';
import { databaseTls } from './databaseTls.js';

// A DATE is a calendar day, not an instant. The driver's default parser turns
// it into a JS Date at the server's local midnight, which serialises as
// "1962-04-11T00:00:00.000Z" and, parsed again in a Canadian browser, shows and
// saves the previous day — every date of birth, insurance and retention date
// was a day out. Keep it the string Postgres sent ('YYYY-MM-DD'). The parser
// registry is process-global, so this covers both pools and every pg.Client
// (the realtime listener among them) created in this process.
pg.types.setTypeParser(pg.types.builtins.DATE, (value: string) => value);

export const pool = new pg.Pool({
  connectionString: config.DATABASE_URL,
  ssl: databaseTls(),
  max: 20,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

/**
 * Keeps a lost database connection from taking the process down with it.
 *
 * Two listeners, because pg-pool only covers half of it. The pool re-emits an
 * error from a client that is sitting idle — failover, an idle timeout on the
 * server side. A client that is checked out has no listener at all: pg-pool
 * removes its own for as long as the client is in use, and Node ends the
 * process for an 'error' event nobody handles. So restarting Postgres while
 * any request was mid-transaction stopped the API, not just that request.
 *
 * The request itself still fails: its next query rejects, and the pool
 * discards the client on release.
 */
function surviveLostConnections(target: pg.Pool, name: string): void {
  target.on('error', (err) => {
    console.error(`[db] idle ${name} client error`, err);
  });
  target.on('connect', (client) => {
    client.on('error', (err) => {
      console.error(`[db] ${name} connection lost: ${err.message}`);
    });
  });
}

surviveLostConnections(pool, 'app');

// A second, separately-configured pool for the operations in this file that
// have no per-user actor to scope by (see withoutActor()) and for the
// handful of call sites that by design span every physician's data
// (account deletion, scheduled jobs). Defaults to the same connection string
// as `pool`, which is correct whenever that role already has BYPASSRLS or
// ENFORCE_DATABASE_RLS is off. Under the recommended configuration — RLS
// enforced against a non-BYPASSRLS `pool` role — DATABASE_ADMIN_URL must
// point at a role that actually has BYPASSRLS, or these operations fail
// outright the moment they touch a table whose RLS policies assume an actor
// (public.users has no INSERT policy at all, for instance: registration has
// nothing else to run as). That failure mode was found by actually running
// registration end to end against a real RLS-enforcing database, not
// reasoned about in the abstract.
export const adminPool = config.DATABASE_ADMIN_URL
  ? new pg.Pool({
      connectionString: config.DATABASE_ADMIN_URL,
      ssl: databaseTls(),
      max: 5,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    })
  : pool;

if (adminPool !== pool) surviveLostConnections(adminPool, 'admin');

export interface Actor {
  userId: string;
  email: string;
}

export type Executor = Pick<pg.PoolClient, 'query'>;

/**
 * Retrying wrapper: the audit chain can refuse a repeatable-read transaction,
 * and the refusal is correct rather than fatal.
 *
 * The chain trigger reads the per-physician chain tip with FOR UPDATE
 * (20261127120000_audit-chain-tip.sql). A REPEATABLE READ transaction whose
 * snapshot predates another writer commit gets 40001 instead of a stale tip,
 * because chaining onto the stale tip forks the chain. Running the transaction
 * again on a fresh snapshot both sees the newer tip and re-reads the bundle
 * consistently, which is what the caller asked for.
 *
 * Only a server-raised error is retried. InstructionError also carries
 * code 40001 for a genuine business conflict -- the record changed on another
 * device -- and re-running that would overwrite the other writer change
 * instead of telling the user about it.
 *
 * fn must therefore be safe to run twice. The first attempt transaction is rolled
 * back, so its database writes are gone, but anything it did outside the database
 * -- a log line, an external call -- is not.
 */
const MAX_SERIALIZATION_RETRIES = 2;

function isStaleSnapshotFailure(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { code, severity } = error as { code?: unknown; severity?: unknown };
  // node-postgres sets severity on errors the server raised; an app-thrown
  // InstructionError does not.
  return code === "40001" && typeof severity === "string";
}

export async function withActor<T>(
  actor: Actor,
  fn: (tx: Executor) => Promise<T>,
  options: { repeatableRead?: boolean } = {},
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await runActorTransaction(actor, fn, options);
    } catch (error) {
      if (!isStaleSnapshotFailure(error) || attempt >= MAX_SERIALIZATION_RETRIES) throw error;
    }
  }
}

/**
 * Runs `fn` inside a transaction whose database session is bound to `actor`.
 *
 * When ENFORCE_DATABASE_RLS is on, the actor's id is published to
 * `request.jwt.claims` for the life of the transaction, which is what
 * `auth.uid()` reads. The 351 RLS policies then apply underneath whatever the
 * application layer already checked — a missed guard leaks nothing, it just
 * returns no rows.
 *
 * The claims are set with set_config() rather than `SET LOCAL`, because
 * `SET LOCAL` takes no bind parameters and would require interpolating a value
 * into SQL. set_config's third argument scopes it to the transaction, so it is
 * released on COMMIT or ROLLBACK and cannot leak to the next checkout of this
 * pooled connection.
 */
async function runActorTransaction<T>(
  actor: Actor,
  fn: (tx: Executor) => Promise<T>,
  options: { repeatableRead?: boolean } = {},
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Must precede the claims SELECT: the snapshot covers every export page.
    if (options.repeatableRead) await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await client.query('SELECT set_config($1, $2, true)', ['app.clinic_time_zone', config.CLINIC_TIME_ZONE]);

    if (config.ENFORCE_DATABASE_RLS) {
      // The login role may own the migrated tables, and PostgreSQL table
      // owners bypass ordinary RLS even when relrowsecurity is enabled. Assume
      // the NOLOGIN `authenticated` role for every user transaction so the
      // policy role and its row filters are actually applied. SET LOCAL keeps
      // the role change inside this transaction and the pool connection
      // returns to its login role automatically on COMMIT/ROLLBACK.
      await client.query('SET LOCAL ROLE authenticated');
      await client.query('SELECT set_config($1, $2, true)', [
        'request.jwt.claims',
        JSON.stringify({ sub: actor.userId, role: 'authenticated' }),
      ]);
    }

    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {
      // Rollback can itself fail if the connection died; surface the original
      // error rather than masking it with the rollback failure.
    });
    throw err;
  } finally {
    client.release();
  }
}

/**
 * For work with no authenticated actor — login, registration, password reset,
 * account recovery. Never use this to serve a request on behalf of a user: it carries no
 * actor, so `auth.uid()` is NULL throughout. Runs on `adminPool`, not `pool` —
 * these operations need to write rows (a new public.users row at
 * registration, a login_attempts row on every attempt) that an RLS policy
 * keyed on auth.uid() can never legitimately admit, because there is no
 * actor yet for it to match. Treating that as "deny, same as any other
 * unscoped write" would lock the server out of its own login and
 * registration paths under ENFORCE_DATABASE_RLS=true, which is exactly what
 * happened before adminPool existed.
 */
export async function withoutActor<T>(fn: (tx: Executor) => Promise<T>): Promise<T> {
  const client = await adminPool.connect();
  try {
    await client.query('BEGIN');
    // A pooled session can retain an empty custom-GUC placeholder after a
    // transaction-bound actor. auth.uid() expects valid JSON, never ''.
    // Explicitly bind the no-actor context for all operator/auth operations.
    await client.query("SELECT set_config('request.jwt.claims','{}',true)");
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * An adminPool connection for no-actor work that cannot sit inside a single
 * transaction: the scheduled AI routes, which commit each disclosure before
 * the request it records is made. A pooled session keeps request.jwt.claims
 * as '' after any transaction that bound it locally (withActor, withoutActor),
 * and before migration 0056 auth.uid() — read by log_phi_disclosure and the
 * PHI audit triggers — raised 22P02 on '' rather than returning NULL. This
 * binds the no-actor context withoutActor() binds, for the session instead of
 * one transaction, so the routes do not depend on that migration.
 * The caller releases the client.
 */
export async function connectWithoutActor(): Promise<pg.PoolClient> {
  const client = await adminPool.connect();
  try {
    await client.query("SELECT set_config('request.jwt.claims','{}',false)");
  } catch (err) {
    client.release(true);
    throw err;
  }
  return client;
}
