import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

/**
 * A DATE column is a calendar day. The driver used to hand it back as a JS
 * Date at the server's local midnight, which serialises as
 * "1962-04-11T00:00:00.000Z"; a browser in Ontario reads that as the evening
 * of April 10th, and a form that filled itself from it saved the wrong day back.
 *
 * Requires a database, gated like the other integration tests.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('DATE columns come back as calendar days', { skip: !HAS_DB }, () => {
  let db: typeof import('./db.js');
  const physician = randomUUID();
  const patient = randomUUID();
  const actor = { userId: physician, email: `dates-${physician}@test.local` };

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    db = await import('./db.js');
    await db.withoutActor(async (tx) => {
      await tx.query(`INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())`, [physician, actor.email]);
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name, date_of_birth, retention_until)
         VALUES ($1, $2, 'Dob', 'Test', '1962-04-11', '2033-12-31')`,
        [patient, physician],
      );
    });
  });

  after(async () => {
    await db?.withoutActor(async (tx) => {
      await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
      await tx.query(`DELETE FROM public.patients WHERE physician_id = $1`, [physician]);
      await tx.query(`DELETE FROM public.users WHERE id = $1`, [physician]);
    });
    await db?.pool.end();
    if (db && db.adminPool !== db.pool) await db.adminPool.end();
  });

  it('returns a patient’s date of birth and retention date as YYYY-MM-DD', async () => {
    const { rows } = await db.withActor(actor, (tx) =>
      tx.query(`SELECT date_of_birth, retention_until FROM public.patients WHERE id = $1`, [patient]),
    );
    assert.equal(rows[0].date_of_birth, '1962-04-11');
    assert.equal(rows[0].retention_until, '2033-12-31');
  });

  it('does so on the admin pool and on a bare client, not only the request pool', async () => {
    const admin = await db.withoutActor((tx) => tx.query(`SELECT date_of_birth FROM public.patients WHERE id = $1`, [patient]));
    assert.equal(admin.rows[0].date_of_birth, '1962-04-11');

    // The realtime listener opens its own pg.Client; the registry is process-wide.
    const client = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL });
    await client.connect();
    try {
      const { rows } = await client.query(`SELECT DATE '2026-03-08' AS d, now() AS t`);
      assert.equal(rows[0].d, '2026-03-08');
      // Instants are untouched.
      assert.ok(rows[0].t instanceof Date);
    } finally {
      await client.end();
    }
  });

  it('lets the form-draft chart source print the date of birth instead of crashing on it', async () => {
    const { resolveSources } = await import('./forms/sources.js');
    const result = await db.withActor(actor, (tx) => resolveSources(tx, patient, [{ id: patient, kind: 'chart' }], actor.userId));
    assert.equal(result.error, null);
    assert.match(result.sources[0]!.content, /Date of birth: 1962-04-11\b/);
  });
});
