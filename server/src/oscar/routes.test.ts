import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';

/**
 * Exercises the deterministic OSCAR adapter through the real HTTP routes and
 * a migrated database. No live OSCAR installation is contacted by this test.
 */
const HAS_OSCAR_DB = Boolean(
  process.env.DATABASE_URL
  && process.env.JWT_SIGNING_KEY
  && process.env.OSCAR_CREDENTIAL_ENCRYPTION_KEY
  && process.env.OSCAR_TEST_MODE_ENABLED === 'true',
);

describe('OSCAR organization integration routes', { skip: !HAS_OSCAR_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let db: typeof import('../db.js');
  let doctor: { id: string; email: string; token: string };
  let outsider: { id: string; email: string; token: string };
  let superadmin: { id: string; email: string; token: string };
  let practiceId = '';
  let outsidePracticeId = '';
  let integrationId = '';
  let outsideIntegrationId = '';
  let liveIntegrationId = '';
  let consultationId = '';
  let patientId = '';
  let noteId = '';
  let liveGateNoteId = '';
  let liveGatePatientId = '';
  let state = '';
  let requestToken = '';
  let appointmentSelectionToken = '';
  /** Synthetic rows created by the reconciliation tests, removed in `after`. */
  const seededNoteIds: string[] = [];
  const seededPatientIds: string[] = [];
  let ambiguousSyncId = '';
  let countSync = { syncId: '', noteId: '', patientId: '', consultationId: '' };
  let outsideSync = { syncId: '', noteId: '', patientId: '', consultationId: '' };

  before(async () => {
    process.env.NODE_ENV = 'test';
    process.env.OSCAR_LIVE_MODE_ENABLED = 'false';
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    const { issueAccessToken } = await import('../auth/tokens.js');

    // The unresolved-write counts live on the prepared Superadmin monitoring
    // route, which is written but not mounted in the shipped app.
    const { preparedPlatformAdminRoutes } = await import('../platform/routes.js');
    api = createServer(buildApp({
      testOnlyRoutes: preparedPlatformAdminRoutes,
    }));
    await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;

    const makeUser = async (label: string) => {
      const id = randomUUID();
      const email = `oscar-${label}-${id}@test.local`;
      await db.withoutActor((tx) => tx.query(
        `INSERT INTO public.users (id,email,email_confirmed_at) VALUES ($1,$2,now())`,
        [id, email],
      ));
      // Exercise the connector itself with an entitled synthetic account;
      // the subscription boundary remains enabled and is checked below.
      await db.withoutActor(tx => tx.query(
        `INSERT INTO public.gptdoc_subscriptions (user_id,plan_key,status,stripe_customer_id,stripe_subscription_id)
         VALUES ($1,'pro_monthly','active',$2,$3)`,
        [id, `cus_test_${id}`, `sub_test_${id}`],
      ));
      return { id, email, token: await issueAccessToken({ userId: id, email }) };
    };

    doctor = await makeUser('doctor');
    outsider = await makeUser('outsider');
    practiceId = randomUUID();
    outsidePracticeId = randomUUID();
    integrationId = randomUUID();
    outsideIntegrationId = randomUUID();
    liveIntegrationId = randomUUID();

    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.practices (id,name) VALUES ($1,'OSCAR Test Clinic'),($2,'Outside Clinic')`,
        [practiceId, outsidePracticeId],
      );
      await tx.query(
        `INSERT INTO public.practice_members (practice_id,user_id,role,is_active)
         VALUES ($1,$2,'provider',true),($3,$4,'provider',true)`,
        [practiceId, doctor.id, outsidePracticeId, outsider.id],
      );
      await tx.query(
        `INSERT INTO public.oscar_integrations
           (id,practice_id,display_name,base_url,time_zone,mode,status,capabilities)
         VALUES
           ($1,$2,'OSCAR Mock/Test A','https://test.invalid/oscar','America/Toronto','test','ready',$5::jsonb),
           ($3,$4,'OSCAR Mock/Test B','https://test.invalid/kaiemr','Europe/London','test','ready',$5::jsonb),
           ($6,$2,'OSCAR Existing Live','https://live.invalid/oscar','America/Toronto','live','ready',$7::jsonb)`,
        [integrationId, practiceId, outsideIntegrationId, outsidePracticeId, JSON.stringify({
          oauth: 'test_supported', provider: 'test_supported', schedule: 'test_supported',
          patient_exact: 'test_supported', patient_search: 'test_supported',
          note_writeback: 'test_supported', record_ux: 'unsupported',
        }), liveIntegrationId, JSON.stringify({
          oauth: 'unverified', provider: 'unverified', schedule: 'unverified',
          patient_exact: 'unverified', patient_search: 'unverified',
          note_writeback: 'unverified', record_ux: 'unverified',
        })],
      );
      await tx.query(
        `INSERT INTO public.oscar_provider_connections
           (integration_id,user_id,status,provider_reference,provider_display_name,
            access_token_ciphertext,access_token_secret_ciphertext)
         VALUES ($1,$2,'connected','unverified-provider','Unverified Provider','not-used','not-used')`,
        [liveIntegrationId, doctor.id],
      );
    });

    const adminId = randomUUID();
    const adminEmail = `oscar-superadmin-${adminId}@test.local`;
    await db.withoutActor((tx) => tx.query(
      `INSERT INTO public.users (id,email,email_confirmed_at,is_active,platform_role,user_metadata)
       VALUES ($1,$2,now(),true,'superadmin',$3::jsonb)`,
      [adminId, adminEmail, JSON.stringify({ full_name: 'Synthetic Operator' })],
    ));
    superadmin = { id: adminId, email: adminEmail, token: await issueAccessToken({ userId: adminId, email: adminEmail }) };
  });

  after(async () => {
    await db?.withoutActor(async (tx) => {
      await tx.query(`SELECT set_config('app.allow_destructive_purge','on',true)`);
      await tx.query(`DELETE FROM public.platform_audit_events WHERE actor_user_id = ANY($1) OR practice_id = ANY($2)`, [
        [doctor?.id, outsider?.id, superadmin?.id].filter(Boolean),
        [practiceId, outsidePracticeId].filter(Boolean),
      ]);
      await tx.query(`DELETE FROM public.oscar_integrations WHERE id = ANY($1)`, [[integrationId, outsideIntegrationId, liveIntegrationId].filter(Boolean)]);
      await tx.query(`DELETE FROM public.patient_notes WHERE id=ANY($1)`, [[noteId, liveGateNoteId, ...seededNoteIds].filter(Boolean)]);
      await tx.query(`DELETE FROM public.patients WHERE id=ANY($1)`, [[patientId, liveGatePatientId, ...seededPatientIds].filter(Boolean)]);
      await tx.query(`DELETE FROM public.practice_members WHERE practice_id = ANY($1)`, [[practiceId, outsidePracticeId].filter(Boolean)]);
      await tx.query(`DELETE FROM public.practices WHERE id = ANY($1)`, [[practiceId, outsidePracticeId].filter(Boolean)]);
      await tx.query(`DELETE FROM public.users WHERE id = ANY($1)`, [[doctor?.id, outsider?.id, superadmin?.id].filter(Boolean)]);
    });
    if (api) await new Promise<void>((resolve) => api.close(() => resolve()));
    await db?.pool.end();
    if (db?.adminPool !== db?.pool) await db?.adminPool.end();
  });

  const call = (token: string, path: string, init: RequestInit = {}) =>
    fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...(init.headers ?? {}),
      },
    });

  /**
   * A synthetic note whose write outcome is ambiguous, seeded directly because
   * no adapter call may be allowed to create one on demand. The idempotency key
   * matches what the send route derives, so the retry guard is exercised against
   * the real row rather than a lookalike.
   */
  const seedAmbiguousSync = async (
    owner: { id: string },
    ownerIntegrationId: string,
    ownerPracticeId: string,
    minutesAgo: number,
    notes: string,
  ) => {
    const seededPatientId = randomUUID();
    const seededNoteId = randomUUID();
    const linkId = randomUUID();
    const { rows: connections } = await db.adminPool.query<{ id: string }>(
      `SELECT id FROM public.oscar_provider_connections WHERE integration_id=$1 AND user_id=$2`,
      [ownerIntegrationId, owner.id],
    );
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.patients (id,physician_id,first_name,last_name)
         VALUES ($1,$2,'Synthetic','Ambiguous Write')`,
        [seededPatientId, owner.id],
      );
      await tx.query(
        `INSERT INTO public.patient_notes
           (id,physician_id,patient_id,patient_name,chief_complaint,notes,status)
         VALUES ($1,$2,$3,'Synthetic Ambiguous Write','Write verification',$4,'approved')`,
        [seededNoteId, owner.id, seededPatientId, notes],
      );
      await tx.query(
        `INSERT INTO public.oscar_consultation_links
           (id,physician_id,practice_id,integration_id,provider_connection_id,patient_id,note_id,
            demographic_reference_ciphertext,demographic_reference_hash)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'synthetic-reference-ciphertext',$8)`,
        [linkId, owner.id, ownerPracticeId, ownerIntegrationId, connections[0]!.id,
          seededPatientId, seededNoteId, `synthetic-hash-${linkId}`],
      );
    });
    const { rows: hashes } = await db.adminPool.query<{ content_hash: string }>(
      `SELECT content_hash FROM public.patient_notes WHERE id=$1`,
      [seededNoteId],
    );
    const syncId = randomUUID();
    await db.adminPool.query(
      `INSERT INTO public.oscar_note_syncs
         (id,consultation_link_id,note_id,integration_id,physician_id,status,idempotency_key,
          attempt_count,last_attempt_at,error_category,error_detail)
       VALUES ($1,$2,$3,$4,$5,'UNKNOWN',$6,1,now()-($7::int * interval '1 minute'),
               'stale_send_outcome','A previous send attempt did not record a confirmed outcome.')`,
      [syncId, linkId, seededNoteId, ownerIntegrationId, owner.id,
        createHash('sha256').update(`${ownerIntegrationId}:${seededNoteId}:${hashes[0]!.content_hash}`).digest('hex'),
        minutesAgo],
    );
    seededNoteIds.push(seededNoteId);
    seededPatientIds.push(seededPatientId);
    return { syncId, noteId: seededNoteId, patientId: seededPatientId, consultationId: linkId };
  };

  it('requires authentication when the test adapter is mounted', async () => {
    assert.equal((await fetch(`${baseUrl}/oscar/integrations`)).status, 401);
  });

  it('requires an active subscription even for the test adapter', async () => {
    await db.adminPool.query(`UPDATE public.gptdoc_subscriptions SET status='canceled' WHERE user_id=$1`, [doctor.id]);
    try { assert.equal((await call(doctor.token, '/oscar/integrations')).status, 402); }
    finally { await db.adminPool.query(`UPDATE public.gptdoc_subscriptions SET status='active' WHERE user_id=$1`, [doctor.id]); }
  });

  it('exposes only integrations belonging to the caller organization', async () => {
    const doctorResponse = await call(doctor.token, '/oscar/integrations');
    assert.equal(doctorResponse.status, 200);
    const doctorBody = await doctorResponse.json() as {
      integrations: Array<{ id: string; capabilities: Record<string, string> }>;
      liveModeEnabled: boolean;
    };
    assert.equal(doctorBody.liveModeEnabled, false);
    assert.deepEqual(doctorBody.integrations.map((row) => row.id), [liveIntegrationId, integrationId]);
    assert.equal(doctorBody.integrations[0]?.capabilities.schedule, 'unverified');

    const outsiderResponse = await call(outsider.token, '/oscar/integrations');
    assert.equal(outsiderResponse.status, 200);
    const outsiderBody = await outsiderResponse.json() as { integrations: Array<{ id: string }> };
    assert.deepEqual(outsiderBody.integrations.map((row) => row.id), [outsideIntegrationId]);

    const guessedTable = await call(doctor.token, '/data/oscar_integrations');
    assert.equal(guessedTable.status, 403, 'the generic data API must not expose integration metadata');
  });

  it('blocks every live OSCAR access path while qualification is disabled', async () => {
    const initiate = await call(doctor.token, `/oscar/integrations/${liveIntegrationId}/oauth/initiate`, {
      method: 'POST', body: '{}',
    });
    assert.equal(initiate.status, 503);
    assert.equal((await initiate.json() as { code: string }).code, 'live_mode_disabled');

    const schedule = await call(doctor.token, `/oscar/integrations/${liveIntegrationId}/schedule?date=2026-09-14`);
    assert.equal(schedule.status, 503);
    assert.equal((await schedule.json() as { code: string }).code, 'live_mode_disabled');

    const patientSearch = await call(doctor.token, `/oscar/integrations/${liveIntegrationId}/patients/search?q=Test`);
    assert.equal(patientSearch.status, 503);
    assert.equal((await patientSearch.json() as { code: string }).code, 'live_mode_disabled');

    const patientExact = await call(doctor.token, `/oscar/integrations/${liveIntegrationId}/patients/test-demographic-001`);
    assert.equal(patientExact.status, 503);
    assert.equal((await patientExact.json() as { code: string }).code, 'live_mode_disabled');

    const connectionTest = await call(doctor.token, `/oscar/integrations/${liveIntegrationId}/connection-test`, {
      method: 'POST', body: '{}',
    });
    assert.equal(connectionTest.status, 503);
    assert.equal((await connectionTest.json() as { code: string }).code, 'live_mode_disabled');

    const consultation = await call(doctor.token, `/oscar/integrations/${liveIntegrationId}/consultations`, {
      method: 'POST', body: '{}',
    });
    assert.equal(consultation.status, 503);
    assert.equal((await consultation.json() as { code: string }).code, 'live_mode_disabled');

    const oauthState = randomUUID();
    const requestToken = randomUUID();
    const hash = (value: string) => createHash('sha256').update(value).digest('hex');
    await db.adminPool.query(
      `INSERT INTO public.oscar_oauth_transactions
         (integration_id,user_id,state_hash,request_token_hash,request_token_secret_ciphertext,expires_at)
       VALUES ($1,$2,$3,$4,'not-used',now()+interval '10 minutes')`,
      [liveIntegrationId, doctor.id, hash(oauthState), hash(requestToken)],
    );
    const callback = await call(doctor.token, '/oscar/oauth/callback', {
      method: 'POST',
      body: JSON.stringify({ state: oauthState, oauthToken: requestToken, oauthVerifier: 'not-used' }),
    });
    assert.equal(callback.status, 503);
    assert.equal((await callback.json() as { code: string }).code, 'live_mode_disabled');

    liveGatePatientId = randomUUID();
    liveGateNoteId = randomUUID();
    await db.adminPool.query(
      `INSERT INTO public.patients (id,physician_id,first_name,last_name)
       VALUES ($1,$2,'Synthetic','Gate Test')`,
      [liveGatePatientId, doctor.id],
    );
    await db.adminPool.query(
      `INSERT INTO public.patient_notes
         (id,physician_id,patient_id,patient_name,chief_complaint,notes,status)
       VALUES ($1,$2,$3,'Synthetic Gate Test','Qualification gate','No clinical data','draft')`,
      [liveGateNoteId, doctor.id, liveGatePatientId],
    );
    const { rows: connectionRows } = await db.adminPool.query<{ id: string }>(
      `SELECT id FROM public.oscar_provider_connections WHERE integration_id=$1 AND user_id=$2`,
      [liveIntegrationId, doctor.id],
    );
    await db.adminPool.query(
      `INSERT INTO public.oscar_consultation_links
         (physician_id,practice_id,integration_id,provider_connection_id,patient_id,note_id,
          demographic_reference_ciphertext,demographic_reference_hash)
       VALUES ($1,$2,$3,$4,$5,$6,'synthetic-reference-ciphertext','synthetic-reference-hash')`,
      [doctor.id, practiceId, liveIntegrationId, connectionRows[0]!.id, liveGatePatientId, liveGateNoteId],
    );
    const noteSend = await call(doctor.token, `/oscar/notes/${liveGateNoteId}/send`, {
      method: 'POST', body: '{}',
    });
    assert.equal(noteSend.status, 503);
    assert.equal((await noteSend.json() as { code: string }).code, 'live_mode_disabled');
  });

  it('binds the one-time OAuth transaction to the provider and verifies the test identity', async () => {
    const initiated = await call(doctor.token, `/oscar/integrations/${integrationId}/oauth/initiate`, {
      method: 'POST',
      body: '{}',
    });
    assert.equal(initiated.status, 200);
    const initiatedBody = await initiated.json() as { authorizationUrl: string; mode: string };
    assert.equal(initiatedBody.mode, 'test');
    const authorizationUrl = new URL(initiatedBody.authorizationUrl);
    state = authorizationUrl.searchParams.get('state') ?? '';
    requestToken = authorizationUrl.searchParams.get('oauth_token') ?? '';
    assert.ok(state);
    assert.ok(requestToken);

    const callbackBody = JSON.stringify({
      state,
      oauthToken: requestToken,
      oauthVerifier: 'mock-test-verifier',
    });
    const completed = await call(doctor.token, '/oscar/oauth/callback', { method: 'POST', body: callbackBody });
    assert.equal(completed.status, 200);
    assert.deepEqual(await completed.json(), {
      connected: true,
      provider: { displayName: 'Dr. Test Provider' },
      mode: 'test',
      integrationId,
    });

    const replay = await call(doctor.token, '/oscar/oauth/callback', { method: 'POST', body: callbackBody });
    assert.equal(replay.status, 400, 'an OAuth verifier transaction must be one-time');
  });

  it('passes a non-destructive provider connection test and reports capabilities', async () => {
    const response = await call(doctor.token, `/oscar/integrations/${integrationId}/connection-test`, {
      method: 'POST', body: '{}',
    });
    assert.equal(response.status, 200);
    const body = await response.json() as {
      status: string; provider: { displayName: string }; capabilities: Record<string, string>;
    };
    assert.equal(body.status, 'passed');
    assert.equal(body.provider.displayName, 'Dr. Test Provider');
    assert.equal(body.capabilities.provider, 'test_supported');
  });

  it('keeps two organizations, installations, and provider authorizations separate', async () => {
    const initiated = await call(outsider.token, `/oscar/integrations/${outsideIntegrationId}/oauth/initiate`, {
      method: 'POST', body: '{}',
    });
    assert.equal(initiated.status, 200);
    const initiatedBody = await initiated.json() as { authorizationUrl: string };
    const authorization = new URL(initiatedBody.authorizationUrl);
    const completed = await call(outsider.token, '/oscar/oauth/callback', {
      method: 'POST',
      body: JSON.stringify({
        state: authorization.searchParams.get('state'),
        oauthToken: authorization.searchParams.get('oauth_token'),
        oauthVerifier: 'mock-test-verifier',
      }),
    });
    assert.equal(completed.status, 200);

    const doctorList = await call(doctor.token, '/oscar/integrations');
    const doctorBody = await doctorList.json() as { integrations: Array<{ id: string }> };
    assert.deepEqual(doctorBody.integrations.map((row) => row.id), [liveIntegrationId, integrationId]);
    const outsiderList = await call(outsider.token, '/oscar/integrations');
    const outsiderBody = await outsiderList.json() as { integrations: Array<{ id: string }> };
    assert.deepEqual(outsiderBody.integrations.map((row) => row.id), [outsideIntegrationId]);

    assert.equal((await call(doctor.token, `/oscar/integrations/${outsideIntegrationId}/schedule?date=2026-09-14`)).status, 404);
    assert.equal((await call(outsider.token, `/oscar/integrations/${integrationId}/schedule?date=2026-09-14`)).status, 404);
  });

  it('serves the test schedule to the connected provider and not another tenant', async () => {
    const schedule = await call(doctor.token, `/oscar/integrations/${integrationId}/schedule?date=2026-09-14`);
    assert.equal(schedule.status, 200);
    const body = await schedule.json() as {
      mode: string;
      appointments: Array<{
        reference: string; demographicReference: string; patientLabel: string;
        selectionToken: string; timeZone: string;
      }>;
    };
    assert.equal(body.mode, 'test');
    assert.equal(body.appointments[0]?.reference, 'test-appointment-2026-09-14-1');
    assert.equal(body.appointments[0]?.timeZone, 'America/Toronto');
    appointmentSelectionToken = body.appointments[0]?.selectionToken ?? '';
    assert.ok(appointmentSelectionToken);

    const outsiderSchedule = await call(outsider.token, `/oscar/integrations/${integrationId}/schedule?date=2026-09-14`);
    assert.equal(outsiderSchedule.status, 404);
    assert.equal((await call(doctor.token, `/oscar/integrations/${integrationId}/schedule?date=2026-02-30`)).status, 400);

    const noMatch = await call(doctor.token, `/oscar/integrations/${integrationId}/patients/search?q=Nobody`);
    assert.equal(noMatch.status, 200);
    assert.deepEqual(await noMatch.json(), { patients: [], mode: 'test' });
  });

  it('creates a minimal linked consultation without storing OSCAR references in plaintext', async () => {
    const tampered = `${appointmentSelectionToken.slice(0, -1)}${appointmentSelectionToken.endsWith('x') ? 'y' : 'x'}`;
    const refusedTampering = await call(doctor.token, `/oscar/integrations/${integrationId}/consultations`, {
      method: 'POST', body: JSON.stringify({ appointmentSelectionToken: tampered }),
    });
    assert.equal(refusedTampering.status, 400);

    const refusedTenantSwap = await call(outsider.token, `/oscar/integrations/${integrationId}/consultations`, {
      method: 'POST', body: JSON.stringify({ appointmentSelectionToken }),
    });
    assert.equal(refusedTenantSwap.status, 404);

    const created = await call(doctor.token, `/oscar/integrations/${integrationId}/consultations`, {
      method: 'POST',
      body: JSON.stringify({ appointmentSelectionToken }),
    });
    assert.equal(created.status, 201);
    const body = await created.json() as {
      consultation: { id: string; patient_id: string };
      localPatient: { id: string; firstName: string; lastName: string };
    };
    consultationId = body.consultation.id;
    patientId = body.localPatient.id;
    assert.equal(body.localPatient.firstName, 'Designated Test');
    assert.equal(body.localPatient.lastName, 'Patient');

    const duplicate = await call(doctor.token, `/oscar/integrations/${integrationId}/consultations`, {
      method: 'POST', body: JSON.stringify({ appointmentSelectionToken }),
    });
    assert.equal(duplicate.status, 200);
    assert.equal((await duplicate.json() as { duplicatePrevented: boolean }).duplicatePrevented, true);

    const { rows } = await db.adminPool.query<{
      demographic_reference_ciphertext: string;
      demographic_reference_hash: string;
      appointment_reference_ciphertext: string;
      appointment_reference_hash: string;
    }>(
      `SELECT demographic_reference_ciphertext,demographic_reference_hash,
              appointment_reference_ciphertext,appointment_reference_hash
         FROM public.oscar_consultation_links WHERE id=$1`,
      [consultationId],
    );
    assert.notEqual(rows[0]?.demographic_reference_ciphertext, 'test-demographic-001');
    assert.notEqual(rows[0]?.demographic_reference_hash, 'test-demographic-001');
    assert.notEqual(rows[0]?.appointment_reference_ciphertext, 'test-appointment-2026-09-14-1');
    assert.notEqual(rows[0]?.appointment_reference_hash, 'test-appointment-2026-09-14-1');
  });

  it('refuses a draft, atomically claims one send, and makes retries idempotent', async () => {
    noteId = randomUUID();
    await db.withoutActor((tx) => tx.query(
      `INSERT INTO public.patient_notes
         (id,physician_id,patient_id,patient_name,chief_complaint,notes,status)
       VALUES ($1,$2,$3,'Designated Test Patient','Integration verification',
               'Test-adapter note. No live OSCAR transmission.','draft')`,
      [noteId, doctor.id, patientId],
    ));

    const attached = await call(doctor.token, `/oscar/consultations/${consultationId}/attach-note`, {
      method: 'POST',
      body: JSON.stringify({ noteId }),
    });
    assert.equal(attached.status, 200);

    const outsiderSync = await call(outsider.token, `/oscar/notes/${noteId}/sync`);
    assert.equal(outsiderSync.status, 200);
    assert.deepEqual(await outsiderSync.json(), { linked: false, sync: null });
    const outsiderSend = await call(outsider.token, `/oscar/notes/${noteId}/send`, {
      method: 'POST',
      body: JSON.stringify({ consultationId }),
    });
    assert.equal(outsiderSend.status, 404);

    const refusedDraft = await call(doctor.token, `/oscar/notes/${noteId}/send`, {
      method: 'POST',
      body: JSON.stringify({ consultationId }),
    });
    assert.equal(refusedDraft.status, 409);
    const refusedBody = await refusedDraft.json() as { code?: string };
    assert.equal(refusedBody.code, 'note_not_finalized');

    await db.withoutActor((tx) => tx.query(
      `UPDATE public.patient_notes SET status='approved' WHERE id=$1`,
      [noteId],
    ));

    const send = () => call(doctor.token, `/oscar/notes/${noteId}/send`, {
      method: 'POST', body: JSON.stringify({ consultationId }),
    });
    const concurrent = await Promise.all(Array.from({ length: 8 }, send));
    const concurrentBodies = await Promise.all(concurrent.map((response) => response.json() as Promise<{
      status?: string; duplicatePrevented?: boolean; code?: string;
    }>));
    assert.equal(concurrent.filter((response) => response.status === 200).length >= 1, true);
    assert.equal(concurrentBodies.filter((body) => body.duplicatePrevented === false).length, 1);
    concurrentBodies.forEach((body, index) => {
      const status = concurrent[index]!.status;
      if (status === 200) assert.equal(body.status, 'SENT');
      else {
        assert.equal(status, 409);
        assert.equal(body.code, 'sync_in_progress');
      }
    });

    const retry = await call(doctor.token, `/oscar/notes/${noteId}/send`, {
      method: 'POST',
      body: JSON.stringify({ consultationId }),
    });
    assert.equal(retry.status, 200);
    assert.deepEqual(await retry.json(), { status: 'SENT', duplicatePrevented: true });

    const { rows } = await db.adminPool.query<{ status: string; attempt_count: number }>(
      `SELECT status,attempt_count FROM public.oscar_note_syncs WHERE note_id=$1`,
      [noteId],
    );
    assert.deepEqual(rows[0], { status: 'SENT', attempt_count: 1 });

    const sync = (await db.adminPool.query('SELECT id FROM public.oscar_note_syncs WHERE note_id=$1',[noteId])).rows[0];
    const receipt = await call(doctor.token, `/oscar/syncs/${sync.id}/mock-receipt`);
    assert.equal(receipt.status,200);
    assert.match((await receipt.json() as {receipt:{reference:string}}).receipt.reference,/^mock-note-/);
    assert.equal((await call(outsider.token,`/oscar/syncs/${sync.id}/mock-receipt`)).status,404);
    assert.equal((await db.adminPool.query('SELECT count(*)::int AS n FROM private.oscar_mock_chart_receipts WHERE integration_id=$1',[integrationId])).rows[0].n,1);
    await db.adminPool.query(
      `UPDATE public.oscar_note_syncs
          SET status='SENDING',last_attempt_at=now()-interval '3 minutes'
        WHERE note_id=$1`,
      [noteId],
    );
    const staleRetry = await send();
    assert.equal(staleRetry.status, 409);
    assert.equal((await staleRetry.json() as { code: string }).code, 'sync_outcome_unknown');
    const { rows: staleRows } = await db.adminPool.query<{
      status: string; attempt_count: number; error_category: string;
    }>(
      `SELECT status,attempt_count,error_category FROM public.oscar_note_syncs WHERE note_id=$1`,
      [noteId],
    );
    assert.deepEqual(staleRows[0], {
      status: 'UNKNOWN',
      attempt_count: 1,
      error_category: 'stale_send_outcome',
    });
  });

  it('lists ambiguous writes for their owner and never for another practice', async () => {
    const { rows: stale } = await db.adminPool.query<{ id: string }>(
      `SELECT id FROM public.oscar_note_syncs WHERE note_id=$1`,
      [noteId],
    );
    ambiguousSyncId = stale[0]!.id;
    // A second, older UNKNOWN write for this doctor: it stays unresolved after
    // the reconciliation test and is what the operational count reports.
    countSync = await seedAmbiguousSync(doctor, integrationId, practiceId, 180,
      'Synthetic note for the unresolved-write count. No live OSCAR transmission.');
    outsideSync = await seedAmbiguousSync(outsider, outsideIntegrationId, outsidePracticeId, 30,
      'Synthetic note for another practice. No live OSCAR transmission.');

    const mine = await call(doctor.token, '/oscar/syncs/unresolved');
    assert.equal(mine.status, 200);
    const mineBody = await mine.json() as {
      liveModeEnabled: boolean;
      syncs: Array<{
        id: string; noteId: string; patientId: string; attemptCount: number;
        errorCategory: string; patientLabel: string; consultationId: string;
        integrationId: string;
      }>;
    };
    assert.equal(mineBody.liveModeEnabled, false);
    const ids = mineBody.syncs.map((row) => row.id);
    assert.equal(ids.includes(ambiguousSyncId), true, 'the caller\'s ambiguous write is listed');
    assert.equal(ids.includes(countSync.syncId), true);
    assert.equal(ids.includes(outsideSync.syncId), false, 'another practice\'s ambiguous write is not listed');
    assert.equal(ids[0], countSync.syncId, 'oldest attempt first');
    const listed = mineBody.syncs.find((row) => row.id === ambiguousSyncId);
    assert.equal(listed?.noteId, noteId);
    assert.equal(listed?.attemptCount, 1);
    assert.equal(listed?.errorCategory, 'stale_send_outcome');
    assert.equal(listed?.integrationId, integrationId);
    assert.ok(listed?.patientLabel.length, 'the operator can tell which chart needs checking');
    assert.equal(JSON.stringify(mineBody).includes('Test-adapter note'), false, 'no note body is returned');

    const theirs = await call(outsider.token, '/oscar/syncs/unresolved');
    assert.equal(theirs.status, 200);
    const theirIds = ((await theirs.json()) as { syncs: Array<{ id: string }> }).syncs.map((row) => row.id);
    assert.deepEqual(theirIds, [outsideSync.syncId]);
  });

  it('distinguishes an older acknowledgement from a destination receipt and records an independent chart check', async () => {
    const seeded = await seedAmbiguousSync(doctor,integrationId,practiceId,4,'Historical synthetic filing');
    await db.adminPool.query("UPDATE public.oscar_note_syncs SET status='SENT' WHERE id=$1",[seeded.syncId]);
    const missing = await call(doctor.token,`/oscar/syncs/${seeded.syncId}/mock-receipt`);
    assert.deepEqual(await missing.json(),{receipt:null});
    const verified = await call(doctor.token,`/oscar/syncs/${seeded.syncId}/reconcile`,{
      method:'POST',body:JSON.stringify({resolution:'not_sent',note:'Independent mock destination check showed no receipt.'}),
    });
    assert.equal(verified.status,200);
    assert.equal((await verified.json() as {sync:{status:string}}).sync.status,'SENT');
    const after = (await db.adminPool.query('SELECT status,resolution,attempt_count FROM public.oscar_note_syncs WHERE id=$1',[seeded.syncId])).rows[0];
    assert.deepEqual(after,{status:'SENT',resolution:'not_sent',attempt_count:1});
  });

  it('refuses a reconciliation with no operator note', async () => {
    const post = (body: Record<string, unknown>) => call(doctor.token, `/oscar/syncs/${ambiguousSyncId}/reconcile`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
    assert.equal((await post({ resolution: 'sent' })).status, 400);
    assert.equal((await post({ resolution: 'sent', note: '   ' })).status, 400);
    assert.equal((await post({ resolution: 'sent', note: 'x'.repeat(501) })).status, 400);
    assert.equal((await post({ note: 'Checked the chart.' })).status, 400);
    assert.equal((await post({ resolution: 'maybe', note: 'Checked the chart.' })).status, 400);

    const { rows } = await db.adminPool.query<{ reconciled_at: Date | null }>(
      `SELECT reconciled_at FROM public.oscar_note_syncs WHERE id=$1`,
      [ambiguousSyncId],
    );
    assert.equal(rows[0]?.reconciled_at, null, 'a refused request writes nothing');
  });

  it('records who resolved an ambiguous write and removes it from the unresolved list', async () => {
    const reconciliationNote = 'Checked OSCAR chart: note present exactly once.';
    const response = await call(doctor.token, `/oscar/syncs/${ambiguousSyncId}/reconcile`, {
      method: 'POST',
      body: JSON.stringify({ resolution: 'sent', note: reconciliationNote }),
    });
    assert.equal(response.status, 200);
    const body = await response.json() as { sync: Record<string, unknown> };
    assert.equal(body.sync.id, ambiguousSyncId);
    assert.equal(body.sync.noteId, noteId);
    assert.equal(body.sync.integrationId, integrationId);
    assert.equal(body.sync.status, 'UNKNOWN');
    assert.equal(body.sync.resolution, 'sent');
    assert.ok(typeof body.sync.reconciledAt === 'string');

    const { rows } = await db.adminPool.query<{
      status: string; resolution: string; reconciled_by: string;
      reconciliation_note: string; reconciled_at: Date | null; attempt_count: number;
    }>(
      `SELECT status,resolution,reconciled_by,reconciliation_note,reconciled_at,attempt_count
         FROM public.oscar_note_syncs WHERE id=$1`,
      [ambiguousSyncId],
    );
    assert.equal(rows[0]?.status, 'UNKNOWN', 'reconciliation never clears the retry guard');
    assert.equal(rows[0]?.resolution, 'sent');
    assert.equal(rows[0]?.reconciled_by, doctor.id);
    assert.equal(rows[0]?.reconciliation_note, reconciliationNote);
    assert.ok(rows[0]?.reconciled_at instanceof Date);
    assert.equal(rows[0]?.attempt_count, 1, 'reconciliation is not a send attempt');

    const after = await call(doctor.token, '/oscar/syncs/unresolved');
    const afterIds = ((await after.json()) as { syncs: Array<{ id: string }> }).syncs.map((row) => row.id);
    assert.equal(afterIds.includes(ambiguousSyncId), false, 'a reconciled row leaves the queue');
    assert.equal(afterIds.includes(countSync.syncId), true, 'other unresolved rows stay in it');

    const { rows: audit } = await db.adminPool.query<{ detail: Record<string, unknown> }>(
      `SELECT detail FROM public.platform_audit_events
        WHERE event_type='OSCAR_NOTE_SYNC_RECONCILED' AND target_id=$1`,
      [ambiguousSyncId],
    );
    assert.equal(audit.length, 1, 'the reconciliation is audited once');
    assert.deepEqual(audit[0]?.detail, { resolution: 'sent' });
    assert.equal(JSON.stringify(audit[0]?.detail).includes('Checked OSCAR chart'), false, 'operator prose stays out of the audit detail');

    const again = await call(doctor.token, `/oscar/syncs/${ambiguousSyncId}/reconcile`, {
      method: 'POST',
      body: JSON.stringify({ resolution: 'duplicate', note: 'Second look.' }),
    });
    assert.equal(again.status, 409);
    assert.equal((await again.json() as { code: string }).code, 'sync_already_reconciled');
  });

  it('still refuses automatic retry for a reconciled not_sent write', async () => {
    const reconciled = await call(outsider.token, `/oscar/syncs/${outsideSync.syncId}/reconcile`, {
      method: 'POST',
      body: JSON.stringify({ resolution: 'not_sent', note: 'Checked chart: note absent. Filing outside GPTDoc.' }),
    });
    assert.equal(reconciled.status, 200);

    const retry = await call(outsider.token, `/oscar/notes/${outsideSync.noteId}/send`, {
      method: 'POST',
      body: '{}',
    });
    assert.equal(retry.status, 409, 'not_sent does not make the row resendable');
    assert.equal((await retry.json() as { code: string }).code, 'sync_outcome_unknown');

    const { rows } = await db.adminPool.query<{
      status: string; resolution: string; attempt_count: number; reconciled_at: Date | null;
    }>(
      `SELECT status,resolution,attempt_count,reconciled_at FROM public.oscar_note_syncs WHERE id=$1`,
      [outsideSync.syncId],
    );
    assert.deepEqual({
      status: rows[0]?.status,
      resolution: rows[0]?.resolution,
      attempt_count: rows[0]?.attempt_count,
      reconciled: rows[0]?.reconciled_at !== null,
    }, { status: 'UNKNOWN', resolution: 'not_sent', attempt_count: 1, reconciled: true });
  });

  it('reports outstanding ambiguous writes to a Superadmin without exposing their content', async () => {
    const response = await call(superadmin.token, '/admin/integrations');
    assert.equal(response.status, 200);
    const text = await response.text();
    assert.doesNotMatch(text, /Test-adapter note|Synthetic note for the unresolved|Checked chart/);
    const body = JSON.parse(text) as {
      integrations: Array<{
        id: string;
        unresolvedUnknown: number;
        oldestUnresolvedUnknownHours: number | null;
        failed_note_writes: number;
      }>;
    };
    const mine = body.integrations.find((row) => row.id === integrationId);
    assert.equal(mine?.unresolvedUnknown, 1, 'the reconciled row is not counted as outstanding');
    assert.ok((mine?.oldestUnresolvedUnknownHours ?? 0) > 2.8, 'the oldest outstanding write is about three hours old');
    assert.ok((mine?.oldestUnresolvedUnknownHours ?? 0) < 3.2);

    const theirs = body.integrations.find((row) => row.id === outsideIntegrationId);
    assert.equal(theirs?.unresolvedUnknown, 0);
    assert.equal(theirs?.oldestUnresolvedUnknownHours, null, 'a practice with nothing outstanding reports no age');
  });

  it('degrades on timeout without deleting a valid provider authorization and recovers after a passing test', async () => {
    const timedOut = await call(doctor.token, `/oscar/integrations/${integrationId}/connection-test`, {
      method: 'POST', body: JSON.stringify({ simulate: 'timeout' }),
    });
    assert.equal(timedOut.status, 504);
    assert.equal((await timedOut.json() as { code: string }).code, 'timeout');

    const { rows } = await db.adminPool.query<{
      integration_status: string;
      connection_status: string;
      has_access_token: boolean;
      last_connection_test_status: string;
    }>(
      `SELECT i.status AS integration_status,c.status AS connection_status,
              (c.access_token_ciphertext IS NOT NULL) AS has_access_token,
              i.last_connection_test_status
         FROM public.oscar_integrations i
         JOIN public.oscar_provider_connections c ON c.integration_id=i.id
        WHERE i.id=$1 AND c.user_id=$2`,
      [integrationId, doctor.id],
    );
    assert.deepEqual(rows[0], {
      integration_status: 'degraded',
      connection_status: 'connected',
      has_access_token: true,
      last_connection_test_status: 'failed',
    });

    const recovered = await call(doctor.token, `/oscar/integrations/${integrationId}/connection-test`, {
      method: 'POST', body: '{}',
    });
    assert.equal(recovered.status, 200);
    assert.equal((await recovered.json() as { status: string }).status, 'passed');
  });

  it('detects invalid authorization, clears tokens, and supports explicit reconnection', async () => {
    const failed = await call(doctor.token, `/oscar/integrations/${integrationId}/connection-test`, {
      method: 'POST', body: JSON.stringify({ simulate: 'authentication_failure' }),
    });
    assert.equal(failed.status, 409);
    assert.equal((await failed.json() as { code: string }).code, 'authentication_failure');

    const { rows } = await db.adminPool.query<{
      status: string; access_token_ciphertext: string | null; access_token_secret_ciphertext: string | null;
    }>(
      `SELECT status,access_token_ciphertext,access_token_secret_ciphertext
         FROM public.oscar_provider_connections WHERE integration_id=$1 AND user_id=$2`,
      [integrationId, doctor.id],
    );
    assert.deepEqual(rows[0], {
      status: 'requires_reauth',
      access_token_ciphertext: null,
      access_token_secret_ciphertext: null,
    });
    assert.equal((await call(doctor.token, `/oscar/integrations/${integrationId}/schedule?date=2026-09-14`)).status, 404);

    const initiated = await call(doctor.token, `/oscar/integrations/${integrationId}/oauth/initiate`, {
      method: 'POST', body: '{}',
    });
    assert.equal(initiated.status, 200);
    const authorization = new URL((await initiated.json() as { authorizationUrl: string }).authorizationUrl);
    const completed = await call(doctor.token, '/oscar/oauth/callback', {
      method: 'POST',
      body: JSON.stringify({
        state: authorization.searchParams.get('state'),
        oauthToken: authorization.searchParams.get('oauth_token'),
        oauthVerifier: 'mock-test-verifier',
      }),
    });
    assert.equal(completed.status, 200);
    assert.equal((await call(doctor.token, `/oscar/integrations/${integrationId}/connection-test`, {
      method: 'POST', body: '{}',
    })).status, 200);
  });

  it('revokes only the caller provider token on disconnect', async () => {
    const disconnected = await call(doctor.token, `/oscar/integrations/${integrationId}/disconnect`, {
      method: 'POST',
      body: '{}',
    });
    assert.equal(disconnected.status, 204);

    const { rows } = await db.adminPool.query<{
      status: string;
      access_token_ciphertext: string | null;
      access_token_secret_ciphertext: string | null;
    }>(
      `SELECT status,access_token_ciphertext,access_token_secret_ciphertext
         FROM public.oscar_provider_connections WHERE integration_id=$1 AND user_id=$2`,
      [integrationId, doctor.id],
    );
    assert.deepEqual(rows[0], {
      status: 'revoked',
      access_token_ciphertext: null,
      access_token_secret_ciphertext: null,
    });
  });
});
