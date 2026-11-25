import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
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
    const progress=async()=>((await (await post(provider,route+'list',scope)).json()) as {items:{state:string;scheduledAt:string}[]}).items[0]!;
    assert.equal((await post(quiet,route+'send',req)).status,404);
    assert.equal((await post(provider,route+'send',req)).status,200);assert.equal((await post(provider,route+'send',req)).status,200);
    const q=await (await post(staff,'/front-desk/followups',scopeDesk)).json() as {items:Json[]};const item=q.items.find((v:Json)=>v.id===id)!;
    assert.deepEqual(Object.keys(item).sort(),['fromDay','id','lastCallback','patientId','patientName','revision','state','throughDay']);
    const deskScope={...scopeDesk,requestId:id},callPath='/front-desk/followups/callback';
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
    const booking={...scopeDesk,patientId,scheduledAt:at('12:15'),durationMinutes:10,appointmentType:'follow-up',followup:{id,revision:0,mutationId:randomUUID()}};
    const simultaneous=await Promise.all([post(staff,'/front-desk/visits',booking),post(staff,'/front-desk/visits',{...booking,followup:{...booking.followup,mutationId:randomUUID()}})]);
    assert.deepEqual(simultaneous.map(r=>r.status).sort(),[201,409]);const v=((await simultaneous.find(r=>r.status===201)!.json()) as {visit:{id:string}}).visit;
    assert.equal((await progress()).state,'booked');assert.equal((await progress()).scheduledAt,at('12:15'));
    assert.equal((await post(staff,callPath,{...call,sequence:2,mutationId:randomUUID()})).status,409);
    assert.equal((await send(staff,'PATCH','/front-desk/visits/'+v.id,{practiceId,scheduledAt:at('12:30')})).status,200);
    assert.equal((await progress()).scheduledAt,at('12:30'));
    assert.equal((await send(staff,'PATCH','/front-desk/visits/'+v.id,{practiceId,status:'cancelled'})).status,200);assert.equal((await progress()).state,'rebook');
    await allow(provider,false);assert.equal((await post(staff,'/front-desk/followups',scopeDesk)).status,404);
    await allow(provider,true);const second={...booking,scheduledAt:at('12:45'),followup:{id,revision:1,mutationId:randomUUID()}};
    const again=await post(staff,'/front-desk/visits',second);assert.equal(again.status,201);
    const repeated=await post(staff,'/front-desk/visits',second);assert.deepEqual((await repeated.json()) as {visit:{id:string}},(await again.json()) as {visit:{id:string}});
    assert.equal((await progress()).scheduledAt,at('12:45'));assert.equal((await progress()).state,'booked');
    const mine=await (await post(provider,route+'mine',{booked:true})).json() as {items:{id:string;noteId:string}[]};
    assert.ok(mine.items.some(r=>r.id===id&&r.noteId===noteId));
    const peers=await (await post(quiet,route+'mine',{booked:true})).json() as {items:unknown[]};assert.deepEqual(peers.items,[]);
    await post(provider,route+'withdraw',{...scope,id,confirmed:true});assert.equal((await progress()).state,'withdrawn');
    const stillBooked=await db.adminPool.query("SELECT id FROM public.appointments WHERE patient_id=$1 AND status='scheduled'",[patientId]);assert.equal(stillBooked.rowCount,1);
    await allow(provider,false);await db.adminPool.query('DELETE FROM public.practice_staff_subscriptions WHERE practice_id=$1',[practiceId]);
  });
});
