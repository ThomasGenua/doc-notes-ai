import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

/**
 * What the write-side policies refuse, and what they still admit.
 *
 * Three migrations (20260916120000, 20260916130000, 20260916140000) and
 * server/migrations/0011 changed who may write what. Each assertion here is
 * one thing a caller with a session token could previously do and now
 * cannot, paired with the legitimate version of the same write, so a policy
 * that simply refused everything would fail this suite as surely as one that
 * refused nothing:
 *
 *   - a physician filing a note, message or appointment against another
 *     physician's patient (patient_id was never checked, only physician_id);
 *   - anyone enrolling themselves as owner of any practice;
 *   - a portal patient booking as 'confirmed', with overlap_override, or for
 *     four hours — none of which the screen sends;
 *   - a portal patient messaging a physician who is not theirs;
 *   - the admin connection rewriting consent history.
 *
 * It also pins the portal identity itself. private.current_portal_patient_id()
 * was fixed in 20260730080000 to read public.users, and 20260821195648
 * re-created it reading auth.users — a table nothing populates on the
 * standalone server — so every portal policy compared against NULL and the
 * portal refused its own patients. That is the first assertion, and the
 * reason the portal cases below can run at all.
 *
 * Exercised as SQL under withActor rather than through HTTP: these are
 * database policies, and the app-layer registry has its own suite.
 *
 * Requires a database, gated like the other authz suites.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('write-side policies: patient ownership, practice enrolment, portal shape', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');

  const physicianA = { userId: randomUUID(), email: `pws-a-${randomUUID()}@test.local` };
  const physicianB = { userId: randomUUID(), email: `pws-b-${randomUUID()}@test.local` };
  /** The portal login for physician B's patient. */
  const portalUser = { userId: randomUUID(), email: `pws-u-${randomUUID()}@test.local` };
  const patientOfA = randomUUID();
  const patientOfB = randomUUID();
  const practiceOfA = randomUUID();
  const practiceOfB = randomUUID();
  const appointmentOfA = randomUUID();

  const RLS = /row-level security/;

  before(async () => {
    db = await import('../db.js');
    await db.withoutActor(async (tx) => {
      for (const u of [physicianA, physicianB, portalUser]) {
        await tx.query(
          `INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())`,
          [u.userId, u.email],
        );
      }
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name)
         VALUES ($1, $2, 'Pat', 'Alpha'), ($3, $4, 'Pat', 'Bravo')`,
        [patientOfA, physicianA.userId, patientOfB, physicianB.userId],
      );
      await tx.query(
        `INSERT INTO public.practices (id, name, created_by) VALUES ($1, 'Practice A', $2), ($3, 'Practice B', $4)`,
        [practiceOfA, physicianA.userId, practiceOfB, physicianB.userId],
      );
      await tx.query(
        `INSERT INTO public.appointments (id, physician_id, patient_id, patient_name, scheduled_at, duration_minutes, status)
         VALUES ($1, $2, $3, 'Pat Alpha', now() + interval '3 days', 30, 'scheduled')`,
        [appointmentOfA, physicianA.userId, patientOfA],
      );
      await tx.query(
        `INSERT INTO public.patient_portal_accounts (patient_id, email, is_active) VALUES ($1, $2, true)`,
        [patientOfB, portalUser.email],
      );
    });
  });

  after(async () => {
    await db?.withoutActor(async (tx) => {
      // patients refuses DELETE unless the purge flag is armed in the same
      // transaction — the retention guard, doing its job on a test fixture.
      await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
      const physicians = [physicianA.userId, physicianB.userId];
      await tx.query(`DELETE FROM public.portal_messages WHERE physician_id = ANY($1)`, [physicians]);
      await tx.query(`DELETE FROM public.clinical_alerts WHERE physician_id = ANY($1)`, [physicians]);
      await tx.query(`DELETE FROM public.care_gaps WHERE physician_id = ANY($1)`, [physicians]);
      await tx.query(`DELETE FROM public.sdoh_factors WHERE patient_id = ANY($1)`, [[patientOfA, patientOfB]]);
      await tx.query(`DELETE FROM public.appointments WHERE physician_id = ANY($1)`, [physicians]);
      await tx.query(`DELETE FROM public.practice_members WHERE practice_id = ANY($1)`, [[practiceOfA, practiceOfB]]);
      await tx.query(`DELETE FROM public.practices WHERE id = ANY($1)`, [[practiceOfA, practiceOfB]]);
      await tx.query(`DELETE FROM public.patient_portal_accounts WHERE patient_id = ANY($1)`, [[patientOfA, patientOfB]]);
      await tx.query(`DELETE FROM public.patient_ai_consent_events WHERE physician_id = ANY($1)`, [physicians]);
      await tx.query(`DELETE FROM public.patients WHERE id = ANY($1)`, [[patientOfA, patientOfB]]);
      await tx.query(`DELETE FROM public.users WHERE id = ANY($1)`, [[...physicians, portalUser.userId]]);
    });
    await db?.pool.end();
    if (db?.adminPool !== db?.pool) await db?.adminPool.end();
  });

  const as = (actor: { userId: string; email: string }) =>
    (sql: string, params: unknown[] = []) =>
      db.withActor(actor, (tx) => tx.query(sql, params));

  // ------------------------------------------------------------ identity

  it('resolves a portal login created only in public.users', async () => {
    // The regression. Fails with NULL against the auth.users body.
    const { rows } = await as(portalUser)(`SELECT private.current_portal_patient_id() AS id`);
    assert.equal(rows[0]!.id, patientOfB);
  });

  // ------------------------------------------------- physician: patient_id

  it('refuses a physician filing a message against another physician’s patient', async () => {
    await assert.rejects(
      as(physicianA)(
        `INSERT INTO public.portal_messages (patient_id, physician_id, sender_type, subject, content)
         VALUES ($1, $2, 'physician', 's', 'c')`,
        [patientOfB, physicianA.userId],
      ),
      RLS,
    );
  });

  it('still admits the same message against their own patient', async () => {
    const { rowCount } = await as(physicianA)(
      `INSERT INTO public.portal_messages (patient_id, physician_id, sender_type, subject, content)
       VALUES ($1, $2, 'physician', 's', 'c')`,
      [patientOfA, physicianA.userId],
    );
    assert.equal(rowCount, 1);
  });

  it('refuses booking an appointment for another physician’s patient', async () => {
    await assert.rejects(
      as(physicianA)(
        `INSERT INTO public.appointments (physician_id, patient_id, patient_name, scheduled_at, duration_minutes, status)
         VALUES ($1, $2, 'Pat Bravo', now() + interval '5 days', 30, 'scheduled')`,
        [physicianA.userId, patientOfB],
      ),
      RLS,
    );
  });

  it('refuses re-pointing an existing appointment at another physician’s patient', async () => {
    // UPDATE policies used to have no WITH CHECK, so the row could leave the
    // writer's scope by changing patient_id.
    await assert.rejects(
      as(physicianA)(`UPDATE public.appointments SET patient_id = $1 WHERE id = $2`, [patientOfB, appointmentOfA]),
      RLS,
    );
  });

  it('still admits an ordinary update to their own appointment', async () => {
    const { rowCount } = await as(physicianA)(`UPDATE public.appointments SET notes = 'ok' WHERE id = $1`, [appointmentOfA]);
    assert.equal(rowCount, 1);
  });

  // ------------------------------------------------- practice enrolment

  it('refuses self-enrolment as owner of a practice someone else created', async () => {
    await assert.rejects(
      as(physicianA)(
        `INSERT INTO public.practice_members (practice_id, user_id, role) VALUES ($1, $2, 'owner')`,
        [practiceOfB, physicianA.userId],
      ),
      RLS,
    );
  });

  it('still admits enrolling as owner of a practice you created', async () => {
    const { rowCount } = await as(physicianA)(
      `INSERT INTO public.practice_members (practice_id, user_id, role) VALUES ($1, $2, 'owner')`,
      [practiceOfA, physicianA.userId],
    );
    assert.equal(rowCount, 1);
  });

  // ----------------------------------------------------------- call link

  it('keeps an https call link on a physician’s own visit', async () => {
    const { rowCount } = await as(physicianA)(
      `UPDATE public.appointments SET appointment_type = 'telehealth', call_link = $2 WHERE id = $1`,
      [appointmentOfA, 'https://meet.example.test/j/123?pwd=abc'],
    );
    assert.equal(rowCount, 1);
  });

  it('refuses a call link that is not https, or not a link at all', async () => {
    for (const link of ['javascript:alert(1)', 'http://meet.example.test/j/1', 'https://meet.example.test/j/1 and more', `https://x.test/${'a'.repeat(2048)}`]) {
      await assert.rejects(
        as(physicianA)(`UPDATE public.appointments SET call_link = $2 WHERE id = $1`, [appointmentOfA, link]),
        /appointments_call_link_https/,
        link.slice(0, 40),
      );
    }
  });

  // -------------------------------------------------------- portal: shape

  /** A portal booking with the given scheduled_at, duration and status; `overlapOverride` adds that column. */
  const portalBooking = (values: string, overlapOverride = false) =>
    as(portalUser)(
      `INSERT INTO public.appointments (physician_id, patient_id, patient_name, scheduled_at, duration_minutes, status${overlapOverride ? ', overlap_override' : ''})
       VALUES ($1, $2, 'Pat Bravo', ${values}${overlapOverride ? ', true' : ''})`,
      [physicianB.userId, patientOfB],
    );

  it('refuses a portal booking that starts as confirmed', async () => {
    await assert.rejects(portalBooking(`now() + interval '2 days', 30, 'confirmed'`), RLS);
  });

  it('refuses a portal booking that overrides the conflict check', async () => {
    await assert.rejects(portalBooking(`now() + interval '2 days', 30, 'scheduled'`, true), RLS);
  });

  it('refuses a portal booking that blocks the day', async () => {
    await assert.rejects(portalBooking(`now() + interval '2 days', 240, 'scheduled'`), RLS);
  });

  it('refuses a portal booking that carries a call link, which a clinician’s Join call would open', async () => {
    await assert.rejects(
      as(portalUser)(
        `INSERT INTO public.appointments (physician_id, patient_id, patient_name, scheduled_at, duration_minutes, status, appointment_type, call_link)
         VALUES ($1, $2, 'Pat Bravo', now() + interval '2 days', 30, 'scheduled', 'telehealth', 'https://meet.example.test/x')`,
        [physicianB.userId, patientOfB],
      ),
      RLS,
    );
  });

  it('admits the booking the self-scheduling screen actually sends', async () => {
    const { rowCount } = await portalBooking(`date_trunc('day', now()) + interval '1 day 10 hours', 30, 'scheduled'`);
    assert.equal(rowCount, 1);
  });

  it('shows the portal user which slots its physician has taken, and shows a physician nothing', async () => {
    const forPatient = await as(portalUser)(
      `SELECT count(*)::int AS n FROM public.portal_booked_slots(now(), now() + interval '2 days')`,
    );
    assert.equal(forPatient.rows[0]!.n, 1);

    const forPhysician = await as(physicianA)(
      `SELECT count(*)::int AS n FROM public.portal_booked_slots(now(), now() + interval '2 days')`,
    );
    assert.equal(forPhysician.rows[0]!.n, 0);
  });

  // ---------------------------------------------------- portal: recipient

  it('refuses a portal message to a physician who is not the patient’s', async () => {
    await assert.rejects(
      as(portalUser)(
        `INSERT INTO public.portal_messages (patient_id, physician_id, sender_type, subject, content)
         VALUES ($1, $2, 'patient', 's', 'c')`,
        [patientOfB, physicianA.userId],
      ),
      RLS,
    );
  });

  it('still admits a portal message to the patient’s own physician', async () => {
    const { rowCount } = await as(portalUser)(
      `INSERT INTO public.portal_messages (patient_id, physician_id, sender_type, subject, content)
       VALUES ($1, $2, 'patient', 's', 'c')`,
      [patientOfB, physicianB.userId],
    );
    assert.equal(rowCount, 1);
  });

  // ------------------------------------------------ consent: append-only

  // ------------------------------------------------- portal: screenings

  /** A PHQ-9 as the portal sends it, with this answer to question 9 (thoughts of self-harm). */
  const sendPhq9 = async (q9: number, physicianId: string | null = null) => {
    const { rows } = await as(portalUser)(
      `INSERT INTO public.behavioral_screenings
         (patient_id, physician_id, screening_type, responses, total_score, severity, completed_by)
       VALUES ($1, $2, 'PHQ-9', $3::jsonb, $4, 'Minimal', 'patient') RETURNING id, physician_id`,
      [patientOfB, physicianId, JSON.stringify({ q1: 1, q2: 0, q3: 0, q4: 0, q5: 0, q6: 0, q7: 0, q8: 0, q9 }), 1 + q9],
    );
    return rows[0] as { id: string; physician_id: string };
  };
  const alertFor = async (screeningId: string) => {
    const { rows } = await as(physicianB)(
      `SELECT severity, title, description, patient_name FROM public.clinical_alerts WHERE source_id = $1`,
      [screeningId],
    );
    return rows as Array<{ severity: string; title: string; description: string; patient_name: string }>;
  };

  it('files a portal screening with the patient’s own physician, who can read it', async () => {
    // It was stored with no physician at all, and physicians read by that column.
    const sent = await sendPhq9(0);
    assert.equal(sent.physician_id, physicianB.userId);
    const read = await as(physicianB)(`SELECT responses FROM public.behavioral_screenings WHERE id = $1`, [sent.id]);
    assert.equal(read.rows[0]?.responses.q1, 1);
    const elsewhere = await as(physicianA)(`SELECT id FROM public.behavioral_screenings WHERE id = $1`, [sent.id]);
    assert.equal(elsewhere.rowCount, 0);
  });

  it('files it there whoever the browser names', async () => {
    assert.equal((await sendPhq9(0, physicianA.userId)).physician_id, physicianB.userId);
  });

  it('tells the physician, and marks an answer about self-harm critical', async () => {
    const routine = await alertFor((await sendPhq9(0)).id);
    assert.deepEqual(routine.map((alert) => [alert.severity, alert.patient_name]), [['info', 'Pat Bravo']]);

    const [urgent] = await alertFor((await sendPhq9(2)).id);
    assert.equal(urgent?.severity, 'critical');
    assert.match(urgent!.title, /self-harm/);
    assert.match(urgent!.description, /more than half the days/);
  });

  it('marks a patient who does not feel safe at home critical', async () => {
    const { rows } = await as(portalUser)(
      `INSERT INTO public.sdoh_screenings (patient_id, screening_type, responses, total_score, risk_level, completed_by)
       VALUES ($1, 'PRAPARE', '{"interpersonal_safety": false, "food_insecurity": false}'::jsonb, 1, 'moderate', 'patient')
       RETURNING id, physician_id`,
      [patientOfB],
    );
    assert.equal(rows[0]!.physician_id, physicianB.userId);
    assert.equal((await alertFor(rows[0]!.id))[0]?.severity, 'critical');
  });

  it('raises nothing for a screening the clinician recorded', async () => {
    const { rows } = await as(physicianB)(
      `INSERT INTO public.behavioral_screenings (patient_id, physician_id, screening_type, responses, total_score, severity, completed_by)
       VALUES ($1, $2, 'phq9', '{"8": 3}'::jsonb, 3, 'minimal', 'provider') RETURNING id`,
      [patientOfB, physicianB.userId],
    );
    assert.deepEqual(await alertFor(rows[0]!.id), []);
  });

  it('refuses to rewrite consent history even on the admin connection', async () => {
    await db.withoutActor((tx) =>
      tx.query(
        `INSERT INTO public.patient_ai_consent_events
           (physician_id, patient_id, recorded_by, action, consent_kind, notice_version, notice_text, gateway_host, boundary_acknowledged)
         VALUES ($1, $2, $1, 'granted', 'cross-border', 'v1', 'notice', 'host', true)`,
        [physicianA.userId, patientOfA],
      ),
    );
    await assert.rejects(
      db.withoutActor((tx) =>
        tx.query(`UPDATE public.patient_ai_consent_events SET action = 'withdrawn' WHERE patient_id = $1`, [patientOfA]),
      ),
      /append-only/,
    );
  });

  it('still lets account deletion, which arms the purge flag, remove it', async () => {
    const { rowCount } = await db.withoutActor(async (tx) => {
      await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
      return tx.query(`DELETE FROM public.patient_ai_consent_events WHERE patient_id = $1`, [patientOfA]);
    });
    assert.equal(rowCount, 1);
  });
});
