import { randomUUID } from 'node:crypto';
import { createServer, request as httpRequest, type Server } from 'node:http';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

/**
 * The front desk as the running server has it: who may use it, for whose
 * schedule, what it shows, what it can change, and that each look and change is
 * recorded under the clinician whose record it is.
 *
 * Against the app exactly as index.ts builds it. Requires a database, gated
 * like the other route tests.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

type Json = Record<string, unknown>;
interface Account { id: string; email: string; token: string }

describe('the front desk', { skip: !HAS_DB }, () => {
  let api: Server;
  let base = '';
  let db: typeof import('../db.js');
  let issue: (typeof import('../auth/tokens.js'))['issueAccessToken'];

  // Practice P: an owner, a clinician who opens their schedule, one who does
  // not, and two staff members, joined in that order. One staff seat.
  let practiceId = '';
  let owner: Account, provider: Account, quiet: Account, staff: Account, lateStaff: Account;
  // Practice Q, elsewhere: its own staff member and clinician.
  let otherPracticeId = '';
  let otherStaff: Account, otherClinician: Account;
  let notStaff: Account;
  // Ten days ahead, so a booking is in the future and the day is the same in
  // the clinic's zone as at 14:00 UTC.
  const day = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
  const at = (hhmm: string) => `${day}T${hhmm}:00.000Z`;

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    process.env.CLINIC_TIME_ZONE = 'America/Toronto';
    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    issue = (await import('../auth/tokens.js')).issueAccessToken;
    api = createServer(buildApp());
    await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(api.address() as { port: number }).port}`;

    [owner, provider, quiet, staff, lateStaff, otherStaff, otherClinician, notStaff] = (await Promise.all(
      ['Owner Clinician', 'Open Book', 'Closed Book', 'Front Desk', 'Second Desk', 'Other Desk', 'Other Clinician', 'Not Staff'].map(account),
    )) as [Account, Account, Account, Account, Account, Account, Account, Account];
    practiceId = await practice([[owner, 'owner'], [provider, 'provider'], [quiet, 'provider'], [staff, 'staff'], [lateStaff, 'staff']]);
    otherPracticeId = await practice([[otherClinician, 'owner'], [otherStaff, 'staff']]);
  });

  after(async () => {
    api?.closeAllConnections();
    if (api) await new Promise<void>((resolve) => api.close(() => resolve()));
    await db?.pool?.end();
    await db?.adminPool?.end();
  });

  async function account(name: string): Promise<Account> {
    const id = randomUUID();
    const email = `desk-${id}@test.local`;
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at, user_metadata) VALUES ($1, $2, now(), $3::jsonb)`,
        [id, email, JSON.stringify({ full_name: name })],
      );
      await tx.query('INSERT INTO public.profiles (user_id, full_name) VALUES ($1, $2)', [id, name]);
    });
    return { id, email, token: await issue({ userId: id, email }) };
  }

  async function practice(members: Array<[Account, string]>): Promise<string> {
    const id = randomUUID();
    await db.adminPool.query('INSERT INTO public.practices (id, name) VALUES ($1, $2)', [id, `Clinic ${id.slice(0, 8)}`]);
    for (const [i, [who, role]] of members.entries()) {
      await db.adminPool.query(
        `INSERT INTO public.practice_members (practice_id, user_id, role, joined_at) VALUES ($1, $2, $3, now() - make_interval(days => $4))`,
        [id, who.id, role, 30 - i],
      );
    }
    return id;
  }

  async function staffSeats(practice: string, seats: number, status = 'active') {
    await db.adminPool.query(
      `INSERT INTO public.practice_staff_subscriptions (practice_id, seats, status, current_period_start)
       VALUES ($1, $2, $3, now() - interval '3 days')
       ON CONFLICT (practice_id) DO UPDATE SET seats = EXCLUDED.seats, status = EXCLUDED.status`,
      [practice, seats, status],
    );
  }

  async function patient(clinician: Account, first: string, last: string): Promise<string> {
    const id = randomUUID();
    await db.adminPool.query(
      `INSERT INTO public.patients (id, physician_id, first_name, last_name, date_of_birth, allergies, medical_history, current_medications)
       VALUES ($1, $2, $3, $4, '1970-03-04', ARRAY['Penicillin'], ARRAY['Secret history'], ARRAY['Secret medication'])`,
      [id, clinician.id, first, last],
    );
    return id;
  }

  async function visit(clinician: Account, patientId: string, when: string): Promise<string> {
    const { rows } = await db.adminPool.query<{ id: string }>(
      `INSERT INTO public.appointments (physician_id, patient_id, patient_name, scheduled_at, duration_minutes, notes)
       VALUES ($1, $2, 'Booked Patient', $3, 30, 'Secret visit note: worried about the biopsy') RETURNING id`,
      [clinician.id, patientId, when],
    );
    return rows[0]!.id;
  }

  const call = (who: Account, path: string, init: RequestInit = {}) =>
    fetch(`${base}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${who.token}`, ...(init.headers ?? {}) },
    });
  const send = (who: Account, method: string, path: string, body: unknown) => call(who, path, { method, body: JSON.stringify(body) });
  const allow = (who: Account, allowed: boolean, practice = practiceId) => send(who, 'PUT', '/front-desk/clinician', { practiceId: practice, allowed });
  const schedule = (who: Account, practice = practiceId) => call(who, `/front-desk/schedule?practiceId=${practice}&date=${day}`);
  const refusal = async (response: Response) => [response.status, ((await response.json()) as Json).code];
  /** A clinic of its own: one clinician with an open schedule, one staff member with a seat. Request limits are per account. */
  async function openDesk(name: string): Promise<{ clinic: string; doctor: Account; desk: Account }> {
    const [doctor, desk] = await Promise.all([account(name), account(`Desk of ${name}`)]);
    const clinic = await practice([[doctor, 'owner'], [desk, 'staff']]);
    await staffSeats(clinic, 1);
    assert.equal((await allow(doctor, true, clinic)).status, 200);
    return { clinic, doctor, desk };
  }

  it('offers a cancelled time sequentially and leaves acceptance for staff confirmation', async () => {
    const { doctor, desk, clinic } = await openDesk('Sequential opening');
    const settings = {
      CLINIC_DIAL_ENABLED: 'true',
      CLINIC_RECEPTION_ENABLED: 'true',
      CLINIC_TEXTS_ENABLED: 'true',
      CLINIC_DIAL_PRACTICE_ID: clinic,
      CLINIC_DIAL_CALLER_ID: '+14165550121',
      CLINIC_DIAL_DESK_NUMBER: '+14165550122',
      CLINIC_DIAL_PUBLIC_ORIGIN: 'https://clinic.invalid',
      CLINIC_DIAL_ACCOUNT_SID: 'AC' + '1'.repeat(32),
      CLINIC_DIAL_AUTH_TOKEN: 'x'.repeat(32),
    };
    const original = process.env;
    process.env = { ...original, ...settings };
    try {
      const { cancellationAction, runOpenings } = await import('./cancellations.js');
      const { sendClinicText, textReceipt, textReply, configured } = await import('./clinic-texts.js');
      const { default: twilio } = await import('twilio');
      const s = configured()!;
      async function reply(phone: string, choice: string) {
        const msg = (
          await db.adminPool.query(
            "SELECT provider_id,challenge FROM private.clinic_texts WHERE practice_id=$1 AND state='accepted'",
            [clinic],
          )
        ).rows[0]!;
        const status = { AccountSid: s.account, MessageSid: msg.provider_id, MessageStatus: 'delivered' };
        const sign = (path: string, form: Record<string, string>) =>
          twilio.getExpectedTwilioSignature(s.token, s.origin + path, form);
        assert.equal(await textReceipt(s, 'invalid', status), false);
        assert.equal(await textReceipt(s, sign('/telephony/text-status', status), status), true);
        assert.equal(
          (
            await db.adminPool.query(
              "SELECT outcome FROM private.clinic_delivery WHERE channel='sms' AND provider_id=$1",
              [msg.provider_id],
            )
          ).rows[0]?.outcome,
          'delivered',
        );
        const data = {
          AccountSid: s.account,
          To: s.from,
          From: phone,
          MessageSid: 'SM' + randomUUID().replaceAll('-', ''),
          Body: choice + ' ' + msg.challenge,
        };
        assert.equal(await textReply(s, sign('/telephony/text-reply', data), data), true);
      }
      const scope = { practiceId: clinic, clinicianId: doctor.id };
      const slotId = randomUUID(),
        date = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
      const slot = { ...scope, slotId },
        at = new Date(date + 'T17:00:00Z');
      const originalId = await patient(doctor, 'Original', 'Only');
      await db.adminPool.query("UPDATE public.practices SET country='CA',subdivision='ON' WHERE id=$1", [
        clinic,
      ]);
      await db.adminPool.query(
        "INSERT INTO public.appointments(id,physician_id,patient_id,patient_name,appointment_type,scheduled_at,duration_minutes,status) VALUES($1,$2,$3,'Synthetic','follow-up',$4,30,'scheduled')",
        [slotId, doctor.id, originalId, date + 'T20:00:00Z'],
      );
      assert.equal(
        (
          await send(desk, 'PATCH', '/front-desk/visits/' + slotId, {
            practiceId: clinic,
            status: 'cancelled',
          })
        ).status,
        200,
      );
      for (const i of [1, 2, 3]) {
        const patientId = await patient(doctor, 'Waiting', String(i));
        await db.adminPool.query(
          "UPDATE public.patients SET phone=$2,preferred_contact_method='phone' WHERE id=$1",
          [patientId, '416555013' + i],
        );
        const { sms } = (await cancellationAction(desk.id, 'preference', { ...scope, patientId })) as {
          sms: { snapshot: string; ending: string };
        };
        assert.equal(sms.ending, '013' + i);
        await cancellationAction(desk.id, 'enrol', {
          ...scope,
          patientId,
          mutationId: randomUUID(),
          confirmed: true,
          texts: i < 3 ? sms.snapshot : undefined,
          first: date,
          last: date,
          type: 'follow-up',
          minutes: 30,
          part: 'any',
        });
      }
      const board = (await cancellationAction(desk.id, 'board', slot)) as { entries: string[] };
      assert.equal(board.entries.length, 2);
      await cancellationAction(desk.id, 'sequence', { ...slot, confirmed: true, entries: board.entries });
      const sent: string[] = [];
      const tick = () =>
        runOpenings(at, (staff, body, s) =>
          sendClinicText(
            staff,
            body,
            s,
            async (_, phone) => {
              sent.push(phone);
              return 'SM' + randomUUID().replaceAll('-', '');
            },
            at,
            true,
          ),
        );
      assert.equal((await tick()).sent, 1);
      await tick();
      assert.equal(sent.length, 1);
      await reply(sent[0]!, '2');
      assert.equal((await tick()).sent, 1);
      assert.equal(new Set(sent).size, 2);
      await reply(sent[1]!, '1');
      await tick();
      const ready = (await cancellationAction(desk.id, 'board', slot)) as {
        mine: { id: string };
        sequence: string;
        booked: boolean;
      };
      assert.equal(ready.sequence, 'interested');
      assert.equal(ready.booked, false);
      assert.ok(ready.mine.id);
    } finally {
      process.env = original;
    }
  });

  it('requires short-notice opt-in and makes concurrent phone holds and bookings exclusive',async()=>{
    const [provider,staff,lateStaff]=await Promise.all([account('Short-notice Clinician'),account('Short-notice Desk One'),account('Short-notice Desk Two')]);
    const practiceId=await practice([[provider,'owner'],[staff,'staff'],[lateStaff,'staff']]);
    await staffSeats(practiceId,2);await allow(provider,true,practiceId);
    const a=await patient(provider,'Waiting','One'),b=await patient(provider,'Waiting','Two'),original=await patient(provider,'Original','Cancelled');
    await db.adminPool.query("UPDATE public.patients SET phone='416-555-0100' WHERE id=ANY($1::uuid[])",[[a,b]]);
    const openingDay=new Date(Date.now()+18*86_400_000).toISOString().slice(0,10);
    const slotId=randomUUID(),when=openingDay+'T22:45:00.000Z',base={practiceId,clinicianId:provider.id},slot={...base,slotId};
    await db.adminPool.query("INSERT INTO public.appointments(id,physician_id,patient_id,patient_name,appointment_type,scheduled_at,duration_minutes,status) VALUES($1,$2,$3,'Original','follow-up',$4,30,'scheduled')",[slotId,provider.id,original,when]);
    assert.equal((await send(staff,'PATCH','/front-desk/visits/'+slotId,{practiceId,status:'cancelled'})).status,200);
    const act=(who:Account,op:string,body:unknown)=>send(who,'POST','/front-desk/short-notice/'+op,body);
    const entry=(patientId:string)=>({...base,patientId,mutationId:randomUUID(),confirmed:true,first:openingDay,last:openingDay,type:'follow-up',minutes:30,part:'afternoon'});
    const one=entry(a),two=entry(b);
    // A pre-existing general waitlist row is never an opt-in.
    await db.adminPool.query("INSERT INTO public.appointment_waitlist(physician_id,patient_id,patient_name,notes) VALUES($1,$2,'Waiting','private chart detail')",[provider.id,a]);
    assert.deepEqual((await (await act(staff,'board',slot)).json() as Json).candidates,[]);
    assert.equal((await act(staff,'enrol',{...one,confirmed:false})).status,400);
    for(const v of [one,one,two])assert.equal((await act(staff,'enrol',v)).status,200);
    const board=await (await act(staff,'board',slot)).json() as {candidates:Array<{entryId:string;name:string}>};
    assert.equal(board.candidates.length,2);assert.deepEqual(Object.keys(board.candidates[0]!).sort(),['entryId','name']);
    const claims=await Promise.all([act(staff,'claim',{...slot,entryId:one.mutationId}),act(lateStaff,'claim',{...slot,clinicianId:provider.id.toUpperCase(),slotId:slotId.toUpperCase(),entryId:two.mutationId})]);
    assert.deepEqual(claims.map(r=>r.status).sort(),[200,409]);
    const [caller,other,selected]=claims[0]!.ok?[staff,lateStaff,one]:[lateStaff,staff,two];
    const theirs=await (await act(other,'board',slot)).json() as Json;assert.deepEqual([theirs.mine,theirs.available],[null,false]);
    const mine=(await (await act(caller,'board',slot)).json() as {mine:{id:string;phone:string}}).mine;
    assert.equal(mine.phone,'416-555-0100');
    const { textQueue, sendClinicText } = await import('./clinic-texts.js');
    const sms = {
      practice: practiceId,
      from: '+14165550101',
      desk: '+14165550102',
      origin: 'https://example.invalid',
      account: 'AC' + '1'.repeat(32),
      token: 'synthetic-carrier-fixture',
    };
    const noon = new Date('2026-02-03T17:00:00Z');
    const messages = async (who: Account, id: string) =>
      db.withoutActor((tx) => textQueue(tx, who.id, practiceId, provider.id, id, sms, noon));
    const offer = (await messages(caller, mine.id))?.items[0];
    assert.equal(offer?.kind, 'opening');
    assert.equal((await messages(other, mine.id))?.items.length, 0);
    assert.ok(!offer?.preview.includes('Waiting'));
    const text = { ...base, source: mine.id, kind: 'opening', consent: true, snapshot: offer!.snapshot };
    const submit = async () => 'SM' + randomUUID().replaceAll('-', '');
    await assert.rejects(sendClinicText(other.id, text, sms, submit, noon));
    await db.adminPool.query('UPDATE public.appointments SET duration_minutes=15 WHERE id=$1', [slotId]);
    await assert.rejects(sendClinicText(caller.id, text, sms, submit, noon));
    await db.adminPool.query('UPDATE public.appointments SET duration_minutes=30 WHERE id=$1', [slotId]);
    assert.equal((await sendClinicText(caller.id, text, sms, submit, noon)).state, 'accepted');
    assert.equal((await messages(caller, mine.id))?.items[0]?.state, 'accepted');
    const ordinary=await send(other,'POST','/front-desk/visits',{...base,patientId:a,scheduledAt:when,appointmentType:'follow-up',durationMinutes:30});
    assert.equal(ordinary.status,409);
    const outcome={...slot,offerId:mine.id,outcome:'booked'};
    assert.equal((await act(other,'outcome',outcome)).status,409);
    await allow(provider,false,practiceId);assert.notEqual((await act(caller,'outcome',outcome)).status,200);await allow(provider,true,practiceId);
    const responses=await Promise.all([act(caller,'outcome',outcome),act(caller,'outcome',outcome)]);
    for(const r of responses)assert.equal(r.status,200);
    const receipts=await Promise.all(responses.map(r=>r.json() as Promise<Json>));assert.equal(receipts[0]!.bookingId,receipts[1]!.bookingId);
    const booked=await db.adminPool.query("SELECT patient_id FROM public.appointments WHERE physician_id=$1 AND scheduled_at=$2 AND status='scheduled'",[provider.id,when]);
    assert.deepEqual(booked.rows,[{patient_id:selected.patientId}]);
    const remaining=selected===one?two:one;
    const {cancellationAction}=await import('./cancellations.js');
    const opening=async(time:string)=>{
      const id=await visit(provider,original,openingDay+'T'+time+':00Z');
      await db.adminPool.query("UPDATE public.appointments SET status='cancelled',appointment_type='follow-up' WHERE id=$1",[id]);
      return {...base,slotId:id};
    };
    const morning=await opening('15:30'),later=await opening('20:30'),another=await opening('21:30');
    type Opening=typeof base&{slotId:string};
    const boardFor=async(s:Opening)=>await cancellationAction(staff.id,'board',s) as {candidates:{entryId:string}[];mine:{id:string}|null};
    const claimFor=async(s:Opening)=>{await cancellationAction(staff.id,'claim',{...s,entryId:remaining.mutationId});return (await boardFor(s)).mine!.id;};
    assert.deepEqual((await boardFor(morning)).candidates,[],'a clinic-local morning does not match an afternoon opt-in');
    await db.adminPool.query('UPDATE public.appointments SET duration_minutes=15 WHERE id=$1',[later.slotId]);
    assert.deepEqual((await boardFor(later)).candidates,[],'wrong duration is not an offer');
    await db.adminPool.query('UPDATE public.appointments SET duration_minutes=30 WHERE id=$1',[later.slotId]);
    await assert.rejects(cancellationAction(staff.id,'next',morning),{status:409});
    assert.equal((await act(staff,'next',later)).status,200);
    const expired=(await boardFor(later)).mine!.id;
    assert.equal(await claimFor(later),expired);
    await db.adminPool.query("UPDATE private.short_notice_offers SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[expired]);
    assert.equal((await messages(staff,expired))?.items.length,0);
    await assert.rejects(cancellationAction(staff.id,'outcome',{...later,offerId:expired,outcome:'booked'}),{status:409});
    const again=await claimFor(later);assert.notEqual(again,expired);
    await cancellationAction(staff.id,'outcome',{...later,offerId:again,outcome:'no-answer'});
    assert.deepEqual((await boardFor(later)).candidates,[],'no repeat calls for that slot');
    await assert.rejects(cancellationAction(staff.id,'next',later),{status:409});
    const stillEligible=await claimFor(another);
    assert.equal((await act(staff,'withdraw',{...base,patientId:remaining.patientId,entryId:remaining.mutationId,confirmed:true})).status,200);
    await assert.rejects(cancellationAction(staff.id,'outcome',{...another,offerId:stillEligible,outcome:'booked'}),{status:409});
    assert.deepEqual((await boardFor(another)).candidates,[]);
    const completed = randomUUID();
    await db.adminPool.query(
      "INSERT INTO public.appointments(id,physician_id,patient_id,patient_name,scheduled_at,status) VALUES($1,$2,$3,'Synthetic',now()-interval '1 day','scheduled')",
      [completed, provider.id, remaining.patientId],
    );
    for (const status of ['checked-in', 'completed'])
      await db.adminPool.query('UPDATE public.appointments SET status=$2 WHERE id=$1', [completed, status]);
    const follow = (await messages(staff, completed))?.items[0];
    assert.equal(follow?.kind, 'followup');
    assert.ok(follow?.preview.includes('After your visit'));
    await allow(provider,false,practiceId);
  });


  it('is for office staff with a covered seat, and says which it is not', async () => {
    assert.deepEqual(await refusal(await call(notStaff, '/front-desk')), [403, 'not_practice_staff']);
    assert.deepEqual(await refusal(await call(provider, '/front-desk')), [403, 'not_practice_staff']);
    assert.equal((await call(staff, '/front-desk', { headers: { Authorization: '' } })).status, 401);

    // Staff, and no seats bought yet: the page can say so, and nothing else answers.
    const unseated = (await (await call(staff, '/front-desk')).json()) as { practice: Json; clinicians: unknown[] };
    assert.deepEqual([unseated.practice.id, unseated.practice.state, unseated.practice.covered, unseated.clinicians], [practiceId, 'no_plan', false, []]);
    assert.deepEqual(await refusal(await schedule(staff)), [402, 'staff_seat_required']);

    // One seat: the first staff member to join holds it, the second does not.
    await staffSeats(practiceId, 1);
    assert.equal(((await (await call(staff, '/front-desk')).json()) as { practice: Json }).practice.covered, true);
    assert.equal((await schedule(staff)).status, 200);
    assert.equal(((await (await call(lateStaff, '/front-desk')).json()) as { practice: Json }).practice.state, 'over_seats');
    assert.deepEqual(await refusal(await schedule(lateStaff)), [402, 'staff_seat_required']);
    // A practice the account is not staff in is not one it can name.
    assert.deepEqual(await refusal(await call(staff, `/front-desk?practiceId=${otherPracticeId}`)), [403, 'not_practice_staff']);
  });

  it('shows the day of each clinician who opened their schedule, and nothing clinical', async () => {
    await staffSeats(practiceId, 1);
    assert.equal((await allow(provider, true)).status, 200);
    const shown = await patient(provider, 'Ada', 'Shown');
    const hidden = await patient(quiet, 'Bea', 'Hidden');
    const providerVisit = await visit(provider, shown, at('14:00'));
    await visit(quiet, hidden, at('14:00'));
    await visit(owner, await patient(owner, 'Cy', 'Owners'), at('15:00'));

    const desk = (await (await call(staff, '/front-desk')).json()) as { clinicians: Array<{ id: string; name: string }> };
    assert.deepEqual(desk.clinicians, [{ id: provider.id, name: 'Open Book' }]);

    const response = await schedule(staff);
    assert.equal(response.status, 200);
    const text = await response.text();
    const body = JSON.parse(text) as { visits: Json[] };
    assert.deepEqual(body.visits.map((v) => v.id), [providerVisit]);
    assert.deepEqual(Object.keys(body.visits[0]!).sort(), ['appointmentType', 'clinicianId', 'durationMinutes', 'id', 'patientId', 'patientName', 'scheduledAt', 'status']);
    for (const word of ['Secret', 'biopsy', 'Penicillin', 'notes']) assert.equal(text.includes(word), false, word);

    // Recorded as a look at that clinician's schedule, by the staff member.
    const { rows } = await db.adminPool.query<{ action: string; table_name: string; new_values: Json }>(
      `SELECT action, table_name, new_values FROM public.audit_logs WHERE physician_id = $1 AND actor_id = $2 ORDER BY seq DESC LIMIT 1`,
      [provider.id, staff.id],
    );
    assert.deepEqual([rows[0]?.action, rows[0]?.table_name, rows[0]?.new_values.view, rows[0]?.new_values.visits], ['view', 'appointments', 'day_schedule', 1]);
  });

  it('registers a patient and books, confirms, checks in and cancels a visit, as the staff member', async () => {
    await staffSeats(practiceId, 1);
    await allow(provider, true);
    const registered = await send(staff, 'POST', '/front-desk/patients', {
      practiceId, clinicianId: provider.id, firstName: 'Dana', lastName: 'Newcomer', dateOfBirth: '1988-07-09',
      phone: '416-555-0100', email: 'Dana@Example.test', healthCardNumber: '1234-567-890', healthCardProvince: 'on',
      // Not the front desk's to set: dropped, not written.
      allergies: ['Latex'], physician_id: quiet.id,
    });
    assert.equal(registered.status, 201, await registered.clone().text());
    const created = ((await registered.json()) as { patient: Json }).patient;
    assert.deepEqual([created.clinicianId, created.email, created.healthCardProvince], [provider.id, 'dana@example.test', 'ON']);
    const stored = (await db.adminPool.query('SELECT physician_id, allergies FROM public.patients WHERE id = $1', [created.id])).rows[0];
    assert.deepEqual([stored.physician_id, stored.allergies], [provider.id, null]);

    // Found by name, date of birth or card number; no clinical fields come back.
    for (const q of ['dana new', '1988-07-09', '1234567890']) {
      const found = (await (await call(staff, `/front-desk/patients?practiceId=${practiceId}&clinicianId=${provider.id}&q=${encodeURIComponent(q)}`)).json()) as { patients: Json[] };
      assert.deepEqual(found.patients.map((p) => p.id), [created.id], q);
      assert.equal('allergies' in found.patients[0]!, false);
    }
    // A date that does not exist is refused as the caller's mistake, not stored or failed on.
    for (const dateOfBirth of ['1990-02-31', '2999-01-01', '1850-01-01']) {
      const refusedDate = await send(staff, 'POST', '/front-desk/patients', { practiceId, clinicianId: provider.id, firstName: 'Bad', lastName: 'Date', dateOfBirth });
      assert.equal(refusedDate.status, 400, dateOfBirth);
    }
    // Searching needs something to search by: not "everyone".
    for (const q of ['%', '_', 'a']) {
      assert.equal((await call(staff, `/front-desk/patients?practiceId=${practiceId}&clinicianId=${provider.id}&q=${encodeURIComponent(q)}`)).status, 400, q);
    }

    const booked = await send(staff, 'POST', '/front-desk/visits', {
      practiceId, clinicianId: provider.id, patientId: created.id, scheduledAt: at('17:00'), durationMinutes: 15, appointmentType: 'new-patient',
    });
    assert.equal(booked.status, 201, await booked.clone().text());
    const made = ((await booked.json()) as { visit: Json }).visit;
    assert.deepEqual([made.clinicianId, made.patientName, made.status, made.durationMinutes], [provider.id, 'Dana Newcomer', 'scheduled', 15]);

    // The clinician's own book is what changed, and the change is the staff member's on the record.
    const audit = await db.adminPool.query<{ action: string; table_name: string }>(
      `SELECT action, table_name FROM public.audit_logs WHERE physician_id = $1 AND actor_id = $2 AND action = 'create' ORDER BY seq`,
      [provider.id, staff.id],
    );
    assert.deepEqual(audit.rows.map((r) => r.table_name).filter((t) => t === 'patients' || t === 'appointments'), ['patients', 'appointments']);

    // Two visits cannot share a slot.
    const clash = await send(staff, 'POST', '/front-desk/visits', {
      practiceId, clinicianId: provider.id, patientId: created.id, scheduledAt: at('17:10'), durationMinutes: 15, appointmentType: 'follow-up',
    });
    assert.deepEqual(await refusal(clash), [409, 'visit_overlaps']);

    const change = (body: Json) => send(staff, 'PATCH', `/front-desk/visits/${made.id}`, { practiceId, ...body });
    assert.equal((await change({ scheduledAt: '2020-01-01T15:00:00.000Z' })).status, 400);
    assert.equal((await change({ scheduledAt: at('17:30') })).status, 200);
    assert.equal(((await (await change({ status: 'confirmed' })).json()) as { visit: Json }).visit.status, 'confirmed');
    assert.equal(((await (await change({ status: 'checked-in' })).json()) as { visit: Json }).visit.status, 'checked-in');
    // Once the patient is in, the visit is the clinician's, except a patient who leaves before being seen.
    assert.deepEqual(await refusal(await change({ scheduledAt: at('18:00') })), [409, 'visit_started']);
    assert.deepEqual(await refusal(await change({ status: 'scheduled' })), [409, 'visit_started']);
    assert.equal(((await (await change({ status: 'cancelled', reason: 'Left before being seen' })).json()) as { visit: Json }).visit.status, 'cancelled');
    assert.deepEqual(await refusal(await change({ status: 'confirmed' })), [409, 'visit_started']);

    // Contact details and the card can be corrected; the name and date of birth are not the desk's to change.
    const corrected = await send(staff, 'PATCH', `/front-desk/patients/${created.id}`, {
      practiceId, phone: '416-555-0199', email: '', firstName: 'Renamed', dateOfBirth: '1999-01-01',
    });
    assert.equal(corrected.status, 200);
    const after = ((await corrected.json()) as { patient: Json }).patient;
    // What was not sent is left as it was.
    assert.deepEqual([after.phone, after.email, after.firstName, after.dateOfBirth, after.healthCardNumber, after.healthCardProvince],
      ['416-555-0199', null, 'Dana', '1988-07-09', '1234567890', 'ON']);
    assert.equal((await send(staff, 'PATCH', `/front-desk/patients/${created.id}`, { practiceId, firstName: 'Only This' })).status, 400);
    assert.equal((await send(staff, 'PATCH', `/front-desk/patients/${created.id}`, { practiceId, healthCardNumber: '12' })).status, 400);
    const changeCountry = (country: string) => db.withActor({userId:owner.id,email:owner.email}, tx =>
      tx.query('UPDATE public.practices SET country=$1 WHERE id=$2',[country,practiceId]));
    await changeCountry('US');
    try {
      const search = (q: string) => call(staff, '/front-desk/patients?practiceId='+practiceId+'&clinicianId='+provider.id+'&q='+q);
      const result = await (await search('Dana')).json() as {patients: Json[]};
      assert.equal(result.patients.find(p => p.id === created.id)?.healthCardNumber,null);
      assert.deepEqual((await (await search('1234567890')).json() as {patients: Json[]}).patients,[]);
      assert.equal((await send(staff,'PATCH','/front-desk/patients/'+created.id,{practiceId,healthCardNumber:'1234567890'})).status,400);
    } finally {
      await changeCountry('CA');
    }
  });

  it('finds a name typed without its accents or punctuation, and a date of birth however it is written', async () => {
    const { clinic, doctor, desk } = await openDesk('Search Clinician');
    const cote = await patient(doctor, 'Zoé', 'Côté-Lévesque');
    const obrien = await patient(doctor, 'Quinn', 'O’Brien');
    // Accents stored as separate marks, as some keyboards and imports write them.
    const marked = await patient(doctor, 'Rene\u0301e', 'Be\u0301langer');
    await db.adminPool.query("UPDATE public.patients SET date_of_birth = '1951-02-03' WHERE id = $1", [cote]);
    const found = async (q: string) => {
      const response = await call(desk, `/front-desk/patients?practiceId=${clinic}&clinicianId=${doctor.id}&q=${encodeURIComponent(q)}`);
      assert.equal(response.status, 200, q);
      const body = (await response.json()) as { patients: Json[]; more: boolean };
      assert.equal(body.more, false, q);
      return body.patients.map((p) => p.id);
    };
    for (const q of ['cote', 'CÔTÉ', 'cote levesque', 'zoe cote-lev', 'levesque zoe', '1951-02-03', '1951/2/3', '19510203', '03/02/1951', '02/03/1951']) assert.deepEqual(await found(q), [cote], q);
    for (const q of ['cotelevesque', 'zoe cotelevesque', 'Côté-Lévesque,Zoé']) assert.deepEqual(await found(q), [cote], q);
    assert.deepEqual(await found('zoecote'), [], 'a partial match cannot cross from the given name into the surname');
    for (const q of ["o'brien", 'obrien', 'O’Brien']) assert.deepEqual(await found(q), [obrien], q);
    for (const q of ['belanger', 'renée bél']) assert.deepEqual(await found(q), [marked], q);
    assert.deepEqual(await found('nobody-like-this'), []);

    // Whose records a search showed is in the clinician's log, not only how many.
    await found('obrien');
    const { rows } = await db.adminPool.query<{ new_values: Json }>(
      `SELECT new_values FROM public.audit_logs WHERE physician_id = $1 AND actor_id = $2 AND table_name = 'patients' AND action = 'view' ORDER BY seq DESC LIMIT 1`,
      [doctor.id, desk.id],
    );
    assert.deepEqual([rows[0]?.new_values.results, rows[0]?.new_values.patient_ids], [1, [obrien]]);
  });

  it('says when a search matches more patients than it shows', async () => {
    const { clinic, doctor, desk } = await openDesk('Long List');
    await db.adminPool.query(
      `INSERT INTO public.patients (id, physician_id, first_name, last_name)
       SELECT gen_random_uuid(), $1, 'Many' || n, 'Similarname' FROM generate_series(1, 21) n`,
      [doctor.id],
    );
    const search = async (q: string) => (await (await call(desk, `/front-desk/patients?practiceId=${clinic}&clinicianId=${doctor.id}&q=${encodeURIComponent(q)}`)).json()) as { patients: Json[]; more: boolean };
    const all = await search('similarname');
    assert.deepEqual([all.patients.length, all.more], [20, true]);
    const one = await search('many21 similarname');
    assert.deepEqual([one.patients.length, one.more], [1, false]);
  });

  it('asks before making a second chart for a patient already on the list', async () => {
    const { clinic, doctor, desk } = await openDesk('One Chart Each');
    const register = async (body: Json) => {
      const response = await send(desk, 'POST', '/front-desk/patients', { practiceId: clinic, clinicianId: doctor.id, ...body });
      return { status: response.status, ...((await response.json()) as { patient: Json | null; matches?: Json[] }) };
    };
    const listed = async () => (await db.adminPool.query<{ n: number }>('SELECT count(*)::int AS n FROM public.patients WHERE physician_id = $1', [doctor.id])).rows[0]!.n;

    const first = await register({ firstName: 'Élodie', lastName: 'Gagné', dateOfBirth: '1984-03-02', healthCardNumber: '5584-486-674 AB', healthCardProvince: 'ON' });
    assert.equal(first.status, 201);
    const id = first.patient!.id;

    // Nobody is registered: the desk is shown who it may be.
    const again: Array<[string, Json]> = [
      ['the same person, without the accents', { firstName: 'elodie', lastName: 'GAGNE', dateOfBirth: '1984-03-02' }],
      ['the names the other way round', { firstName: 'Gagné', lastName: 'Élodie', dateOfBirth: '1984-03-02' }],
      ['a short first name', { firstName: 'Lo', lastName: 'Gagné', dateOfBirth: '1984-03-02' }],
      ['no date of birth to tell them apart', { firstName: 'Élodie', lastName: 'Gagné' }],
      ['a new version of the same health card', { firstName: 'E', lastName: 'Married-Name', dateOfBirth: '1990-01-01', healthCardNumber: '5584486674XY', healthCardProvince: 'ON' }],
    ];
    for (const [what, body] of again) {
      const answer = await register(body);
      assert.deepEqual([answer.status, answer.patient, answer.matches?.map((m) => m.id)], [200, null, [id]], what);
      assert.equal('allergies' in answer.matches![0]!, false);
    }
    assert.equal(await listed(), 1);
    const { rows } = await db.adminPool.query<{ new_values: Json }>(
      `SELECT new_values FROM public.audit_logs WHERE physician_id = $1 AND actor_id = $2 AND table_name = 'patients' AND action = 'view' ORDER BY seq DESC LIMIT 1`,
      [doctor.id, desk.id],
    );
    assert.deepEqual([rows[0]?.new_values.view, rows[0]?.new_values.patient_ids], ['registration_match', [id]]);

    // Somebody else with the same name, told apart by their date of birth, is not asked about.
    assert.equal((await register({ firstName: 'Élodie', lastName: 'Gagné', dateOfBirth: '2001-09-09' })).status, 201);
    // A twin is asked about once, and registered when the desk says so.
    const twin = { firstName: 'Émile', lastName: 'Gagné', dateOfBirth: '1984-03-02' };
    assert.equal((await register(twin)).status, 200);
    assert.equal((await register({ ...twin, confirmedNew: true })).status, 201);
    assert.equal(await listed(), 3);

    // Two desks registering one patient at once make one chart.
    const newborn = { firstName: 'Bébé', lastName: 'Gagnon', dateOfBirth: '2026-01-05' };
    const both = await Promise.all([register(newborn), register(newborn)]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 201]);
    assert.equal(await listed(), 4);
  });

  it('answers a desk that asks again with nobody’s visits until the day changes, and records only what it showed', async () => {
    const { clinic, doctor, desk } = await openDesk('Watched Day');
    const someone = await patient(doctor, 'Ivy', 'Watched');
    const id = await visit(doctor, someone, at('15:00'));
    type Day = { version: string; unchanged?: boolean; visits: Json[]; more: boolean; clinicians?: Json[] };
    const ask = async (known = '') => (await (await call(desk, `/front-desk/schedule?practiceId=${clinic}&date=${day}${known && `&known=${known}`}`)).json()) as Day;
    const looks = async () => (await db.adminPool.query<{ new_values: Json }>(
      `SELECT new_values FROM public.audit_logs WHERE physician_id = $1 AND actor_id = $2 AND action = 'view' AND table_name = 'appointments' ORDER BY seq`,
      [doctor.id, desk.id],
    )).rows.map((row) => row.new_values);

    const first = await ask();
    assert.deepEqual([first.visits.map((v) => v.id), first.more, first.unchanged], [[id], false, undefined]);
    const again = await ask(first.version);
    assert.deepEqual([again.unchanged, again.visits, again.version], [true, [], first.version]);
    assert.deepEqual((await looks()).map((look) => [look.visits, look.patient_ids]), [[1, [someone]]]);

    // Another desk confirms the visit: the next question is answered in full, and recorded.
    assert.equal((await send(desk, 'PATCH', `/front-desk/visits/${id}`, { practiceId: clinic, status: 'confirmed' })).status, 200);
    const changed = await ask(first.version);
    assert.deepEqual([changed.unchanged, changed.visits.map((v) => v.status)], [undefined, ['confirmed']]);
    assert.notEqual(changed.version, first.version);
    assert.equal((await looks()).length, 2);

    // The clinician closes their schedule: they leave the page with their visits, not with an empty day under their name.
    assert.deepEqual(changed.clinicians, [{ id: doctor.id, name: 'Watched Day' }]);
    assert.equal((await allow(doctor, false, clinic)).status, 200);
    const closed = await ask(changed.version);
    assert.deepEqual([closed.unchanged, closed.clinicians, closed.visits], [undefined, [], []]);
    assert.equal((await looks()).length, 2);

    // A day that does not exist is the caller's mistake, not the server failing.
    for (const date of ['2026-02-31', '2026-13-01', 'today', '']) {
      assert.equal((await call(desk, `/front-desk/schedule?practiceId=${clinic}&date=${date}`)).status, 400, date);
    }
  });

  it('cannot reach a clinician who has not opened their schedule, or another practice', async () => {
    await staffSeats(practiceId, 1);
    await staffSeats(otherPracticeId, 1);
    await allow(provider, true);
    await allow(otherClinician, true, otherPracticeId);
    const closed = await patient(quiet, 'Eve', 'Closed');
    const closedVisit = await visit(quiet, closed, at('19:00'));
    const open = await patient(provider, 'Fay', 'Open');
    const openVisit = await visit(provider, open, at('20:00'));

    assert.deepEqual(await refusal(await send(staff, 'POST', '/front-desk/patients', { practiceId, clinicianId: quiet.id, firstName: 'X', lastName: 'Y' })), [404, 'clinician_not_shared']);
    assert.deepEqual(await refusal(await call(staff, `/front-desk/patients?practiceId=${practiceId}&clinicianId=${quiet.id}&q=eve`)), [404, 'clinician_not_shared']);
    assert.deepEqual(await refusal(await send(staff, 'PATCH', `/front-desk/patients/${closed}`, { practiceId, phone: '1' })), [404, 'clinician_not_shared']);
    assert.deepEqual(await refusal(await send(staff, 'PATCH', `/front-desk/visits/${closedVisit}`, { practiceId, status: 'cancelled' })), [404, 'clinician_not_shared']);
    assert.deepEqual(await refusal(await send(staff, 'POST', '/front-desk/visits', {
      practiceId, clinicianId: quiet.id, patientId: closed, scheduledAt: at('21:00'), durationMinutes: 15, appointmentType: 'follow-up',
    })), [404, 'clinician_not_shared']);
    // A patient of one clinician cannot be booked with another.
    assert.deepEqual(await refusal(await send(staff, 'POST', '/front-desk/visits', {
      practiceId, clinicianId: provider.id, patientId: closed, scheduledAt: at('21:00'), durationMinutes: 15, appointmentType: 'follow-up',
    })), [404, 'patient_not_found']);

    // Staff of another practice, with a seat and an open clinician of their own, reach none of this one.
    assert.deepEqual(await refusal(await send(otherStaff, 'PATCH', `/front-desk/patients/${open}`, { practiceId: otherPracticeId, phone: '1' })), [404, 'clinician_not_shared']);
    assert.deepEqual(await refusal(await send(otherStaff, 'PATCH', `/front-desk/visits/${openVisit}`, { practiceId, status: 'cancelled' })), [403, 'not_practice_staff']);
    assert.deepEqual(await refusal(await call(otherStaff, `/front-desk/patients?practiceId=${otherPracticeId}&clinicianId=${provider.id}&q=fay`)), [404, 'clinician_not_shared']);
    const theirs = (await (await schedule(otherStaff, otherPracticeId)).json()) as { visits: Json[] };
    assert.equal(theirs.visits.some((v) => v.id === openVisit), false);
  });

  it('stops at once when the clinician closes their schedule, the seats end or the member leaves', async () => {
    await staffSeats(practiceId, 1);
    await allow(provider, true);
    const someone = await patient(provider, 'Gil', 'Stops');
    const booking = { practiceId, clinicianId: provider.id, patientId: someone, scheduledAt: at('22:00'), durationMinutes: 15, appointmentType: 'follow-up' };

    assert.equal((await allow(provider, false)).status, 200);
    assert.deepEqual((await (await call(staff, '/front-desk')).json() as { clinicians: unknown[] }).clinicians, []);
    assert.deepEqual(await refusal(await send(staff, 'POST', '/front-desk/visits', booking)), [404, 'clinician_not_shared']);
    const { rows } = await db.adminPool.query<{ new_values: Json }>(
      `SELECT new_values FROM public.audit_logs WHERE physician_id = $1 AND table_name = 'practice_front_desk_access' ORDER BY seq DESC LIMIT 1`,
      [provider.id],
    );
    assert.equal(rows[0]?.new_values.allowed, false);

    await allow(provider, true);
    await staffSeats(practiceId, 1, 'canceled');
    assert.deepEqual(await refusal(await send(staff, 'POST', '/front-desk/visits', booking)), [402, 'staff_seat_required']);
    await staffSeats(practiceId, 1, 'active');
    assert.equal((await send(staff, 'POST', '/front-desk/visits', booking)).status, 201);

    await db.adminPool.query('UPDATE public.practice_members SET is_active = false WHERE practice_id = $1 AND user_id = $2', [practiceId, staff.id]);
    assert.deepEqual(await refusal(await schedule(staff)), [403, 'not_practice_staff']);
    // The seat passes to the next staff member in line.
    assert.equal((await schedule(lateStaff)).status, 200);
    await db.adminPool.query('UPDATE public.practice_members SET is_active = true WHERE practice_id = $1 AND user_id = $2', [practiceId, staff.id]);
  });

  it('lets only a clinician of the practice open their own schedule', async () => {
    assert.deepEqual(await refusal(await allow(staff, true)), [404, 'not_practice_clinician']);
    assert.deepEqual(await refusal(await allow(notStaff, true)), [404, 'not_practice_clinician']);
    const mine = (await (await call(quiet, '/front-desk/clinician')).json()) as { practices: Json[] };
    assert.deepEqual(mine.practices.map((p) => [p.id, p.allowed]), [[practiceId, false]]);
    assert.equal((await allow(quiet, true)).status, 200);
    assert.equal(((await (await call(quiet, '/front-desk/clinician')).json()) as { practices: Json[] }).practices[0]?.allowed, true);
    assert.equal((await allow(quiet, false)).status, 200);
  });

  it('links signed checkout to the actual appointment, reopens on cancellation, and never exposes the note',async()=>{
    await staffSeats(practiceId,1);await allow(provider,true);
    const patientId=await patient(provider,'Synthetic','Checkout'),noteId=randomUUID(),id=randomUUID();
    await db.adminPool.query("INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,notes,status,signed_at,signed_by) VALUES($1,$2,$3,'Synthetic','Private clinical wording','approved',now(),$2)",[noteId,provider.id,patientId]);
    const scope={patientId,noteId},scopeDesk={practiceId,clinicianId:provider.id},route='/clinical/connected/visit-booking/';
    const req={...scope,practiceId,id,fromDay:day,throughDay:day,confirmed:true};
    const post=(who:Account,path:string,body:object)=>send(who,'POST',path,body);
    const progress=async()=>((await (await post(provider,route+'list',scope)).json()) as {items:{state:string;scheduledAt:string;appointmentStatus:string|null;issueReview:{addressed:boolean;sequence:number}|null}[]}).items[0]!;
    assert.equal((await post(quiet,route+'send',req)).status,404);
    assert.equal((await post(provider,route+'send',req)).status,200);assert.equal((await post(provider,route+'send',req)).status,200);
    const q=await (await post(staff,'/front-desk/followups',scopeDesk)).json() as {items:Json[]};const item=q.items.find((v:Json)=>v.id===id)!;
    assert.deepEqual(Object.keys(item).sort(),['fromDay','id','lastCallback','patientId','patientName','revision','state','throughDay']);
    const deskScope={...scopeDesk,requestId:id},callPath='/front-desk/followups/callback';
    // Synthetic carrier: a request is not a contact outcome or a booking.
    const {clinicDial,connectClinicCall}=await import('./clinic-dial.js');
    const settings={practice:practiceId,from:'+14165550100',desk:'+14165550101',account:'AC'+'a'.repeat(32),token:'t'.repeat(32),origin:'https://example.test'};
    const dialScope={...deskScope,revision:0},sid='CA'+'b'.repeat(32);
    const phone=(value:string)=>db.adminPool.query("UPDATE public.patients SET phone=$2, preferred_contact_method='phone' WHERE id=$1",[patientId,value]);
    await phone('416-555-0123');
    await assert.rejects(clinicDial(otherStaff.id,dialScope,'preview',settings));
    const preview=await clinicDial(staff.id,dialScope,'preview',settings) as {contactHash:string;number:string};
    assert.equal(preview.number,'+14165550123');
    const dial={...dialScope,id:randomUUID(),contactHash:preview.contactHash,confirmed:true};let dispatches=0;
    const fakeRing=async()=>{dispatches++;return sid;};
    await Promise.all([clinicDial(staff.id,dial,'start',settings,fakeRing),clinicDial(staff.id,dial,'start',settings,fakeRing)]);
    assert.equal(dispatches,1);await assert.rejects(connectClinicCall(dial.id,settings,'CA'+'c'.repeat(32)));
    await phone('416-555-0124');await assert.rejects(connectClinicCall(dial.id,settings,sid));await phone('416-555-0123');
    // Use the actual public route, URL-encoded form parser and provider
    // signature. Set only synthetic webhook configuration, after fake dispatch.
    const {default:twilio}=await import('twilio'),{connectPath}=await import('./clinic-dial-provider.js');
    const syntheticEnv={CLINIC_DIAL_ENABLED:'true',CLINIC_DIAL_PRACTICE_ID:practiceId,CLINIC_DIAL_CALLER_ID:settings.from,
      CLINIC_DIAL_DESK_NUMBER:settings.desk,CLINIC_DIAL_PUBLIC_ORIGIN:settings.origin,CLINIC_DIAL_ACCOUNT_SID:settings.account,CLINIC_DIAL_AUTH_TOKEN:settings.token};
    const previous=Object.keys(syntheticEnv).map(k=>[k,process.env[k]] as const);
    try{Object.assign(process.env,syntheticEnv);
      const path=connectPath(dial.id),form={AccountSid:settings.account,CallSid:sid,Digits:'1'};
      // A callback comes from the carrier, not the desk browser. Use a fresh
      // socket after the large optional SDK import, not an idle pooled desk socket.
      const webhook=(signature:string)=>new Promise<Response>((resolve,reject)=>{
        const request=httpRequest(base+path,{method:'POST',agent:false,headers:{'x-twilio-signature':signature,'content-type':'application/x-www-form-urlencoded'}},res=>{
          const status=res.statusCode;if(!status){res.resume();reject(new Error('Missing carrier response status'));return;}
          const chunks:Buffer[]=[];res.on('data',chunk=>chunks.push(Buffer.from(chunk)));
          res.on('end',()=>resolve(new Response(Buffer.concat(chunks).toString('utf8'),{status,headers:{'content-type':String(res.headers['content-type']??'')}})));
          res.on('error',reject);
        });request.on('error',reject);request.end(new URLSearchParams(form).toString());
      });
      assert.equal((await webhook('invalid')).status,403);
      const signed=twilio.getExpectedTwilioSignature(settings.token,settings.origin+path,form);
      const bridged=await webhook(signed);assert.equal(bridged.status,200);assert.match(bridged.headers.get('content-type')??'',/xml/);
      assert.match(await bridged.text(),/\+14165550123/);assert.doesNotMatch(await (await webhook(signed)).text(),/<Dial|<Number/);
    }finally{for(const [k,v] of previous){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
    await assert.rejects(connectClinicCall(dial.id,settings,sid));
    const dialHistory=await (await post(staff,'/front-desk/followups/history',deskScope)).json() as {items:unknown[];dialAttempts:unknown[]};
    assert.equal(dialHistory.items.length,0);assert.equal(dialHistory.dialAttempts.length,1);assert.equal((await progress()).state,'requested');
    const call={...deskScope,bookingRevision:0,sequence:0,mutationId:randomUUID(),calledAt:new Date().toISOString(),outcome:'voicemail',ownerId:staff.id,nextDay:day,confirmed:true};
    assert.equal((await post(otherStaff,callPath,call)).status,403);
    assert.equal((await post(staff,callPath,{...call,ownerId:lateStaff.id})).status,400);
    assert.equal((await post(staff,callPath,{...call,ownerId:null})).status,400);
    assert.equal((await post(staff,callPath,call)).status,200);assert.equal((await post(staff,callPath,call)).status,200);
    assert.equal((await post(staff,callPath,{...call,mutationId:randomUUID()})).status,409);
    assert.equal((await post(provider,route+'history',{requestId:id})).status,200);
    assert.equal((await post(quiet,route+'history',{requestId:id})).status,404);
    const history=await (await post(staff,'/front-desk/followups/history',deskScope)).json() as {items:{actorName:string;outcome:string;ownerName:string;nextDay:string}[]};
    assert.equal(history.items.length,1);assert.equal(history.items[0]?.actorName,'Front Desk');assert.equal(history.items[0]?.ownerName,'Front Desk');assert.equal(history.items[0]?.nextDay,day);
    assert.equal((await progress()).state,'requested');
    const declined={...call,sequence:1,mutationId:randomUUID(),outcome:'declined',ownerId:null,nextDay:null};
    assert.equal((await post(staff,callPath,declined)).status,200);assert.equal((await progress()).state,'requested');
    await assert.rejects(clinicDial(staff.id,dialScope,'preview',settings));
    const booking={...scopeDesk,patientId,scheduledAt:at('12:15'),durationMinutes:10,appointmentType:'follow-up',followup:{id,revision:0,mutationId:randomUUID()}};
    const simultaneous=await Promise.all([post(staff,'/front-desk/visits',booking),post(staff,'/front-desk/visits',{...booking,followup:{...booking.followup,mutationId:randomUUID()}})]);
    assert.deepEqual(simultaneous.map(r=>r.status).sort(),[201,409]);const v=((await simultaneous.find(r=>r.status===201)!.json()) as {visit:{id:string}}).visit;
    assert.equal((await progress()).state,'booked');assert.equal((await progress()).scheduledAt,at('12:15'));
    const review={...scope,id,revision:1,sequence:0,addressed:true,confirmed:true};
    assert.equal((await post(provider,route+'review-issue',review)).status,409);
    assert.equal((await post(staff,callPath,{...call,sequence:2,mutationId:randomUUID()})).status,409);
    assert.equal((await send(staff,'PATCH','/front-desk/visits/'+v.id,{practiceId,scheduledAt:at('12:30')})).status,200);
    assert.equal((await progress()).scheduledAt,at('12:30'));
    assert.equal((await send(staff,'PATCH','/front-desk/visits/'+v.id,{practiceId,status:'cancelled'})).status,200);assert.equal((await progress()).state,'rebook');
    await allow(provider,false);assert.equal((await post(staff,'/front-desk/followups',scopeDesk)).status,404);
    await allow(provider,true);const second={...booking,scheduledAt:at('12:45'),followup:{id,revision:1,mutationId:randomUUID()}};
    const again=await post(staff,'/front-desk/visits',second);assert.equal(again.status,201);
    const rebooked=(await again.json()) as {visit:{id:string}};
    const repeated=await post(staff,'/front-desk/visits',second);assert.deepEqual(await repeated.json(),rebooked);
    assert.equal((await progress()).scheduledAt,at('12:45'));assert.equal((await progress()).state,'booked');
    const mine=await (await post(provider,route+'mine',{booked:true})).json() as {items:{id:string;noteId:string}[]};
    assert.ok(mine.items.some(r=>r.id===id&&r.noteId===noteId));
    const peers=await (await post(quiet,route+'mine',{booked:true})).json() as {items:unknown[]};assert.deepEqual(peers.items,[]);
    assert.equal((await send(staff,'PATCH','/front-desk/visits/'+rebooked.visit.id,{practiceId,status:'no-show'})).status,200);
    assert.equal((await progress()).state,'rebook');assert.equal((await progress()).appointmentStatus,'no-show');assert.equal((await progress()).issueReview,null);
    const third=await post(staff,'/front-desk/visits',{...booking,scheduledAt:at('13:05'),followup:{id,revision:2,mutationId:randomUUID()}});
    assert.equal(third.status,201);const finalVisit=(await third.json()) as {visit:{id:string}};
    assert.equal((await send(staff,'PATCH','/front-desk/visits/'+finalVisit.visit.id,{practiceId,status:'checked-in'})).status,200);
    assert.equal((await progress()).appointmentStatus,'checked-in');assert.equal((await progress()).issueReview,null);
    await db.withActor({userId:provider.id,email:provider.email},tx=>tx.query("UPDATE public.appointments SET status='completed' WHERE id=$1",[finalVisit.visit.id]));
    assert.equal((await progress()).appointmentStatus,'completed');assert.equal((await progress()).issueReview,null);
    const current={...review,revision:3};
    assert.equal((await post(quiet,route+'review-issue',current)).status,404);
    assert.notEqual((await post(staff,route+'review-issue',current)).status,200);
    assert.equal((await post(provider,route+'review-issue',review)).status,409); // old, cancelled appointment
    assert.equal((await post(provider,route+'review-issue',{...current,confirmed:false})).status,400);
    assert.equal((await post(provider,route+'review-issue',current)).status,200);
    assert.equal((await post(provider,route+'review-issue',current)).status,200); // lost acknowledgement
    assert.equal((await progress()).issueReview?.addressed,true);
    assert.equal((await post(provider,route+'review-issue',{...current,addressed:false})).status,409);
    assert.equal((await post(provider,route+'review-issue',{...current,addressed:false,sequence:1})).status,200);
    assert.equal((await progress()).issueReview?.addressed,false);
    assert.equal((await post(provider,route+'review-issue',current)).status,409); // obsolete replay cannot reinstate it
    const refreshed=await (await post(provider,route+'mine',{booked:true})).json() as {items:{id:string;issueReview:{sequence:number;addressed:boolean}|null}[]};
    const latest=refreshed.items.find(r=>r.id===id)?.issueReview;assert.equal(latest?.sequence,2);assert.equal(latest?.addressed,false);
    assert.equal((await db.adminPool.query('SELECT sequence FROM private.booking_issue_reviews WHERE request_id=$1',[id])).rowCount,2);
    await post(provider,route+'withdraw',{...scope,id,confirmed:true});assert.equal((await progress()).state,'withdrawn');
    const stillBooked=await db.adminPool.query("SELECT id FROM public.appointments WHERE patient_id=$1 AND status='completed'",[patientId]);assert.equal(stillBooked.rowCount,1);
    await allow(provider,false);await db.adminPool.query('DELETE FROM public.practice_staff_subscriptions WHERE practice_id=$1',[practiceId]);
  });

  it('shares routine definitions, never chart results; compares only real changes without contacting or booking anyone',async()=>{
    await staffSeats(practiceId,1);await allow(provider,true);
    const due=new Date(Date.now()+3*86_400_000).toISOString().slice(0,10);
    const patientId=await patient(provider,'Routine','Example'),noteId=randomUUID(),requestId=randomUUID();
    await db.adminPool.query("INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,notes,status,signed_at,signed_by) VALUES($1,$2,$3,'Routine','Synthetic','approved',now(),$2)",[noteId,provider.id,patientId]);
    assert.equal((await send(provider,'POST','/clinical/connected/visit-booking/send',{patientId,noteId,id:requestId,practiceId,fromDay:due,throughDay:due,confirmed:true})).status,200);
    const post=(who:Account,action:string,data:object)=>send(who,'POST','/clinical/connected/booking-routines/'+action,{...data,practiceId});
    const def={id:randomUUID(),name:'Friday follow-up sweep',window:'next_seven',filter:'outstanding',version:0,confirmed:true};
    type Run={runId:string;left:number;first:boolean;items:Json[]};
    const ok=async<T=Run>(res:Response)=>{const body=await res.json();assert.equal(res.status,200,JSON.stringify(body));return body as T;};
    assert.equal((await ok<{version:number}>(await post(provider,'save',def))).version,1);
    assert.equal((await post(otherClinician,'list',{})).status,403);
    assert.equal((await ok(await post(quiet,'list',{}))).items[0]?.canEdit,false);
    assert.equal((await post(quiet,'archive',{id:def.id,version:1,confirmed:true})).status,409);
    const input=(previousId:string|null)=>({id:def.id,version:1,previousId,runId:randomUUID()});
    const peer=await ok(await post(quiet,'run',input(null)));assert.equal(peer.items.length,0);
    const first=input(null),a=await ok(await post(provider,'run',first));assert.equal(a.first,true);assert.equal(a.items[0]?.change,'new');assert.equal(a.items[0]?.patientName,'Routine Example');
    assert.deepEqual(await ok(await post(provider,'run',first)),a);
    const logged=await db.adminPool.query("SELECT actor_id FROM public.audit_logs WHERE table_name='booking_routine_runs' AND record_id=$1",[a.runId]);
    assert.deepEqual(logged.rows,[{actor_id:provider.id}]);
    const b=await ok(await post(provider,'run',input(a.runId)));assert.equal(b.first,false);assert.equal(b.items[0]?.change,'same');
    const desk={practiceId,clinicianId:provider.id,requestId},attempt={...desk,bookingRevision:0,sequence:0,mutationId:randomUUID(),calledAt:new Date().toISOString(),outcome:'voicemail',ownerId:staff.id,nextDay:due,confirmed:true};
    await ok(await send(staff,'POST','/front-desk/followups/callback',attempt));
    const c=await ok(await post(provider,'run',input(b.runId)));assert.deepEqual([c.items[0]?.change,c.items[0]?.owner,c.items[0]?.nextDay],['changed','Front Desk',due]);
    assert.equal((await post(provider,'run',input(a.runId))).status,409);
    await staffSeats(practiceId,1,'canceled');const unassigned=await ok(await post(provider,'run',input(c.runId)));
    assert.equal(unassigned.items[0]?.owner,null);assert.equal(unassigned.items[0]?.nextDay,null);await staffSeats(practiceId,1);
    const consentFilter={...def,id:randomUUID(),name:'Needs next contact',filter:'no_next'};await ok(await post(provider,'save',consentFilter));
    assert.deepEqual((await ok(await post(provider,'run',{...input(null),id:consentFilter.id}))).items,[]);
    assert.equal((await db.adminPool.query('SELECT id FROM public.appointments WHERE patient_id=$1',[patientId])).rowCount,0);
    await ok(await send(staff,'POST','/front-desk/followups/callback',{...attempt,sequence:1,mutationId:randomUUID(),calledAt:new Date().toISOString(),outcome:'declined',ownerId:null,nextDay:null}));
    const declined=await ok(await post(provider,'run',input(unassigned.runId)));assert.deepEqual([declined.items,declined.left],[[],1]);
    const review={...def,version:1,filter:'declined'};await ok(await post(provider,'save',review));
    assert.equal((await post(provider,'run',input(declined.runId))).status,409);
    const changedVersion={...input(declined.runId),version:2};const newBaseline=await ok(await post(provider,'run',changedVersion));
    assert.equal(newBaseline.first,true);assert.equal(newBaseline.items[0]?.outcome,'declined');
    assert.deepEqual(await ok(await post(provider,'run',changedVersion)),newBaseline);
    const booking=await send(staff,'POST','/front-desk/visits',{practiceId,clinicianId:provider.id,patientId,scheduledAt:due+'T15:30:00Z',durationMinutes:10,appointmentType:'follow-up',followup:{id:requestId,revision:0,mutationId:randomUUID()}});
    assert.equal(booking.status,201);const afterBooking=await ok(await post(provider,'run',{...input(newBaseline.runId),version:2}));
    assert.deepEqual([afterBooking.items,afterBooking.left],[[],1]);assert.equal((await ok(await post(quiet,'list',{}))).items.find(x=>x.id===def.id)?.lastRun,peer.runId);
    const retained=await db.adminPool.query('SELECT count(*)::int AS n FROM private.booking_routine_runs WHERE routine_id=$1 AND physician_id=$2',[def.id,provider.id]);assert.equal(retained.rows[0].n,2);
    await ok(await post(provider,'archive',{id:def.id,version:2,confirmed:true}));assert.equal((await post(provider,'run',{...input(afterBooking.runId),version:2})).status,409);
  });
  it('saves spoken names only for the phrase owner, refuses duplicate aliases and protects newer edits',async()=>{
    const path='/scribe/phrases/',phrase={id:randomUUID(),expectedVersion:0,shortcut:'.referral',body:'Please review {{reason}}.',spokenTrigger:'referral question'};
    const post=(who:Account,action:string,data:object)=>send(who,'POST',path+action,data);
    const saved=await post(provider,'save',phrase);assert.equal(saved.status,200);assert.equal((await saved.json() as Json).spokenTrigger,phrase.spokenTrigger);
    assert.deepEqual(await (await post(quiet,'list',{})).json(),[]);
    assert.equal((await post(provider,'save',{...phrase,id:randomUUID(),shortcut:'.two'})).status,409);
    assert.equal((await post(quiet,'save',{...phrase,id:randomUUID()})).status,200);
    const edit=await post(provider,'save',{id:phrase.id,shortcut:phrase.shortcut,body:'Review {{question}}.',expectedVersion:1});
    assert.equal(edit.status,200);assert.equal((await edit.json() as Json).spokenTrigger,phrase.spokenTrigger);
    assert.equal((await post(provider,'save',{...phrase,expectedVersion:1,spokenTrigger:'old name'})).status,409);
    const list=await (await post(provider,'list',{})).json() as Json[];assert.deepEqual([list[0]?.version,list[0]?.body],[2,'Review {{question}}.']);
  });

  it('delegates one failed contact, escalates to a backup and requires clinician closure', async () => {
    const { contactHistory, reviewDelivery } = await import('../clinical/connected/delivery-reviews.js');
    const { doctor, desk, clinic } = await openDesk('Contact coverage');
    const backup = await account('Covering desk');
    const patientId = await patient(doctor, 'Shared', 'Contact');
    const id = randomUUID();
    const actor = { userId: doctor.id, email: doctor.email };
    await db.adminPool.query(
      "INSERT INTO public.practice_members(practice_id,user_id,role) VALUES($1,$2,'staff')",
      [clinic, backup.id],
    );
    await db.adminPool.query("UPDATE public.patients SET phone='4165550101' WHERE id=$1", [patientId]);
    await db.adminPool.query(
      "INSERT INTO public.notification_log(id,physician_id,patient_id,channel,kind,status) VALUES($1,$2,$3,'email','follow-up','failed')",
      [id, doctor.id, patientId],
    );
    const load = () => contactHistory(actor, { attemptId: id });
    const scope = { practiceId: clinic, clinicianId: doctor.id };
    const request = (who: Account, data: unknown = scope) => send(who, 'POST', '/front-desk/delivery', data);
    const queue = async (who: Account) => {
      const result = await request(who);
      assert.equal(result.status, 200);
      assert.equal(result.headers.get('cache-control'), 'no-store');
      return (
        (await result.json()) as {
          items: Array<{ id: string; name: string; phone: string; backup: boolean; snapshot: string }>;
        }
      ).items;
    };
    const report = (who: Account, snapshot: string, extra = {}) =>
      send(who, 'POST', '/front-desk/delivery/report', {
        ...scope,
        id,
        snapshot,
        outcome: 'no_answer',
        confirmed: true,
        ...extra,
      });
    assert.equal((await load()).staff.length, 1);
    assert.equal((await request(backup)).status, 402);
    await staffSeats(clinic, 2);
    const open = await load();
    const assignment = {
      practiceId: clinic,
      primary: open.staff.find((m) => m.name.startsWith('Desk of'))!.token,
      backup: open.staff.find((m) => m.name === 'Covering desk')!.token,
    };
    const retry = {
      id,
      patientId,
      snapshot: open.items[0]!.snapshot,
      decision: 'retry',
      confirmed: true,
      due: open.today,
      assignment,
    };
    await assert.rejects(
      reviewDelivery(actor, { ...retry, assignment: { ...assignment, backup: assignment.primary } }),
    );
    await assert.rejects(
      reviewDelivery(actor, { ...retry, assignment: { ...assignment, practiceId: otherPracticeId } }),
    );
    await assert.rejects(reviewDelivery(actor, { ...retry, decision: 'reached', due: undefined }));
    assert.equal((await load()).items[0]?.revision, 0);
    await reviewDelivery(actor, retry);
    const before = (await load()).items[0]!;
    assert.equal(before.handoff?.active, 'primary');
    assert.equal((await contactHistory(actor, { filter: 'desk' })).desk, 1);
    assert.equal((await request(otherStaff)).status, 403);
    assert.deepEqual(await queue(backup), []);
    const entry = (await queue(desk))[0]!;
    assert.deepEqual(Object.keys(entry).sort(), [
      'at',
      'backup',
      'channel',
      'dob',
      'due',
      'id',
      'name',
      'overdue',
      'phone',
      'snapshot',
    ]);
    assert.deepEqual(
      [entry.id, entry.phone, entry.name, entry.backup],
      [id, '4165550101', 'Shared Contact', false],
    );
    assert.equal((await report(backup, entry.snapshot)).status, 409);
    assert.equal((await report(desk, entry.snapshot, { confirmed: false })).status, 400);
    await db.adminPool.query("UPDATE public.patients SET preferred_contact_method='email' WHERE id=$1", [
      patientId,
    ]);
    assert.equal((await report(desk, entry.snapshot)).status, 409);
    assert.equal((await queue(desk))[0]?.phone, null);
    await db.adminPool.query(
      'UPDATE public.practice_members SET is_active=false WHERE practice_id=$1 AND user_id=$2',
      [clinic, desk.id],
    );
    assert.equal((await request(desk)).status, 403);
    assert.equal((await queue(backup))[0]?.backup, true);
    await db.adminPool.query(
      'UPDATE public.practice_members SET is_active=true WHERE practice_id=$1 AND user_id=$2',
      [clinic, desk.id],
    );
    await db.adminPool.query(
      'UPDATE private.delivery_reviews SET due_on=public.clinic_today()-1 WHERE physician_id=$1 AND attempt_id=$2',
      [doctor.id, id],
    );
    assert.deepEqual(await queue(desk), []);
    const covered = (await queue(backup))[0]!;
    assert.equal(covered.backup, true);
    const current = (await load()).items[0]!;
    assert.equal(current.handoff?.active, 'backup');
    const results = await Promise.all([report(backup, covered.snapshot), report(backup, covered.snapshot)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    assert.deepEqual(await queue(backup), []);
    const close = { id, patientId, snapshot: current.snapshot, confirmed: true, decision: 'reached' };
    await assert.rejects(reviewDelivery(actor, close));
    const returned = await load();
    assert.equal(returned.pending, 1);
    assert.equal(returned.items[0]!.handoff?.reporter, 'Covering desk');
    assert.equal(returned.items[0]!.handoff?.outcome, 'no_answer');
    await reviewDelivery(actor, { ...close, snapshot: returned.items[0]!.snapshot });
    assert.equal((await load()).pending, 0);
    assert.equal((await contactHistory(actor, { filter: 'desk' })).total, 0);
    assert.equal(
      (
        await db.adminPool.query(
          "SELECT FROM public.audit_logs WHERE physician_id=$1 AND actor_id=$2 AND table_name='delivery_handoffs' AND action='update' AND record_id=$3",
          [doctor.id, backup.id, id],
        )
      ).rowCount,
      1,
    );
    await assert.rejects(
      db.withActor({ userId: desk.id, email: desk.email }, (tx) =>
        tx.query('SELECT * FROM private.delivery_work_for($1,7)', [doctor.id]),
      ),
      /permission denied/,
    );
    assert.equal(
      (
        await db.withActor({ userId: desk.id, email: desk.email }, (tx) =>
          tx.query('SELECT * FROM private.delivery_handoffs WHERE attempt_id=$1', [id]),
        )
      ).rowCount,
      0,
    );
  });

  it('withdraws the assignment on revocation, new reviews or restrictions and binds SMS to its source site', async () => {
    const { contactHistory, reviewDelivery } = await import('../clinical/connected/delivery-reviews.js');
    const { doctor, desk, clinic } = await openDesk('Contact access');
    const elsewhere = await practice([
      [doctor, 'provider'],
      [desk, 'staff'],
    ]);
    await staffSeats(elsewhere, 1);
    await allow(doctor, true, elsewhere);
    const patientId = await patient(doctor, 'Restricted', 'Contact');
    const id = randomUUID(),
      actor = { userId: doctor.id, email: doctor.email };
    await db.adminPool.query(
      `INSERT INTO private.clinic_texts(id,practice_id,physician_id,patient_id,source_id,kind,snapshot,recipient_hash,challenge,expires_at,state,provider_id)
      VALUES($1,$2,$3,$4,gen_random_uuid(),'visit','synthetic','hidden','hidden',now(),'accepted',$1::uuid::text)`,
      [id, clinic, doctor.id, patientId],
    );
    const { recordDelivery } = await import('../notifications/delivery.js');
    assert.ok(await recordDelivery('sms', id, 'failed'));
    const assign = async (practiceId = clinic) => {
      const page = await contactHistory(actor, { attemptId: id });
      await reviewDelivery(actor, {
        id,
        patientId,
        snapshot: page.items[0]!.snapshot,
        confirmed: true,
        decision: 'retry',
        due: page.today,
        assignment: { practiceId, primary: page.staff.find((m) => m.practiceId === practiceId)!.token },
      });
    };
    const scope = { practiceId: clinic, clinicianId: doctor.id };
    const queue = async () =>
      (
        (await (await send(desk, 'POST', '/front-desk/delivery', scope)).json()) as {
          items: { snapshot: string }[];
        }
      ).items;
    await assert.rejects(assign(elsewhere));
    await assign();
    const first = (await queue())[0]!;
    await allow(doctor, false, clinic);
    assert.equal((await send(desk, 'POST', '/front-desk/delivery', scope)).status, 404);
    await allow(doctor, true, clinic);
    assert.deepEqual(await queue(), []);
    await assign();
    assert.equal(
      (
        await send(desk, 'POST', '/front-desk/delivery/report', {
          ...scope,
          id,
          snapshot: first.snapshot,
          outcome: 'reached',
          confirmed: true,
        })
      ).status,
      409,
    );
    await staffSeats(clinic, 1, 'canceled');
    assert.equal((await send(desk, 'POST', '/front-desk/delivery', scope)).status, 402);
    assert.equal((await contactHistory(actor, { attemptId: id })).items[0]!.handoff?.active, null);
    await staffSeats(clinic, 1);
    await db.adminPool.query(
      'INSERT INTO public.practice_front_desk_policy(practice_id,require_two_factor) VALUES($1,true)',
      [clinic],
    );
    assert.deepEqual(await refusal(await send(desk, 'POST', '/front-desk/delivery', scope)), [
      403,
      'two_factor_required',
    ]);
    const unavailable = await contactHistory(actor, { attemptId: id });
    assert.equal(unavailable.items[0]?.handoff?.active, null);
    assert.ok(!unavailable.staff.some((m) => m.practiceId === clinic));
    await db.adminPool.query('UPDATE public.profiles SET two_factor_enabled=true WHERE user_id=$1', [
      desk.id,
    ]);
    assert.equal((await queue()).length, 1);
    const current = await contactHistory(actor, { attemptId: id });
    await reviewDelivery(actor, {
      id,
      patientId,
      snapshot: current.items[0]!.snapshot,
      decision: 'retry',
      due: current.today,
      confirmed: true,
    });
    assert.deepEqual(await queue(), []);
    await assign();
    const failed = (await queue())[0]!;
    assert.ok(await recordDelivery('sms', id, 'bounced'));
    assert.deepEqual(await queue(), []);
    assert.equal((await contactHistory(actor, { attemptId: id })).items[0]?.handoff, null);
    assert.equal(
      (await send(desk, 'POST', '/front-desk/delivery/report', {
        ...scope, id, snapshot: failed.snapshot, outcome: 'reached', confirmed: true,
      })).status,
      409,
    );
    await assign();
    const latest = (await queue())[0]!;
    await db.adminPool.query(
      "INSERT INTO public.consent_directives(physician_id,patient_id,directive,scope,effective_on) VALUES($1,$2,'withhold_records','Synthetic',public.clinic_today())",
      [doctor.id, patientId],
    );
    assert.deepEqual(await queue(), []);
    assert.equal(
      (
        await send(desk, 'POST', '/front-desk/delivery/report', {
          ...scope,
          id,
          snapshot: latest.snapshot,
          outcome: 'reached',
          confirmed: true,
        })
      ).status,
      409,
    );
  });
});
