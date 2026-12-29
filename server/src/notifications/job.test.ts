import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

/**
 * The job, against a real schema.
 *
 * Mail is injected, never sent: every test passes a stub and asserts on the
 * payload and the delivery log. The fixtures are synthetic patients with
 * @example.test addresses, and the assertions cover the four things that would
 * make this feature dangerous rather than merely broken: a second send on
 * rerun, a send after an opt-out, an expired or missing ledger, and one
 * provider failure stopping the rest of the run.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('reminder notifications job', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  let job: typeof import('./job.js');

  const created = {
    users: [] as string[],
    practices: [] as string[],
    patients: [] as string[],
    notes: [] as string[],
    appointments: [] as string[],
    messages: [] as string[],
  };

  interface Fixture {
    physician: string;
    practice: string;
    practiceName: string;
  }

  const NOW = new Date('2026-11-26T15:00:00.000Z');
  const quiet = { error: () => {}, info: () => {} };

  async function fixture(): Promise<Fixture> {
    const physician = randomUUID();
    const practice = randomUUID();
    const practiceName = `Synthetic Clinic ${physician.slice(0, 8)}`;
    created.users.push(physician);
    created.practices.push(practice);

    await db.withoutActor(async (tx) => {
      await tx.query(`INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())`, [
        physician,
        `synthetic-clinician-${physician.slice(0, 8)}@example.test`,
      ]);
      await tx.query(`INSERT INTO public.practices (id, name, created_by) VALUES ($1, $2, $3)`, [
        practice,
        practiceName,
        physician,
      ]);
      await tx.query(
        `INSERT INTO public.practice_members (practice_id, user_id, role, is_active)
         VALUES ($1, $2, 'owner', true)`,
        [practice, physician],
      );
    });
    return { physician, practice, practiceName };
  }

  async function patient(f: Fixture, email: string, name = 'Synthetic Patient'): Promise<string> {
    const id = randomUUID();
    created.patients.push(id);
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name, email)
         VALUES ($1, $2, $3, 'Synthetic', $4)`,
        [id, f.physician, name, email],
      );
    });
    return id;
  }

  async function settings(
    f: Fixture,
    flags: { visit?: boolean; portal?: boolean; followUp?: boolean; clinicName?: boolean },
  ): Promise<void> {
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.reminder_settings
           (physician_id, practice_id, enabled, visit_reminder_hours_before,
            portal_message_nudge, follow_up_nudge, include_clinic_name, channel)
         VALUES ($1, $2, true, 48, $3, $4, $5, 'email')
         ON CONFLICT (physician_id, practice_id) DO UPDATE
           SET enabled = true,
               portal_message_nudge = EXCLUDED.portal_message_nudge,
               follow_up_nudge = EXCLUDED.follow_up_nudge,
               include_clinic_name = EXCLUDED.include_clinic_name,
               updated_at = now()`,
        [f.physician, f.practice, Boolean(flags.portal), Boolean(flags.followUp), Boolean(flags.clinicName)],
      );
    });
  }

  async function appointment(f: Fixture, patientId: string, at: Date): Promise<string> {
    const id = randomUUID();
    created.appointments.push(id);
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.appointments
           (id, physician_id, patient_id, patient_name, appointment_type, scheduled_at, status)
         VALUES ($1, $2, $3, 'Synthetic Patient', 'follow-up', $4, 'scheduled')`,
        [id, f.physician, patientId, at.toISOString()],
      );
    });
    return id;
  }

  async function portalMessage(f: Fixture, patientId: string, createdAt: Date): Promise<string> {
    const id = randomUUID();
    created.messages.push(id);
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.portal_messages
           (id, patient_id, physician_id, sender_type, subject, content, created_at)
         VALUES ($1, $2, $3, 'physician', 'Synthetic subject', 'Synthetic message body', $4)`,
        [id, patientId, f.physician, createdAt.toISOString()],
      );
      await tx.query(
        `INSERT INTO public.patient_portal_accounts (patient_id, email, is_active)
         VALUES ($1, $2, true)
         ON CONFLICT DO NOTHING`,
        [patientId, `portal-${patientId.slice(0, 8)}@example.test`],
      );
    });
    return id;
  }

  async function bookingRequest(f: Fixture, patientId: string): Promise<string> {
    const noteId = randomUUID();
    const requestId = randomUUID();
    created.notes.push(noteId);
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.patient_notes
           (id, physician_id, patient_id, patient_name, chief_complaint, notes, signed_at)
         VALUES ($1, $2, $3, 'Synthetic Patient', 'Synthetic concern', 'Synthetic note', now())`,
        [noteId, f.physician, patientId],
      );
      await tx.query(
        `INSERT INTO private.visit_booking_requests
           (id, physician_id, patient_id, practice_id, note_id, from_day, through_day)
         VALUES ($1, $2, $3, $4, $5, public.clinic_today() - 14, public.clinic_today() - 1)`,
        [requestId, f.physician, patientId, f.practice, noteId],
      );
    });
    return requestId;
  }

  function run(f: Fixture, mail: (m: { to: string; subject: string; text: string }) => Promise<{ id: string | null }>) {
    return job.runReminderNudges({
      db: db.adminPool,
      mail,
      now: NOW,
      appUrl: 'https://clinic.example.test',
      apiUrl: 'https://api.clinic.example.test',
      physicianIds: [f.physician],
      log: quiet,
    });
  }

  after(async () => {
    if (!db) return;
    await db.withoutActor(async (tx) => {
      // patient_notes and patients refuse a hard delete without this flag; the
      // hook threw on it and the suite failed after every case had passed.
      await tx.query("SET LOCAL app.allow_destructive_purge='on'");
      await tx.query(`DELETE FROM public.notification_log WHERE physician_id = ANY($1::uuid[])`, [created.users]);
      await tx.query(`DELETE FROM public.reminder_settings WHERE physician_id = ANY($1::uuid[])`, [created.users]);
      await tx.query(`DELETE FROM public.notification_optouts WHERE patient_id = ANY($1::uuid[])`, [created.patients]);
      await tx.query(`DELETE FROM public.notification_unsubscribe_tokens WHERE patient_id = ANY($1::uuid[])`, [created.patients]);
      if (created.patients.length) {
        await tx.query(`DELETE FROM private.visit_booking_requests WHERE patient_id = ANY($1::uuid[])`, [created.patients]);
      }
      if (created.notes.length) await tx.query(`DELETE FROM public.patient_notes WHERE id = ANY($1::uuid[])`, [created.notes]);
      if (created.appointments.length) {
        await tx.query(`DELETE FROM public.appointments WHERE id = ANY($1::uuid[])`, [created.appointments]);
      }
      if (created.messages.length) {
        await tx.query(`DELETE FROM public.patient_portal_accounts WHERE patient_id = ANY($1::uuid[])`, [created.patients]);
        await tx.query(`DELETE FROM public.portal_messages WHERE id = ANY($1::uuid[])`, [created.messages]);
      }
      if (created.patients.length) await tx.query(`DELETE FROM public.patients WHERE id = ANY($1::uuid[])`, [created.patients]);
      await tx.query(`DELETE FROM public.practice_members WHERE user_id = ANY($1::uuid[])`, [created.users]);
      await tx.query(`DELETE FROM public.practices WHERE id = ANY($1::uuid[])`, [created.practices]);
      await tx.query(`DELETE FROM public.users WHERE id = ANY($1::uuid[])`, [created.users]);
    });
    await db.pool.end();
  });

  it('withholds the patient address from the mail transport for a US practice', async () => {
    db = await import('../db.js');
    job = await import('./job.js');
    const f = await fixture();
    await settings(f, { visit:true, clinicName:true });
    const patientId=await patient(f,'synthetic-us@example.test');
    await appointment(f,patientId,new Date(NOW.getTime()+2*3_600_000));
    await db.withActor({userId:f.physician,email:''},tx=>tx.query("UPDATE public.practices SET country='US' WHERE id=$1",[f.practice]));
    let attempts=0;
    const result=await run(f,async()=>{attempts++;return {id:'unexpected'};});
    assert.equal(result.sent,0);
    assert.equal(attempts,0);
  });

  it('sends an appointment reminder once and not again on rerun', async () => {
    db = await import('../db.js');
    job = await import('./job.js');

    const f = await fixture();
    await settings(f, { visit: true, clinicName: true });
    const patientId = await patient(f, 'synthetic-visit@example.test');
    await appointment(f, patientId, new Date(NOW.getTime() + 2 * 3_600_000));

    const calls: Array<{ to: string; subject: string; text: string }> = [];
    const first = await run(f, async (mail) => {
      calls.push(mail);
      return { id: 'stub-message-1' };
    });

    assert.equal(first.sent, 1);
    assert.equal(first.failed, 0);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.to, 'synthetic-visit@example.test');
    assert.match(calls[0]!.text, /You have an upcoming visit at your clinic/);
    // The portal is the web app's; the unsubscribe route is this server's.
    assert.match(calls[0]!.text, /https:\/\/clinic\.example\.test\/portal/);
    assert.match(calls[0]!.text, /https:\/\/api\.clinic\.example\.test\/notifications\/unsubscribe\?token=/);
    assert.match(calls[0]!.text, new RegExp(f.practiceName));
    assert.doesNotMatch(calls[0]!.text, /Synthetic Patient/);
    assert.doesNotMatch(calls[0]!.text, /Synthetic concern/);

    const second = await run(f, async (mail) => {
      calls.push(mail);
      return { id: 'stub-message-2' };
    });
    assert.equal(second.sent, 0);
    assert.equal(calls.length, 1, 'a rerun must not send a second copy');

    const logged = await db.withoutActor(async (tx) =>
      tx.query<{ status: string; provider_message_id: string | null; event_key: string | null }>(
        `SELECT status, provider_message_id, event_key FROM public.notification_log
          WHERE patient_id = $1 AND kind = 'visit-reminder'`,
        [patientId],
      ),
    );
    assert.equal(logged.rows.length, 1);
    assert.equal(logged.rows[0]!.status, 'sent');
    assert.equal(logged.rows[0]!.provider_message_id, 'stub-message-1');
    assert.match(logged.rows[0]!.event_key ?? '', /^appointment:/);
  });

  it('reminds again when a visit is moved after its reminder, and not when it is moved back', async () => {
    if (!db) {
      db = await import('../db.js');
      job = await import('./job.js');
    }
    const f = await fixture();
    await settings(f, { visit: true });
    const patientId = await patient(f, 'synthetic-moved@example.test');
    const original = new Date(NOW.getTime() + 2 * 3_600_000);
    const visit = await appointment(f, patientId, original);
    const move = (to: Date) =>
      db.withoutActor((tx) => tx.query(`UPDATE public.appointments SET scheduled_at = $2 WHERE id = $1`, [visit, to.toISOString()]));
    const send = async () => (await run(f, async () => ({ id: 'stub-message' }))).sent;

    assert.equal(await send(), 1);
    assert.equal(await send(), 0);
    await move(new Date(NOW.getTime() + 26 * 3_600_000));
    assert.equal(await send(), 1, 'the patient was never told the new time');
    assert.equal(await send(), 0);
    await move(original);
    assert.equal(await send(), 0);
  });

  it('does not repeat a reminder sent before the time was part of its key', async () => {
    if (!db) {
      db = await import('../db.js');
      job = await import('./job.js');
    }
    const f = await fixture();
    await settings(f, { visit: true });
    const patientId = await patient(f, 'synthetic-earlier@example.test');
    const visit = await appointment(f, patientId, new Date(NOW.getTime() + 2 * 3_600_000));
    await db.withoutActor((tx) =>
      tx.query(
        `INSERT INTO public.notification_log (patient_id, physician_id, kind, channel, status, event_key)
         VALUES ($1, $2, 'visit-reminder', 'email', 'sent', $3)`,
        [patientId, f.physician, `appointment:${visit}`],
      ),
    );
    assert.equal((await run(f, async () => ({ id: 'stub-message' }))).sent, 0);
  });

  it('suppresses the send when the patient has opted out', async () => {
    if (!db) {
      db = await import('../db.js');
      job = await import('./job.js');
    }

    const f = await fixture();
    await settings(f, { visit: true });
    const patientId = await patient(f, 'synthetic-opted-out@example.test');
    await appointment(f, patientId, new Date(NOW.getTime() + 2 * 3_600_000));
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.notification_optouts (patient_id, channel, source)
         VALUES ($1, 'email', 'unsubscribe-link')`,
        [patientId],
      );
    });

    const calls: unknown[] = [];
    const result = await run(f, async (mail) => {
      calls.push(mail);
      return { id: 'should-not-exist' };
    });

    assert.equal(result.sent, 0);
    assert.equal(result.optedOut, 1);
    assert.equal(calls.length, 0);
    const logged = await db.withoutActor(async (tx) =>
      tx.query(`SELECT 1 FROM public.notification_log WHERE patient_id = $1`, [patientId]),
    );
    assert.equal(logged.rows.length, 0);
  });

  it('logs a provider failure and keeps going with the next patient', async () => {
    if (!db) {
      db = await import('../db.js');
      job = await import('./job.js');
    }

    const f = await fixture();
    await settings(f, { visit: true });
    const failing = await patient(f, 'synthetic-failing@example.test');
    const succeeds = await patient(f, 'synthetic-succeeding@example.test');
    await appointment(f, failing, new Date(NOW.getTime() + 2 * 3_600_000));
    await appointment(f, succeeds, new Date(NOW.getTime() + 3 * 3_600_000));

    const calls: string[] = [];
    const result = await run(f, async (mail) => {
      calls.push(mail.to);
      if (mail.to === 'synthetic-failing@example.test') throw new Error('provider said no');
      return { id: 'stub-message-ok' };
    });

    assert.equal(calls.length, 2, 'one failure must not stop the next patient');
    assert.equal(result.sent, 1);
    assert.equal(result.failed, 1);

    const rows = await db.withoutActor(async (tx) =>
      tx.query<{ patient_id: string; status: string; provider_message_id: string | null }>(
        `SELECT patient_id, status, provider_message_id FROM public.notification_log
          WHERE patient_id = ANY($1::uuid[]) ORDER BY status`,
        [[failing, succeeds]],
      ),
    );
    assert.equal(rows.rows.length, 2);
    const failedRow = rows.rows.find((r) => r.patient_id === failing)!;
    const sentRow = rows.rows.find((r) => r.patient_id === succeeds)!;
    assert.equal(failedRow.status, 'failed');
    assert.equal(failedRow.provider_message_id, null, 'a failed attempt has no provider id');
    assert.equal(sentRow.status, 'sent');
    assert.equal(sentRow.provider_message_id, 'stub-message-ok');
  });

  it('nudges a new portal message at most once every 24 hours', async () => {
    if (!db) {
      db = await import('../db.js');
      job = await import('./job.js');
    }

    const f = await fixture();
    await settings(f, { portal: true });
    const patientId = await patient(f, 'synthetic-portal@example.test');
    await portalMessage(f, patientId, new Date(NOW.getTime() - 60_000));

    const calls: unknown[] = [];
    const first = await run(f, async (mail) => {
      calls.push(mail);
      return { id: 'portal-1' };
    });
    assert.equal(first.sent, 1);
    assert.equal(calls.length, 1);

    const second = await run(f, async (mail) => {
      calls.push(mail);
      return { id: 'portal-2' };
    });
    assert.equal(second.sent, 0);
    assert.equal(calls.length, 1);

    // Move the last delivery outside the 24-hour window and add a message that
    // arrived after it. The next run may nudge again; the identical old message
    // alone would not have been enough.
    await db.withoutActor(async (tx) => {
      await tx.query(
        `UPDATE public.notification_log SET sent_at = $2
          WHERE patient_id = $1 AND kind = 'portal-message'`,
        [patientId, new Date(NOW.getTime() - 25 * 3_600_000).toISOString()],
      );
    });
    await portalMessage(f, patientId, new Date(NOW.getTime() - 30_000));

    const third = await run(f, async (mail) => {
      calls.push(mail);
      return { id: 'portal-3' };
    });
    assert.equal(third.sent, 1);
    assert.equal(calls.length, 2);
  });

  it('limits manual delivery to the owned matching appointment, requires provider acceptance and prevents scheduled repeats', async () => {
    db = await import('../db.js');
    job = await import('./job.js');
    const f = await fixture();
    await settings(f, { visit: true });
    const email = 'manual@example.test';
    const pid = await patient(f, email),
      reminder = randomUUID();
    const second = randomUUID();
    const aid = await appointment(f, pid, new Date(NOW.getTime() + 3 * 3600000));
    await db.adminPool.query("UPDATE public.patients SET preferred_contact_method='email' WHERE id=$1", [
      pid,
    ]);
    await db.adminPool.query(
      `INSERT INTO public.appointment_reminders(id,appointment_id,physician_id,patient_id,patient_name,patient_email,channel,status,scheduled_for)
     VALUES($1,$2,$3,$4,'Fixture','wrong@example.test','email','pending',$5)`,
      [reminder, aid, f.physician, pid, NOW],
    );
    let calls = 0;
    const send = (physician = f.physician) =>
      job.runReminderNudges({
        now: NOW,
        manual: { physician, reminder },
        mail: async (m) => {
          calls++;
          assert.equal(m.to, email);
          return { id: 'confirmed' };
        },
      });
    try {
      assert.equal((await send()).sent, 0);
      await db.adminPool.query('UPDATE public.appointment_reminders SET patient_email=$2 WHERE id=$1', [
        reminder,
        email,
      ]);
      assert.equal((await send(randomUUID())).sent, 0);
      const outcomes = await Promise.all([send(), send()]);
      assert.equal(outcomes[0]!.sent + outcomes[1]!.sent, 1);
      assert.equal(
        (
          await run(f, async () => {
            calls++;
            return { id: 'duplicate' };
          })
        ).sent,
        0,
      );
      assert.equal(calls, 1);
      assert.equal(
        (await db.adminPool.query('SELECT status FROM public.appointment_reminders WHERE id=$1', [reminder]))
          .rows[0].status,
        'sent',
      );
      const later = await appointment(f, pid, new Date(NOW.getTime() + 8 * 3600000));
      await db.adminPool.query(
        `INSERT INTO public.appointment_reminders(id,appointment_id,physician_id,patient_id,patient_name,patient_email,channel,status,scheduled_for)
         VALUES($1,$2,$3,$4,'Fixture',$5,'email','pending',$6)`,
        [second, later, f.physician, pid, email, NOW],
      );
      assert.equal((await run(f, async () => ({ id: null }))).failed, 1);
      const status = await db.adminPool.query(
        'SELECT status,error_message,sent_at FROM public.appointment_reminders WHERE id=$1',
        [second],
      );
      assert.deepEqual(status.rows[0], {
        status: 'failed',
        error_message: 'mail_acceptance_unknown',
        sent_at: null,
      });
      assert.equal((await run(f, async () => ({ id: 'duplicate' }))).sent, 0);
    } finally {
      await db.adminPool.query('DELETE FROM public.appointment_reminders WHERE id IN ($1,$2)', [
        reminder,
        second,
      ]);
    }
  });

  it('nudges an overdue follow-up booking at most once every 7 days', async () => {
    if (!db) {
      db = await import('../db.js');
      job = await import('./job.js');
    }

    const f = await fixture();
    await settings(f, { followUp: true });
    const patientId = await patient(f, 'synthetic-followup@example.test');
    await bookingRequest(f, patientId);

    const calls: unknown[] = [];
    const first = await run(f, async (mail) => {
      calls.push(mail);
      return { id: 'follow-1' };
    });
    assert.equal(first.sent, 1);
    assert.equal(calls.length, 1);

    const second = await run(f, async (mail) => {
      calls.push(mail);
      return { id: 'follow-2' };
    });
    assert.equal(second.sent, 0);
    assert.equal(calls.length, 1);
  });
});
