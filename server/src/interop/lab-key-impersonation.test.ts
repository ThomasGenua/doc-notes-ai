import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { createHash, randomBytes, randomUUID } from 'node:crypto';

/**
 * Which physician a lab result gets filed under must come from WHICH key was
 * presented, never from a header the caller controls.
 *
 * Before this, POST /interop/hl7/oru authenticated a lab feed against one
 * deployment-wide LAB_INTERFACE_KEY, then took the acting physician straight
 * from an X-Physician-Id header, checked only for UUID shape — never looked
 * up. Anyone who knew that one shared key could file (or forge) lab results
 * into ANY physician's chart simply by naming a different physician_id. The
 * regression this suite exists to catch is exactly that: a valid key for
 * physician A, with X-Physician-Id spoofed to physician B, must still file
 * under A, not B.
 *
 * Requires a database with the lab_integration_keys table (migration 0007).
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

function hashLabKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

describe('lab integration key identity', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let db: typeof import('../db.js');

  const physicianA = randomUUID();
  const physicianB = randomUUID();
  const patientA = randomUUID();
  const patientB = randomUUID();
  const keyA = randomBytes(32).toString('base64url');
  const revokedKey = randomBytes(32).toString('base64url');

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';

    const { buildApp } = await import('../app.js');
    db = await import('../db.js');

    await db.withoutActor(async (tx) => {
      for (const [id, email] of [
        [physicianA, `lab-key-a-${physicianA}@test.local`],
        [physicianB, `lab-key-b-${physicianB}@test.local`],
      ]) {
        await tx.query(
          `INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())`,
          [id, email],
        );
      }
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name, date_of_birth)
         VALUES ($1, $2, 'Alpha', 'Patient', '2000-01-01')`,
        [patientA, physicianA],
      );
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name, date_of_birth)
         VALUES ($1, $2, 'Beta', 'Patient', '2000-01-01')`,
        [patientB, physicianB],
      );
      await tx.query(
        `INSERT INTO public.lab_integration_keys (physician_id, key_hash, label)
         VALUES ($1, $2, 'test key A')`,
        [physicianA, hashLabKey(keyA)],
      );
      await tx.query(
        `INSERT INTO public.lab_integration_keys (physician_id, key_hash, label, revoked_at)
         VALUES ($1, $2, 'revoked test key', now())`,
        [physicianA, hashLabKey(revokedKey)],
      );
    });

    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });

  after(async () => {
    await db?.withoutActor(async (tx) => {
      // patients has a retention trigger that refuses a hard DELETE unless
      // this is explicitly set — see clinic-day-safety.test.ts for the same
      // pattern.
      await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
      await tx.query(`DELETE FROM public.lab_integration_keys WHERE physician_id = ANY($1)`, [
        [physicianA, physicianB],
      ]);
      await tx.query(`DELETE FROM public.interop_messages WHERE physician_id = ANY($1)`, [
        [physicianA, physicianB],
      ]);
      await tx.query(`DELETE FROM public.lab_results WHERE physician_id = ANY($1)`, [
        [physicianA, physicianB],
      ]);
      await tx.query(`DELETE FROM public.patients WHERE id = ANY($1)`, [[patientA, patientB]]);
      await tx.query(`DELETE FROM public.users WHERE id = ANY($1)`, [[physicianA, physicianB]]);
    });
    if (api) await new Promise<void>((r) => api.close(() => r()));
    await db?.pool.end();
  });

  function oru(patientId: string, messageId: string): string {
    // CRLF is one of the three terminators parseHL7 accepts (CR, LF, CRLF);
    // keep it explicit so this fixture stays readable.
    return [
      `MSH|^~\\&|LAB|LAB|GPTDOC|CLINIC|20260101000000||ORU^R01|${messageId}|P|2.5`,
      `PID|||${patientId}^^^GPTDOC||Patient^Alpha||20000101|M`,
      `OBR|1||1|TESTCODE^Test Panel|||20260101`,
      `OBX|1|NM|TESTCODE^Test Panel|1|120|mg/dL|70-110|H|||F`,
    ].join('\r\n');
  }

  const submit = (payload: string, headers: Record<string, string> = {}) =>
    fetch(`${baseUrl}/interop/hl7/oru`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ payload }),
    });

  it('refuses a request with no lab key and no bearer token', async () => {
    const res = await submit(oru(patientA, `MSG-${randomUUID()}`));
    assert.equal(res.status, 401);
  });

  it('refuses an unknown key value', async () => {
    const res = await submit(oru(patientA, `MSG-${randomUUID()}`), {
      'X-Lab-Interface-Key': 'not-a-real-key',
    });
    assert.equal(res.status, 401);
  });

  it('refuses a revoked key', async () => {
    const res = await submit(oru(patientA, `MSG-${randomUUID()}`), {
      'X-Lab-Interface-Key': revokedKey,
    });
    assert.equal(res.status, 401);
  });

  it('files the result under the key\'s own physician when no identity header is sent', async () => {
    const controlId = `MSG-${randomUUID()}`;
    const res = await submit(oru(patientA, controlId), { 'X-Lab-Interface-Key': keyA });
    assert.equal(res.status, 200);

    const { rows } = await db.withoutActor((tx) =>
      tx.query<{ physician_id: string }>(
        `SELECT physician_id FROM public.lab_results WHERE patient_id = $1 AND test_name = 'Test Panel'`,
        [patientA],
      ),
    );
    assert.equal(rows[0]?.physician_id, physicianA);
  });

  it('a valid key for physician A cannot be redirected to physician B by spoofing X-Physician-Id', async () => {
    const controlId = `MSG-${randomUUID()}`;
    // patientA belongs to physicianA — if the spoofed header were honoured,
    // the server would look up patientA under physicianB and find nothing
    // (or, worse, some other design would let it act on physicianB's data
    // directly). Either way this must resolve as physician A, matching the
    // key that was actually presented, not the identity a client asserts.
    const res = await submit(oru(patientA, controlId), {
      'X-Lab-Interface-Key': keyA,
      'X-Physician-Id': physicianB,
    });
    assert.equal(res.status, 200);

    const { rows } = await db.withoutActor((tx) =>
      tx.query<{ physician_id: string }>(
        `SELECT physician_id FROM public.interop_messages WHERE control_id = $1`,
        [controlId],
      ),
    );
    assert.equal(
      rows[0]?.physician_id,
      physicianA,
      'the spoofed X-Physician-Id header must have no effect on whose chart this was filed under',
    );
  });

  it('a key cannot be used to reach a different physician\'s patient by naming their id', async () => {
    // patientB belongs to physicianB. Presenting physicianA's key must not
    // let the caller file results against physicianB's patient — the
    // explicit physician_id-scoped lookup in the route (independent of this
    // fix) already enforces this, and this test pins that it still holds now
    // that identity is resolved from the key rather than a header.
    const controlId = `MSG-${randomUUID()}`;
    const res = await submit(oru(patientB, controlId), { 'X-Lab-Interface-Key': keyA });
    assert.equal(res.status, 409, 'physician A\'s key must not resolve physician B\'s patient');
  });
  it('holds a name/DOB collision, requires an independently confirmed chart and files only once',async()=>{
    const twin=randomUUID(),control='AMB-'+randomUUID(),headers={'X-Lab-Interface-Key':keyA};
    await db.withoutActor(tx=>tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name,date_of_birth) VALUES ($1,$2,'Alpha','Patient','2000-01-01')",[twin,physicianA]));
    const label='Ambiguous '+control;
    const payload=oru('external-mrn',control).replace('^^^GPTDOC','^^^LAB').replaceAll('Test Panel',label);
    const results=await Promise.all([submit(payload,headers),submit(payload,headers)]);
    assert.deepEqual(results.map(r=>r.status).sort(),[200,202]);
    const item=await results[0]!.json() as {intakeId:string;held:boolean;matchedPatientId:string|null};
    assert.ok(item.held);assert.equal(item.matchedPatientId,null);
    const count=async()=>Number((await db.withoutActor(tx=>tx.query("SELECT count(*) AS n FROM public.lab_results WHERE physician_id=$1 AND test_name=$2",[physicianA,label]))).rows[0].n);
    assert.equal(await count(),0);
    const {heldLabAction}=await import('../clinical/connected/held-lab.js');
    const actor={userId:physicianA,email:'synthetic@example.test'},id=item.intakeId;
    await assert.rejects(heldLabAction({userId:physicianB,email:'other@example.test'},'read',{id}),{status:404});
    const picked=await heldLabAction(actor,'identify',{id,identifier:twin}) as {confirmation:string};
    const body={id,identifier:twin,patientId:twin,confirmation:picked.confirmation,confirmed:true};
    await assert.rejects(heldLabAction(actor,'file',{...body,patientId:patientA}),{status:409});
    await assert.rejects(heldLabAction(actor,'file',{...body,confirmed:false}),{status:400});assert.equal(await count(),0);
    await Promise.all([heldLabAction(actor,'file',body),heldLabAction(actor,'file',body)]);
    assert.equal(await count(),1);
    const stored=(await db.withoutActor(tx=>tx.query('SELECT patient_id,released_to_patient FROM public.lab_results WHERE notes LIKE $1',['HL7 '+control+';%']))).rows;
    assert.deepEqual(stored,[{patient_id:twin,released_to_patient:false}]);
    assert.equal((await submit(payload.replace('|120|','|121|'),headers)).status,409);
    // An independently supplied local chart ID may not override a conflicting card in the source.
    await db.withoutActor(tx=>tx.query("UPDATE public.patients SET health_card_number='1112223334' WHERE id=$1 AND physician_id=$2",[patientA,physicianA]));
    const cardControl='HC-'+randomUUID();
    const card=oru('1112223334',cardControl).replace('^^^GPTDOC','^^^ON^HC').replaceAll('Test Panel','Card '+cardControl);
    const heldCard=await submit(card,headers);assert.equal(heldCard.status,202);
    const cardId=(await heldCard.json() as {intakeId:string}).intakeId;
    await assert.rejects(heldLabAction(actor,'identify',{id:cardId,identifier:twin}),{status:409});
    const corrected=await heldLabAction(actor,'identify',{id:cardId,identifier:'111-222-3334'}) as {id:string};
    assert.equal(corrected.id,patientA);
  });
});
