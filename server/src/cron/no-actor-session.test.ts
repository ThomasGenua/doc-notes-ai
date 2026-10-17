import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Executor } from '../db.js';

/**
 * /cron/briefs and /cron/triage hold one admin connection outside any
 * transaction, and used to take it from the pool as they found it. A pooled
 * session that has served a transaction-bound actor keeps request.jwt.claims
 * as '' afterwards, and auth.uid() raises 22P02 on ''. Both routes record each
 * disclosure through log_phi_disclosure, which reads auth.uid(), and triage's
 * UPDATE fires the portal_messages audit trigger, which reads it too. On such
 * a connection every item was skipped as "disclosure audit failed": closed,
 * so nothing reached the model, but no brief or triage was ever produced.
 *
 * Migration 0056 makes auth.uid(), auth.role() and auth.email() read '' as no
 * actor, which removes the failure at the source; connectWithoutActor() stays
 * as defence in depth.
 *
 * The routes read every physician's appointments and messages, and node:test
 * runs files concurrently against one database, so calling them here would
 * brief and triage other suites' fixtures. This runs the two statements that
 * failed, against this suite's own rows, on the connection the routes take.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);
const HERE = path.dirname(fileURLToPath(import.meta.url));

describe('scheduled AI routes on a reused admin connection', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  const physicianId = randomUUID();
  const patientId = randomUUID();
  const messageId = randomUUID();

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    db = await import('../db.js');
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())`,
        [physicianId, `cron-claims-${physicianId}@test.local`],
      );
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name) VALUES ($1, $2, 'Cron', 'Claims')`,
        [patientId, physicianId],
      );
      await tx.query(
        `INSERT INTO public.portal_messages (id, patient_id, physician_id, sender_type, subject, content)
         VALUES ($1, $2, $3, 'patient', 'Synthetic refill request', 'Synthetic message')`,
        [messageId, patientId, physicianId],
      );
    });
  });

  after(async () => {
    await db?.pool.end();
    if (db?.adminPool !== db?.pool) await db?.adminPool.end();
  });

  /** Leaves an idle admin connection as a transaction-bound actor does; returns its backend pid. */
  async function reusedConnection(): Promise<number> {
    const client = await db.adminPool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ sub: physicianId, role: 'authenticated' }),
      ]);
      await client.query('COMMIT');
      const { rows } = await client.query<{ claims: string; pid: number }>(
        "SELECT current_setting('request.jwt.claims', true) AS claims, pg_backend_pid() AS pid",
      );
      assert.equal(rows[0]!.claims, '', 'precondition: the session keeps an empty placeholder');
      return rows[0]!.pid;
    } finally {
      client.release();
    }
  }

  // The statements the routes run, scoped to this suite's rows.
  const disclose = (client: Executor) =>
    client.query('SELECT public.log_phi_disclosure($1, $2, $3, $4)', [
      physicianId,
      patientId,
      'ai:cron-triage',
      JSON.stringify({ provider: 'synthetic' }),
    ]);
  const triage = (client: Executor) =>
    client.query(
      `UPDATE public.portal_messages
          SET category = 'refill', urgency = 'normal', suggested_reply = 'Synthetic reply', triaged_at = now()
        WHERE id = $1`,
      [messageId],
    );
  const backendPid = async (client: Executor) =>
    (await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid;

  it('reads the empty placeholder the pool hands back as no actor', async () => {
    const pid = await reusedConnection();
    const client = await db.adminPool.connect();
    try {
      assert.equal(await backendPid(client), pid, 'the pool should hand back the connection the actor left');
      const { rows } = await client.query<{ uid: string | null; role: string | null; email: string | null }>(
        'SELECT auth.uid() AS uid, auth.role() AS role, auth.email() AS email',
      );
      assert.deepEqual({ ...rows[0] }, { uid: null, role: null, email: null });
    } finally {
      client.release();
    }
  });

  it('still fails closed on claims that are not JSON', async () => {
    const client = await db.adminPool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('request.jwt.claims', 'not-json', true)");
      await assert.rejects(client.query('SELECT auth.uid()'), { code: '22P02' });
    } finally {
      await client.query('ROLLBACK').catch(() => {});
      client.release();
    }
  });

  it('reads the actor from bound claims', async () => {
    const client = await db.adminPool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ sub: physicianId, role: 'authenticated', email: 'synthetic@test.local' }),
      ]);
      const { rows } = await client.query<{ uid: string; role: string; email: string }>(
        'SELECT auth.uid() AS uid, auth.role() AS role, auth.email() AS email',
      );
      assert.deepEqual({ ...rows[0] }, { uid: physicianId, role: 'authenticated', email: 'synthetic@test.local' });
    } finally {
      await client.query('ROLLBACK').catch(() => {});
      client.release();
    }
  });

  it('records both, as system-initiated, on the connection connectWithoutActor() returns', async () => {
    const pid = await reusedConnection();
    const client = await db.connectWithoutActor();
    try {
      assert.equal(await backendPid(client), pid, 'the pool should hand back the connection the actor left');
      const { rows } = await client.query<{ uid: string | null }>('SELECT auth.uid() AS uid');
      assert.equal(rows[0]!.uid, null);
      await disclose(client);
      await triage(client);
    } finally {
      client.release();
    }

    const { rows } = await db.withoutActor((tx) =>
      tx.query<{ action: string; table_name: string; record_id: string | null; actor_id: string | null }>(
        `SELECT action, table_name, record_id, actor_id FROM public.audit_logs
          WHERE physician_id = $1 AND patient_id = $2 AND action IN ('disclose', 'update')`,
        [physicianId, patientId],
      ),
    );
    assert.deepEqual(
      rows.map((r) => [r.action, r.table_name, r.record_id, r.actor_id]).sort(),
      [
        ['disclose', 'ai:cron-triage', null, null],
        ['update', 'portal_messages', messageId, null],
      ],
    );
  });
});

describe('scheduled AI routes', () => {
  it('take their admin connection from connectWithoutActor()', () => {
    const src = readFileSync(path.join(HERE, 'routes.ts'), 'utf8');
    assert.equal(src.match(/await connectWithoutActor\(\)/g)?.length, 2);
    assert.doesNotMatch(src, /adminPool\.connect\(/, 'a scheduled route takes an admin connection without binding the no-actor context');
  });
});
