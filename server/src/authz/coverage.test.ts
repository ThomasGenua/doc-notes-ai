import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import {
  chartAccessDecision,
  coverageGrantState,
  soloModeViolation,
  validateCoverageWindow,
  MAX_COVERAGE_DAYS,
} from './coverage-rules.js';

/**
 * Timed chart coverage.
 *
 * The first block is pure: the window and grant-state rules that the SQL and
 * the access helper both apply, so a boundary cannot be right in one and wrong
 * in the other. The second block needs a migrated database and exercises
 * canAccessChart and /practice/coverage-grants end to end. Synthetic accounts
 * only; no real patient data.
 */

const START = new Date('2026-11-26T09:00:00.000Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe('coverage grant rules', () => {
  it('accepts a window up to 90 days and refuses one longer', () => {
    assert.equal(validateCoverageWindow({ startsAt: START, endsAt: new Date(START.getTime() + MAX_COVERAGE_DAYS * DAY), reason: 'Locum week' }), null);
    assert.match(
      validateCoverageWindow({ startsAt: START, endsAt: new Date(START.getTime() + MAX_COVERAGE_DAYS * DAY + 1), reason: 'Locum week' }) ?? '',
      /90 days/,
    );
  });

  it('refuses an end at or before the start', () => {
    assert.match(validateCoverageWindow({ startsAt: START, endsAt: START, reason: 'x' }) ?? '', /end after it starts/);
    assert.match(validateCoverageWindow({ startsAt: START, endsAt: new Date(START.getTime() - 1), reason: 'x' }) ?? '', /end after it starts/);
  });

  it('requires a reason', () => {
    assert.match(validateCoverageWindow({ startsAt: START, endsAt: new Date(START.getTime() + DAY), reason: '   ' }) ?? '', /why/);
  });

  it('treats starts_at as inclusive and ends_at as exclusive', () => {
    const grant = { startsAt: START, endsAt: new Date(START.getTime() + 8 * HOUR), revokedAt: null };
    assert.equal(coverageGrantState(grant, new Date(START.getTime() - 1)), 'not_started');
    assert.equal(coverageGrantState(grant, START), 'active');
    assert.equal(coverageGrantState(grant, new Date(grant.endsAt.getTime() - 1)), 'active');
    assert.equal(coverageGrantState(grant, grant.endsAt), 'expired');
    assert.equal(coverageGrantState({ ...grant, revokedAt: new Date(START.getTime() + HOUR) }, new Date(START.getTime() + 2 * HOUR)), 'revoked');
  });

  it('allows the owner in either mode, and a grantee only in team coverage', () => {
    const activeGrant = { startsAt: START, endsAt: new Date(START.getTime() + DAY), revokedAt: null };
    assert.equal(chartAccessDecision({ mode: 'solo-clinician', isOwner: true, grant: null, now: START }), true);
    assert.equal(chartAccessDecision({ mode: 'team-coverage', isOwner: true, grant: null, now: START }), true);
    assert.equal(chartAccessDecision({ mode: 'solo-clinician', isOwner: false, grant: activeGrant, now: START }), false);
    assert.equal(chartAccessDecision({ mode: 'team-coverage', isOwner: false, grant: activeGrant, now: START }), true);
    assert.equal(chartAccessDecision({ mode: 'team-coverage', isOwner: false, grant: null, now: START }), false);
    assert.equal(
      chartAccessDecision({ mode: 'team-coverage', isOwner: false, grant: { ...activeGrant, revokedAt: new Date(START.getTime() - 1) }, now: START }),
      false,
    );
  });

  it('reports grants left in a solo deployment, and nothing otherwise', () => {
    assert.equal(soloModeViolation('solo-clinician', 0), null);
    assert.match(soloModeViolation('solo-clinician', 2) ?? '', /2 chart coverage grant/);
    assert.equal(soloModeViolation('team-coverage', 2), null);
  });
});

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('chart coverage with a database', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let db: typeof import('../db.js');
  let canAccessChart: typeof import('./coverage.js').canAccessChart;
  let assertCoverageMode: typeof import('./coverage.js').assertCoverageMode;

  const owner = { id: randomUUID(), email: '' };
  const grantee = { id: randomUUID(), email: '' };
  const otherOwner = { id: randomUUID(), email: '' };
  const practiceId = randomUUID();
  const otherPracticeId = randomUUID();
  const patientCovered = randomUUID();
  const patientNotCovered = randomUUID();
  const otherPatient = randomUUID();
  const token: Record<string, string> = {};

  const actorOf = (user: { id: string; email: string }) => ({ userId: user.id, email: user.email });

  const deleteGrants = () => db.withoutActor((tx) => tx.query('DELETE FROM public.chart_coverage_grants WHERE practice_id = ANY($1::uuid[])', [[practiceId, otherPracticeId]]));

  const makeGrant = (patientId: string, overrides: { startsAt?: Date; endsAt?: Date; revokedAt?: Date | null } = {}) =>
    db.withoutActor(async (tx) => {
      const startsAt = overrides.startsAt ?? new Date(Date.now() - HOUR);
      const endsAt = overrides.endsAt ?? new Date(Date.now() + HOUR);
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO public.chart_coverage_grants
           (practice_id, patient_id, grantee_user_id, granted_by_user_id, role, starts_at, ends_at, revoked_at, reason)
         VALUES ($1, $2, $3, $4, 'locum', $5, $6, $7, 'Locum covering the clinic')
         RETURNING id`,
        [practiceId, patientId, grantee.id, owner.id, startsAt.toISOString(), endsAt.toISOString(), overrides.revokedAt ?? null],
      );
      return rows[0]!.id;
    });

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    ({ canAccessChart, assertCoverageMode } = await import('./coverage.js'));
    const { issueAccessToken } = await import('../auth/tokens.js');

    api = createServer(buildApp());
    await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;

    owner.email = `coverage-owner-${owner.id}@test.local`;
    grantee.email = `coverage-grantee-${grantee.id}@test.local`;
    otherOwner.email = `coverage-other-${otherOwner.id}@test.local`;

    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at)
         VALUES ($1, $2, now()), ($3, $4, now()), ($5, $6, now())`,
        [owner.id, owner.email, grantee.id, grantee.email, otherOwner.id, otherOwner.email],
      );
      await tx.query(
        `INSERT INTO public.practices (id, name, created_by) VALUES ($1, 'Coverage Clinic', $2), ($3, 'Other Clinic', $4)`,
        [practiceId, owner.id, otherPracticeId, otherOwner.id],
      );
      await tx.query(
        `INSERT INTO public.practice_members (practice_id, user_id, role, is_active)
         VALUES ($1, $2, 'owner', true), ($1, $3, 'provider', true), ($4, $5, 'owner', true)`,
        [practiceId, owner.id, grantee.id, otherPracticeId, otherOwner.id],
      );
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name)
         VALUES ($1, $2, 'Covered', 'One'), ($3, $2, 'Covered', 'Two'), ($4, $5, 'Other', 'Clinic')`,
        [patientCovered, owner.id, patientNotCovered, otherPatient, otherOwner.id],
      );
    });

    for (const user of [owner, grantee, otherOwner]) {
      token[user.id] = await issueAccessToken({ userId: user.id, email: user.email });
    }
    process.env.PILOT_TENANCY_MODE = 'team-coverage';
  });

  after(async () => {
    try {
      await deleteGrants().catch(() => undefined);
      await db?.withoutActor(async (tx) => {
        // The patients table refuses a hard delete without this flag; without it
        // the hook threw and left the HTTP listener open, which hung the run.
        await tx.query("SET LOCAL app.allow_destructive_purge='on'");
        await tx.query('DELETE FROM public.patients WHERE id = ANY($1::uuid[])', [[patientCovered, patientNotCovered, otherPatient]]);
        await tx.query('DELETE FROM public.practice_members WHERE practice_id = ANY($1::uuid[])', [[practiceId, otherPracticeId]]);
        await tx.query('DELETE FROM public.practices WHERE id = ANY($1::uuid[])', [[practiceId, otherPracticeId]]);
        await tx.query('DELETE FROM public.users WHERE id = ANY($1::uuid[])', [[owner.id, grantee.id, otherOwner.id]]);
      });
    } finally {
      // finally, not after: a failed cleanup must not keep the process alive.
      process.env.PILOT_TENANCY_MODE = 'solo-clinician';
      if (api) await new Promise<void>((resolve) => api.close(() => resolve()));
      await db?.pool.end();
      if (db && db.adminPool !== db.pool) await db.adminPool.end();
    }
  });

  const call = (user: { id: string }, path: string, init: RequestInit = {}) =>
    fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token[user.id]}`,
        ...(init.headers ?? {}),
      },
    });

  it('always lets the owner in, grant or no grant', async () => {
    assert.equal(await canAccessChart(actorOf(owner), patientCovered, { write: false }), true);
    assert.equal(await canAccessChart(actorOf(owner), patientCovered, { write: true }), true);
    // Another practice's chart is not the owner's. This assertion previously
    // said `true`, which would have been a cross-practice chart read.
    assert.equal(await canAccessChart(actorOf(owner), otherPatient, { write: true }), false);
  });

  it('lets an active grantee read and write, and denies outside the window', async () => {
    await deleteGrants();
    const now = new Date();
    const activeId = await makeGrant(patientCovered, { startsAt: new Date(now.getTime() - HOUR), endsAt: new Date(now.getTime() + HOUR) });
    assert.equal(await canAccessChart(actorOf(grantee), patientCovered, { write: false }), true);
    assert.equal(await canAccessChart(actorOf(grantee), patientCovered, { write: true }), true);

    await db.withoutActor((tx) => tx.query('DELETE FROM public.chart_coverage_grants WHERE id = $1', [activeId]));

    await makeGrant(patientCovered, { startsAt: new Date(now.getTime() + HOUR), endsAt: new Date(now.getTime() + 2 * HOUR) });
    assert.equal(await canAccessChart(actorOf(grantee), patientCovered, { write: false }), false, 'before starts_at');

    await deleteGrants();
    await makeGrant(patientCovered, { startsAt: new Date(now.getTime() - 2 * HOUR), endsAt: new Date(now.getTime() - HOUR) });
    assert.equal(await canAccessChart(actorOf(grantee), patientCovered, { write: false }), false, 'after ends_at');

    await deleteGrants();
    await makeGrant(patientCovered, { revokedAt: new Date(now.getTime() - 1_000) });
    assert.equal(await canAccessChart(actorOf(grantee), patientCovered, { write: false }), false, 'after revoke');
  });

  it('does not open another patient with a grant for one', async () => {
    await deleteGrants();
    await makeGrant(patientCovered);
    assert.equal(await canAccessChart(actorOf(grantee), patientCovered, { write: false }), true);
    assert.equal(await canAccessChart(actorOf(grantee), patientNotCovered, { write: false }), false);
  });

  it('is inert in solo mode and refuses to start with grants present', async () => {
    await deleteGrants();
    await makeGrant(patientCovered);
    process.env.PILOT_TENANCY_MODE = 'solo-clinician';
    try {
      assert.equal(await canAccessChart(actorOf(grantee), patientCovered, { write: true }), false);
      await assert.rejects(assertCoverageMode(), /solo-clinician/);
    } finally {
      process.env.PILOT_TENANCY_MODE = 'team-coverage';
    }
  });

  it('refuses a grant from another practice and hides this practice’s grants from it', async () => {
    await deleteGrants();
    const created = await call(owner, '/practice/coverage-grants', {
      method: 'POST',
      body: JSON.stringify({
        practiceId,
        patientId: patientCovered,
        granteeUserId: grantee.id,
        role: 'locum',
        startsAt: new Date(Date.now() - HOUR).toISOString(),
        endsAt: new Date(Date.now() + DAY).toISOString(),
        reason: 'Locum covering the clinic',
      }),
    });
    assert.equal(created.status, 201);

    const foreignGrant = await call(otherOwner, '/practice/coverage-grants', {
      method: 'POST',
      body: JSON.stringify({
        practiceId,
        patientId: patientCovered,
        granteeUserId: otherOwner.id,
        role: 'locum',
        startsAt: new Date(Date.now() - HOUR).toISOString(),
        endsAt: new Date(Date.now() + DAY).toISOString(),
        reason: 'Not my chart',
      }),
    });
    assert.equal(foreignGrant.status, 403);

    const foreignRead = await call(otherOwner, `/practice/coverage-grants?practiceId=${practiceId}`);
    assert.equal(foreignRead.status, 403);

    const ownRead = await call(otherOwner, `/practice/coverage-grants?practiceId=${otherPracticeId}`);
    assert.equal(ownRead.status, 200);
    assert.deepEqual((await ownRead.json() as { grants: unknown[] }).grants, []);
  });

  it('refuses a window longer than 90 days and an empty reason', async () => {
    const tooLong = await call(owner, '/practice/coverage-grants', {
      method: 'POST',
      body: JSON.stringify({
        practiceId,
        patientId: patientCovered,
        granteeUserId: grantee.id,
        role: 'resident',
        startsAt: new Date().toISOString(),
        endsAt: new Date(Date.now() + 91 * DAY).toISOString(),
        reason: 'Too long',
      }),
    });
    assert.equal(tooLong.status, 400);

    const noReason = await call(owner, '/practice/coverage-grants', {
      method: 'POST',
      body: JSON.stringify({
        practiceId,
        patientId: patientCovered,
        granteeUserId: grantee.id,
        role: 'resident',
        startsAt: new Date().toISOString(),
        endsAt: new Date(Date.now() + DAY).toISOString(),
        reason: '   ',
      }),
    });
    assert.equal(noReason.status, 400);
  });

  it('revokes softly and denies immediately', async () => {
    await deleteGrants();
    const id = await makeGrant(patientCovered);
    const revoked = await call(owner, `/practice/coverage-grants/${id}`, { method: 'DELETE' });
    assert.equal(revoked.status, 200);
    assert.ok((await revoked.json() as { grant: { revokedAt: string | null } }).grant.revokedAt);
    assert.equal(await canAccessChart(actorOf(grantee), patientCovered, { write: true }), false);

    const row = await db.withoutActor(async (tx) => (await tx.query<{ revoked_at: Date | null }>(
      'SELECT revoked_at FROM public.chart_coverage_grants WHERE id = $1', [id],
    )).rows[0]);
    assert.ok(row?.revoked_at, 'the row remains, revoked');
  });
});
