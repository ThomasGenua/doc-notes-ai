import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

/**
 * The settings round-trip, and the fact that one clinician's policy is not
 * another's.
 *
 * The old screen wrote one localStorage key per browser, so "ownership" was
 * whoever used that laptop. The API scopes by the authenticated physician and
 * the database policy carries the same predicate.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('reminder settings', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  let settings: typeof import('./settings.js');

  const physicianA = randomUUID();
  const physicianB = randomUUID();
  const practiceA = randomUUID();
  const practiceB = randomUUID();
  const suffix = randomUUID().slice(0, 8);

  const actorA = () => ({ userId: physicianA, email: `synthetic-a-${suffix}@example.test` });
  const actorB = () => ({ userId: physicianB, email: `synthetic-b-${suffix}@example.test` });

  before(async () => {
    db = await import('../db.js');
    settings = await import('./settings.js');

    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at)
         VALUES ($1, $2, now()), ($3, $4, now())`,
        [physicianA, `synthetic-a-${suffix}@example.test`, physicianB, `synthetic-b-${suffix}@example.test`],
      );
      await tx.query(
        `INSERT INTO public.practices (id, name, created_by)
         VALUES ($1, $2, $3), ($4, $5, $6)`,
        [practiceA, `Synthetic Practice A ${suffix}`, physicianA, practiceB, `Synthetic Practice B ${suffix}`, physicianB],
      );
      await tx.query(
        `INSERT INTO public.practice_members (practice_id, user_id, role, is_active)
         VALUES ($1, $2, 'owner', true), ($3, $4, 'owner', true)`,
        [practiceA, physicianA, practiceB, physicianB],
      );
    });
  });

  after(async () => {
    await db?.withoutActor(async (tx) => {
      await tx.query(`DELETE FROM public.reminder_settings WHERE physician_id IN ($1, $2)`, [physicianA, physicianB]);
      await tx.query(`DELETE FROM public.practice_members WHERE user_id IN ($1, $2)`, [physicianA, physicianB]);
      await tx.query(`DELETE FROM public.practices WHERE id IN ($1, $2)`, [practiceA, practiceB]);
      await tx.query(`DELETE FROM public.users WHERE id IN ($1, $2)`, [physicianA, physicianB]);
    });
    await db?.pool.end();
  });

  it('returns defaults and saved:false before anything has been saved', async () => {
    const state = await settings.loadReminderSettings(actorA());
    assert.equal(state.practice?.id, practiceA);
    assert.equal(state.saved, false);
    assert.equal(state.settings.enabled, false);
    assert.equal(state.settings.channel, 'email');
  });

  it('round-trips a saved policy', async () => {
    const saved = await settings.saveReminderSettings(actorA(), {
      enabled: true,
      visitReminderHoursBefore: 72,
      portalMessageNudge: true,
      followUpNudge: true,
      includeClinicName: true,
      channel: 'email',
    });
    assert.equal(saved.saved, true);
    assert.equal(saved.practice?.id, practiceA);
    assert.equal(saved.settings.visitReminderHoursBefore, 72);

    const reloaded = await settings.loadReminderSettings(actorA());
    assert.equal(reloaded.saved, true);
    assert.equal(reloaded.settings.enabled, true);
    assert.equal(reloaded.settings.visitReminderHoursBefore, 72);
    assert.equal(reloaded.settings.portalMessageNudge, true);
    assert.equal(reloaded.settings.followUpNudge, true);
    assert.equal(reloaded.settings.includeClinicName, true);
  });

  it('does not show one clinician the other clinician’s row', async () => {
    const other = await settings.loadReminderSettings(actorB());
    assert.equal(other.practice?.id, practiceB);
    assert.equal(other.saved, false);
    assert.equal(other.settings.enabled, false);

    await settings.saveReminderSettings(actorB(), {
      enabled: false,
      visitReminderHoursBefore: 24,
      portalMessageNudge: false,
      followUpNudge: false,
      includeClinicName: false,
      channel: 'email',
    });

    const stillA = await settings.loadReminderSettings(actorA());
    assert.equal(stillA.settings.enabled, true, 'B’s save must not rewrite A’s policy');
    assert.equal(stillA.settings.visitReminderHoursBefore, 72);

    const rows = await db.withoutActor(async (tx) =>
      tx.query<{ physician_id: string; practice_id: string; enabled: boolean }>(
        `SELECT physician_id, practice_id, enabled FROM public.reminder_settings
          WHERE physician_id IN ($1, $2) ORDER BY physician_id`,
        [physicianA, physicianB],
      ),
    );
    assert.equal(rows.rows.length, 2);
    for (const row of rows.rows) {
      assert.equal(row.physician_id === physicianA ? practiceA : practiceB, row.practice_id);
    }
  });

  it('rejects a window outside 24–168 hours and a channel it cannot deliver', async () => {
    for (const hours of [12, 23, 169, 400, 48.5]) {
      await assert.rejects(
        settings.saveReminderSettings(actorA(), {
          enabled: true,
          visitReminderHoursBefore: hours,
          portalMessageNudge: true,
          followUpNudge: true,
          includeClinicName: false,
          channel: 'email',
        }),
        /between 24 and 168 hours/,
      );
    }

    await assert.rejects(
      settings.saveReminderSettings(actorA(), {
        enabled: true,
        visitReminderHoursBefore: 48,
        portalMessageNudge: true,
        followUpNudge: true,
        includeClinicName: false,
        channel: 'sms',
      }),
      /Email is the only supported reminder channel/,
    );
  });
});
