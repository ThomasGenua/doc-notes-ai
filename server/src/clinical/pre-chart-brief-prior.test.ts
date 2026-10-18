import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

process.env.DATABASE_URL ??= 'postgres://gptdoc_api@localhost:5432/gptdoc';
process.env.JWT_SIGNING_KEY ??= 'test-signing-key-that-is-long-enough';
process.env.CORS_ORIGINS ??= 'http://localhost:5173';

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.DATABASE_ADMIN_URL);

/**
 * Choosing which earlier visit a pre-visit brief compares against.
 *
 * A brief with no prior encounter says "First visit". Naming another patient's
 * visit — from a picker that listed every patient's, or by hand — used to end
 * there: the visit was not read (correctly), and the brief then told the
 * clinician a returning patient had never been seen. The route now answers 400.
 *
 * Nothing here reaches the AI gateway: the refusals happen before it, and a
 * valid choice is stopped at the consent check, which the patient has not
 * granted.
 */
describe('pre-chart brief: the chosen comparison visit', { skip: !HAS_DB }, () => {
  let server: Server;
  let baseUrl = '';
  let db: typeof import('../db.js');
  let token = '';
  const physician = randomUUID();
  const ada = randomUUID();
  const ben = randomUUID();
  const adaNext = randomUUID();
  const adaOld = randomUUID();
  const benVisit = randomUUID();

  before(async () => {
    process.env.AI_GATEWAY_API_KEY ??= 'test-only-not-a-real-key';
    const { buildApp } = await import('../app.js');
    const { issueAccessToken } = await import('../auth/tokens.js');
    db = await import('../db.js');
    const email = `brief-prior-${physician}@test.local`;
    await db.withoutActor(async (tx) => {
      await tx.query(`INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())`, [physician, email]);
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name)
         VALUES ($1, $3, 'Ada', 'Okoye'), ($2, $3, 'Ben', 'Larsson')`,
        [ada, ben, physician],
      );
      await tx.query(
        `INSERT INTO public.appointments (id, physician_id, patient_id, patient_name, scheduled_at, status)
         VALUES ($1, $4, $5, 'Ada Okoye', now() + interval '1 day', 'scheduled'),
                ($2, $4, $5, 'Ada Okoye', now() - interval '30 days', 'scheduled'),
                ($3, $4, $6, 'Ben Larsson', now() - interval '3 days', 'scheduled')`,
        [adaNext, adaOld, benVisit, physician, ada, ben],
      );
    });
    token = await issueAccessToken({ userId: physician, email });
    server = createServer(buildApp());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  after(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    await db?.withoutActor(async (tx) => {
      await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
      await tx.query(`DELETE FROM public.appointments WHERE physician_id = $1`, [physician]);
      await tx.query(`DELETE FROM public.patients WHERE physician_id = $1`, [physician]);
      await tx.query(`DELETE FROM public.users WHERE id = $1`, [physician]);
    });
    await db?.pool.end();
    if (db?.adminPool !== db?.pool) await db?.adminPool.end();
  });

  const brief = (body: Record<string, unknown>) =>
    fetch(`${baseUrl}/clinical/pre-chart-brief`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it("refuses another patient's visit with a 400 that says so", async () => {
    const response = await brief({ appointmentId: adaNext, priorAppointmentId: benVisit });
    assert.equal(response.status, 400);
    const body = (await response.json()) as { error: string };
    assert.match(body.error, /not one of this patient's visits/);
  });

  it('refuses a visit that does not exist, and an id that is not one', async () => {
    assert.equal((await brief({ appointmentId: adaNext, priorAppointmentId: randomUUID() })).status, 400);
    assert.equal((await brief({ appointmentId: adaNext, priorAppointmentId: 'nope' })).status, 400);
    assert.equal((await brief({ appointmentId: adaNext, priorAppointmentId: '' })).status, 400);
  });

  it("lets the patient's own earlier visit through to the checks that follow", async () => {
    // Not 400: it is stopped later, at consent, which nobody has granted here.
    const response = await brief({ appointmentId: adaNext, priorAppointmentId: adaOld });
    assert.notEqual(response.status, 400);
  });

  it('is not asked for at all when no comparison visit was chosen', async () => {
    const response = await brief({ appointmentId: adaNext });
    assert.notEqual(response.status, 400);
  });

  it('still says an unknown appointment is not found before anything about the visit', async () => {
    const response = await brief({ appointmentId: randomUUID(), priorAppointmentId: benVisit });
    assert.equal(response.status, 404);
  });
  it('rechecks chart changes after generation and never stores an obsolete AI response',async()=>{
    const {consentKindForCurrentGateway}=await import('../ai/consent.js');
    await db.withoutActor(tx=>tx.query("INSERT INTO public.patient_ai_consent_events(physician_id,patient_id,recorded_by,action,consent_kind,notice_version,notice_text,gateway_host,boundary_acknowledged) VALUES($1,$2,$1,'granted',$3,'test','Synthetic consent','localhost',true)",[physician,ada,consentKindForCurrentGateway()]));
    const {gatewayUrl}=await import('../ai/boundary.js'),actual=globalThis.fetch;let calls=0,mutate=true;
    globalThis.fetch=async(input,init)=>{
      if(String(input)!==gatewayUrl())return actual(input,init);
      calls++;
      if(mutate)await db.withoutActor(tx=>tx.query("INSERT INTO public.portal_messages(id,patient_id,physician_id,sender_type,subject,content) VALUES($1,$2,$3,'patient','Synthetic change','Patient reports a new concern.')",[randomUUID(),ada,physician]));
      return new Response(JSON.stringify({choices:[{message:{content:'Synthetic brief for test only.'}}]}),{status:200,headers:{'Content-Type':'application/json'}});
    };
    try{
      assert.equal((await brief({appointmentId:adaNext,force:true})).status,409);assert.equal((await db.withoutActor(tx=>tx.query('SELECT appointment_id FROM public.appointment_briefs WHERE appointment_id=$1',[adaNext]))).rowCount,0);
      mutate=false;const generated=await brief({appointmentId:adaNext,force:true});assert.equal(generated.status,200,await generated.text());assert.equal(calls,2);
      assert.equal((await brief({appointmentId:adaNext})).status,200);assert.equal(calls,2,'cache validation does not call a model');
    }finally{globalThis.fetch=actual;}
  });
});
