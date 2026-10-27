import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * Telehealth disclosure recording.
 *
 * A video visit sends the patient's face and voice, live, to a bridge operated
 * by a third party. Every other third-party transmission in this application
 * records a disclosure first; this one recorded nothing, so the largest
 * disclosure the product makes was the only one missing from the audit trail.
 *
 * Requires a database, gated like the rest.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('telehealth disclosure', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let db: typeof import('../db.js');
  let alice: { id: string; token: string };
  let bob: { id: string; token: string };
  let alicePatient = '';

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    const { issueAccessToken } = await import('../auth/tokens.js');

    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;

    const makeUser = async () => {
      const id = randomUUID();
      const email = `tele-${id}@test.local`;
      await db.withoutActor(async (tx) => {
        await tx.query(
          `INSERT INTO public.users (id, email, email_confirmed_at)
           VALUES ($1, $2, now()) ON CONFLICT (id) DO NOTHING`,
          [id, email],
        );
        // Clinical routes require an active subscription (#252).
        await tx.query(
          `INSERT INTO public.gptdoc_subscriptions (user_id, plan_key, status)
           VALUES ($1, 'pro_monthly', 'active') ON CONFLICT (user_id) DO NOTHING`,
          [id],
        );
      });
      return { id, token: await issueAccessToken({ userId: id, email }) };
    };

    alice = await makeUser();
    bob = await makeUser();

    alicePatient = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name)
         VALUES ($1, $2, 'Tele', 'Patient')`,
        [alicePatient, alice.id],
      );
    });
  });

  after(async () => {
    await db?.withoutActor(async (tx) => {
      await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
      await tx.query(`DELETE FROM public.patients WHERE id = $1`, [alicePatient]);
    });
    if (api) await new Promise<void>((r) => api.close(() => r()));
    await db?.pool.end();
  });

  const post = (token: string, body: unknown) =>
    fetch(`${baseUrl}/clinical/telehealth-disclosure`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });

  it('records the disclosure against the patient and the bridge', async () => {
    const res = await post(alice.token, {
      patientId: alicePatient,
      room: 'gptdoc-deadbeef',
      bridge: 'meet.jit.si',
    });
    assert.equal(res.status, 201);

    const row = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{
        action: string;
        table_name: string;
        patient_id: string;
        new_values: Record<string, unknown>;
      }>(
        `SELECT action, table_name, patient_id, new_values FROM public.audit_logs
          WHERE physician_id = $1 AND action = 'disclose'
          ORDER BY seq DESC LIMIT 1`,
        [alice.id],
      );
      return rows[0]!;
    });

    assert.equal(row.patient_id, alicePatient, 'the disclosure must name the patient');
    assert.equal(row.table_name, 'telehealth:meet.jit.si', 'and the bridge it went to');
    assert.deepEqual(row.new_values.media, ['audio', 'video']);
    assert.equal(row.new_values.room, 'gptdoc-deadbeef');
  });

  it('records whether the bridge was the public one, per visit', async () => {
    // A fact about the encounter, not about today's configuration — the config
    // will change and the encounter will not, so inferring it later from
    // VITE_JITSI_DOMAIN would misdescribe every past visit.
    await post(alice.token, { patientId: alicePatient, room: 'r2', bridge: 'video.clinic.example' });

    const rows = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ new_values: { bridge: string; public_bridge: boolean } }>(
        `SELECT new_values FROM public.audit_logs
          WHERE physician_id = $1 AND action = 'disclose' ORDER BY seq`,
        [alice.id],
      );
      return rows;
    });

    const byBridge = new Map(rows.map((r) => [r.new_values.bridge, r.new_values.public_bridge]));
    assert.equal(byBridge.get('meet.jit.si'), true);
    assert.equal(byBridge.get('video.clinic.example'), false);
  });

  it('refuses to record against a patient who is not the caller\'s', async () => {
    // log_phi_disclosure pins the physician to auth.uid() but does not check
    // the patient, so without the route's own check a clinician could write
    // another practice's patient id into their own stream.
    const res = await post(bob.token, {
      patientId: alicePatient,
      room: 'gptdoc-intruder',
      bridge: 'meet.jit.si',
    });
    assert.equal(res.status, 403);

    const leaked = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM public.audit_logs WHERE physician_id = $1`,
        [bob.id],
      );
      return Number(rows[0]!.n);
    });
    assert.equal(leaked, 0, 'nothing may be written for a patient the caller does not hold');
  });

  it('rejects a request that names no patient or no bridge', async () => {
    assert.equal((await post(alice.token, { room: 'r', bridge: 'meet.jit.si' })).status, 400);
    assert.equal((await post(alice.token, { patientId: alicePatient, room: 'r' })).status, 400);
  });

  it('requires authentication', async () => {
    const res = await fetch(`${baseUrl}/clinical/telehealth-disclosure`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ patientId: alicePatient, bridge: 'meet.jit.si' }),
    });
    assert.equal(res.status, 401);
  });
});
