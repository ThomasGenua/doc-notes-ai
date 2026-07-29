import pg from 'pg';
import { config } from './config.js';

export const pool = new pg.Pool({
  connectionString: config.DATABASE_URL,
  max: 20,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

pool.on('error', (err) => {
  // A pooled client can die between checkouts (failover, idle timeout on the
  // server side). Without this handler Node treats it as an unhandled 'error'
  // event and takes the process down.
  console.error('[db] idle client error', err);
});

export interface Actor {
  userId: string;
  email: string;
}

type Executor = Pick<pg.PoolClient, 'query'>;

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
export async function withActor<T>(
  actor: Actor,
  fn: (tx: Executor) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    if (config.ENFORCE_DATABASE_RLS) {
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
 * For work with no authenticated actor — login, token refresh, cron. Never use
 * this to serve a request on behalf of a user: it carries no actor, so with RLS
 * enabled `auth.uid()` is NULL and policies deny by default, and with RLS
 * disabled there is nothing scoping the query at all.
 */
export async function withoutActor<T>(fn: (tx: Executor) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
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
