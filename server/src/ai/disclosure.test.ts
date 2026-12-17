import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * The disclosure guarantee: chart content does not reach the AI subprocessor
 * unless the disclosure has been recorded first, and if it cannot be recorded
 * the request does not leave at all.
 *
 * This is the single most regulator-visible property in the system. For a
 * Canadian custodian the question is not whether the model was useful, it is
 * whether every transfer of identifiable health information out of the
 * platform — and out of the country — has a record. An unrecorded disclosure
 * is the failure that cannot be corrected afterwards, because by then the data
 * has gone and nothing says so.
 *
 * It had unit coverage under platform/functions/_shared/phiDisclosure.test.ts,
 * which was deleted along with the edge functions it tested. That left the
 * server's equivalent — the try/catch around log_phi_disclosure in routes.ts —
 * with none, so this replaces it, and tests the thing that actually matters
 * rather than a helper's return shape: whether bytes reach the gateway.
 *
 * Requires a database. Gated on DATABASE_URL the same way the GoTrue hash
 * compatibility tests are gated, so `npm test` still passes without one and
 * gives real coverage when one is present:
 *
 *   DATABASE_URL=postgres://… DATABASE_ADMIN_URL=postgres://… \
 *   JWT_SIGNING_KEY=… TOTP_ENCRYPTION_KEY=… npm test
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('PHI disclosure ordering', { skip: !HAS_DB }, () => {
  /** Every request body the stub gateway received, in order. */
  let received: string[] = [];
  let completion = 'ok';
  const destinations: string[] = [];
  let selfHostedStatus = 200;
  let gateway: Server;
  let api: Server;
  let baseUrl = '';
  let token = '';
  let physicianId = '';
  let consentingPatientId = '';
  let pool: typeof import('../db.js').pool;

  before(async () => {
    // A stub standing in for the model gateway. The assertions are about what
    // arrives here: a test that only checked for an audit row would pass
    // equally well if the disclosure were written *after* transmission, which
    // is precisely the bug this guards.
    gateway = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        received.push(body);
        destinations.push(req.url!);
        if (req.url?.startsWith('/private-model/')) res.statusCode = selfHostedStatus;
        res.setHeader('Content-Type', 'application/json');
        // Transcription is a different gateway endpoint with a different
        // response shape, so the stub answers by path. Both land in `received`,
        // which is what the ordering assertions read.
        res.end(
          req.url?.includes('/audio/transcriptions')
            ? JSON.stringify({ text: 'transcribed text' })
            : JSON.stringify({ choices: [{ message: { content: completion } }] }),
        );
      });
    });
    await new Promise<void>((r) => gateway.listen(0, '127.0.0.1', r));
    const gatewayPort = (gateway.address() as { port: number }).port;

    // Set before importing anything that reads config, which validates at
    // import time.
    process.env.AI_GATEWAY_URL = `http://127.0.0.1:${gatewayPort}/v1/chat/completions`;
    process.env.AI_GATEWAY_API_KEY = 'test-key';
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';

    const { buildApp } = await import('../app.js');
    const db = await import('../db.js');
    const { issueAccessToken } = await import('../auth/tokens.js');
    pool = db.pool;

    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;

    // A real physician, because withActor() sets request.jwt.claims and every
    // policy the insert passes through resolves auth.uid() from it.
    physicianId = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at)
         VALUES ($1, $2, now()) ON CONFLICT (id) DO NOTHING`,
        [physicianId, `disclosure-${physicianId}@test.local`],
      );
    });
    token = await issueAccessToken({ userId: physicianId, email: `disclosure-${physicianId}@test.local` });

    // clinical-documentation sends the note, so it carries encounter consent
    // and the route refuses it without a named patient whose grant is on
    // file. Nothing about the disclosure-ordering property depends on that;
    // the fixture exists so the request gets far enough to exercise it.
    consentingPatientId = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name)
         VALUES ($1, $2, 'Disclosure', 'Fixture')`,
        [consentingPatientId, physicianId],
      );
      await tx.query(
        `INSERT INTO public.patient_ai_consent_events
           (physician_id, patient_id, recorded_by, action, consent_kind, notice_version, notice_text, gateway_host, boundary_acknowledged)
         VALUES ($1, $2, $1, 'granted', 'cross-border', 'test', 'test notice', '127.0.0.1', true)`,
        [physicianId, consentingPatientId],
      );
    });
  });

  after(async () => {
    if (api) await new Promise<void>((r) => api.close(() => r()));
    if (gateway) await new Promise<void>((r) => gateway.close(() => r()));
    // Undo the sabotage below even if a test failed part-way, so a failing run
    // does not leave the function broken for everything else on this database.
    await restoreDisclosureFunction();
    await pool?.end();
  });

  async function disclosureCount(): Promise<number> {
    const db = await import('../db.js');
    return db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM public.audit_logs
          WHERE physician_id = $1 AND action = 'disclose'`,
        [physicianId],
      );
      return Number(rows[0]?.n ?? 0);
    });
  }

  async function breakDisclosureFunction(): Promise<void> {
    const db = await import('../db.js');
    await db.withoutActor(async (tx) => {
      // A text-typed overload that shadows the real (…, jsonb) function for
      // the untyped parameters the routes send — but only for THIS suite's
      // physician. Everyone else is delegated to the real function, because
      // node:test runs files concurrently against one database and a global
      // sabotage made clinical-boundary's legitimate AI calls fail 500
      // whenever they landed inside this window.
      await tx.query(
        `
        CREATE OR REPLACE FUNCTION public.log_phi_disclosure(
          p_physician_id uuid, p_patient_id uuid, p_action text, p_detail text
        ) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
        BEGIN
          IF COALESCE(auth.uid(), p_physician_id) = '${physicianId}'::uuid THEN
            RAISE EXCEPTION 'simulated audit failure';
          END IF;
          PERFORM public.log_phi_disclosure(p_physician_id, p_patient_id, p_action, p_detail::jsonb);
        END $$;
      `,
      );
    });
  }

  async function restoreDisclosureFunction(): Promise<void> {
    try {
      const db = await import('../db.js');
      await db.withoutActor(async (tx) => {
        await tx.query('DROP FUNCTION IF EXISTS public.log_phi_disclosure(uuid, uuid, text, text)');
      });
    } catch {
      // Best effort: the pool may already be closed, and failing to clean up
      // must not mask the assertion that actually failed.
    }
  }

  // clinical-documentation is chosen deliberately: non-streaming, so the
  // response is a plain JSON body rather than a piped SSE stream, and its
  // buildUserMessage reads a single field. The property under test is the
  // ordering of the disclosure against the outbound request, which is identical
  // for every function in the registry.
  const callAi = (body: Record<string, unknown>) =>
    fetch(`${baseUrl}/ai/clinical-documentation`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ patientId: consentingPatientId, aiConsent: true, ...body }),
    });

  it('records the disclosure and only then transmits', async () => {
    received = [];
    const before = await disclosureCount();

    const res = await callAi({ noteContent: 'Patient reports chest pain radiating to the jaw.' });

    assert.equal(res.status, 200);
    assert.equal(received.length, 1, 'the gateway should have received exactly one request');
    assert.match(received[0]!, /chest pain/, 'the chart content should have reached the gateway');
    assert.equal(
      await disclosureCount(),
      before + 1,
      'a disclosure row should exist for the transmission',
    );
  });

  it('transmits nothing when the disclosure cannot be recorded', async () => {
    received = [];
    const before = await disclosureCount();
    await breakDisclosureFunction();

    try {
      const res = await callAi({ noteContent: 'SECRET-DO-NOT-TRANSMIT' });

      // The request is refused rather than served, and — the part that matters
      // — nothing was sent. A 500 with the bytes already gone would be a worse
      // outcome than a 200, because it reads as a failure while the disclosure
      // has already happened unrecorded.
      assert.equal(res.status, 500);
      assert.equal(
        received.length,
        0,
        'NOTHING may reach the gateway when the disclosure could not be recorded',
      );
      assert.ok(
        !received.some((r) => r.includes('SECRET-DO-NOT-TRANSMIT')),
        'the PHI must not appear in any gateway request',
      );
      assert.equal(
        await disclosureCount(),
        before,
        'no disclosure row should have been written either',
      );
    } finally {
      await restoreDisclosureFunction();
    }
  });

  /**
   * The same guarantee for audio.
   *
   * Worth its own coverage rather than being assumed from the text cases,
   * because transcription is the one function that did not collapse into the
   * registry — it takes multipart audio and calls a different gateway endpoint,
   * so it has its own copy of the record-then-transmit sequence rather than
   * inheriting the shared one. It is also the disclosure with the most at
   * stake: a recording of a consultation identifies the patient by their voice
   * whatever the transcript says.
   *
   * These live in this file rather than beside the route because the sabotage
   * below replaces log_phi_disclosure for the whole database, and node:test
   * runs separate files concurrently — a transcription test in its own file
   * could find the function broken by this one mid-assertion.
   */
  // A real PCM WAV fixture. Transcription is metered by audio duration, so a
  // bag of bytes with an audio/wav MIME type is correctly rejected before it
  // can reserve usage or leave the server.
  const WAV = (() => {
    const sampleRate = 8_000;
    const sampleCount = sampleRate / 4;
    const dataBytes = sampleCount * 2;
    const wav = Buffer.alloc(44 + dataBytes);
    wav.write('RIFF', 0);
    wav.writeUInt32LE(36 + dataBytes, 4);
    wav.write('WAVE', 8);
    wav.write('fmt ', 12);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(sampleRate, 24);
    wav.writeUInt32LE(sampleRate * 2, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write('data', 36);
    wav.writeUInt32LE(dataBytes, 40);
    return wav;
  })();

  const callTranscribe = (patientId?: string, language?: string) => {
    const form = new FormData();
    form.append('file', new Blob([WAV], { type: 'audio/wav' }), 'recording.wav');
    form.append('aiConsent', 'true');
    if (patientId) form.append('patientId', patientId);
    if (language) form.append('language', language);
    return fetch(`${baseUrl}/transcribe-audio`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
  };

  it('records the disclosure before the audio leaves', async () => {
    received = [];
    const before = await disclosureCount();

    const res = await callTranscribe();

    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { text: 'transcribed text' });
    assert.equal(received.length, 1, 'the gateway should have received exactly one request');
    assert.equal(
      await disclosureCount(),
      before + 1,
      'a disclosure row should exist for the audio transmission',
    );
  });

  it('mixed-language mode reaches transcription without forcing a single upstream language', async () => {
    received = [];
    const res = await callTranscribe(undefined, 'mul');
    assert.equal(res.status, 200);
    assert.equal(received.length, 1);
    assert.doesNotMatch(received[0]!, /name="language"/);
    received = [];
    const single = await callTranscribe(undefined, 'es');
    assert.equal(single.status, 200);
    assert.match(received[0]!, /name="language"/);
  });

  it('instruction translation enforces consent, validates language, and audits before transmitting', async () => {
    const db = await import('../db.js');
    const patientId = randomUUID();
    await db.withoutActor(async tx => {
      await tx.query("INSERT INTO public.patients (id,physician_id,first_name,last_name) VALUES ($1,$2,'Fictional','Handout')", [patientId, physicianId]);
      await tx.query(`INSERT INTO public.patient_ai_consent_events (physician_id,patient_id,recorded_by,action,consent_kind,notice_version,notice_text,gateway_host,boundary_acknowledged)
        VALUES ($1,$2,$1,'granted','cross-border','test','test notice','127.0.0.1',true)`, [physicianId, patientId]);
    });
    const translate = (body: unknown, authenticated = true) => fetch(baseUrl + '/ai/translate-patient-instructions', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(authenticated ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body),
    });
    const body = { patientId, sourceText: 'FICTIONAL-HANDOUT 5 mg.', targetLanguage: 'ja', aiConsent: true };
    received = [];
    assert.equal((await translate(body, false)).status, 401);
    assert.equal((await translate({ ...body, aiConsent: false })).status, 403);
    assert.equal((await translate({ ...body, patientId: randomUUID() })).status, 403);
    assert.equal((await translate({ ...body, targetLanguage: 'mul' })).status, 400);
    assert.equal(received.length, 0);
    const before = await disclosureCount();
    const result = await translate(body);
    assert.equal(result.status, 200);
    assert.equal(received.length, 1);
    assert.match(received[0]!, /Japanese/);
    assert.match(received[0]!, /FICTIONAL-HANDOUT/);
    assert.equal(await disclosureCount(), before + 1);
    received = [];
    await breakDisclosureFunction();
    try {
      assert.equal((await translate(body)).status, 500);
      assert.equal(received.length, 0);
    } finally { await restoreDisclosureFunction(); }
  });

  it('sends no audio when the disclosure cannot be recorded', async () => {
    received = [];
    const before = await disclosureCount();
    await breakDisclosureFunction();

    try {
      const res = await callTranscribe();

      assert.equal(res.status, 500);
      assert.equal(
        received.length,
        0,
        'NO audio may reach the gateway when the disclosure could not be recorded',
      );
      assert.equal(await disclosureCount(), before, 'no disclosure row should have been written');
    } finally {
      await restoreDisclosureFunction();
    }
  });

  it('refuses an unauthenticated upload', async () => {
    received = [];
    const form = new FormData();
    form.append('file', new Blob([WAV], { type: 'audio/wav' }), 'recording.wav');

    // The original edge function ran with verify_jwt = false and no code-level
    // check, so anyone holding the URL could post audio to it. This is the
    // regression test for that.
    const res = await fetch(`${baseUrl}/transcribe-audio`, { method: 'POST', body: form });

    assert.equal(res.status, 401);
    assert.equal(received.length, 0, 'an unauthenticated upload must not reach the gateway');
  });

  it('biases transcription with the patient\'s own chart terms', async () => {
    // Drug names are what a general-purpose speech engine gets wrong, and the
    // drug names most likely to be spoken are the ones already on this
    // patient's list. This is the check that the vocabulary actually reaches
    // the gateway — the SQL, the RLS-scoped read and the multipart field all
    // have to work, and none of them fail in a way a typecheck would show.
    received = [];
    const db = await import('../db.js');
    const patientId = randomUUID();

    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name, current_medications, allergies, ai_processing_consented_at, ai_processing_consent_kind)
         VALUES ($1, $2, 'Test', 'Patient', $3, $4, now(), 'cross-border')`,
        [patientId, physicianId, ['hydrochlorothiazide 25mg'], ['amoxicillin']],
      );
      await tx.query(
        `INSERT INTO public.patient_ai_consent_events (
           physician_id, patient_id, recorded_by, action, consent_kind,
           notice_version, notice_text, gateway_host, boundary_acknowledged
         ) VALUES ($1, $2, $1, 'granted', 'cross-border', 'test', 'test notice', '127.0.0.1', true)`,
        [physicianId, patientId],
      );
      await tx.query(
        `INSERT INTO public.patient_problems (physician_id, patient_id, patient_name, problem_name, status)
         VALUES ($1, $2, 'Test Patient', 'paroxysmal atrial fibrillation', 'active')`,
        [physicianId, patientId],
      );
    });

    const res = await callTranscribe(patientId);
    assert.equal(res.status, 200);

    assert.equal(received.length, 1);
    const sent = received[0]!;
    assert.match(sent, /hydrochlorothiazide 25mg/, 'the medication should bias the transcription');
    assert.match(sent, /amoxicillin/, 'the allergy should too');
    assert.match(sent, /paroxysmal atrial fibrillation/, 'as should the active problem');
  });

  it('transcribes without biasing when no patient is named', async () => {
    // Dictation from a scratchpad has no chart to read. It must still work.
    received = [];
    const res = await callTranscribe();

    assert.equal(res.status, 200);
    assert.equal(received.length, 1);
    assert.doesNotMatch(received[0]!, /Terms that may occur/);
  });

  it('rejects an upload with no audio in it', async () => {
    received = [];
    const form = new FormData();
    form.append('patientId', randomUUID());

    const res = await fetch(`${baseUrl}/transcribe-audio`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });

    assert.equal(res.status, 400);
    assert.equal(received.length, 0);
  });

  /**
   * The same guarantee for outbound fax.
   *
   * A fax is the third egress path (gateway text, gateway audio, fax wire) and
   * has its own copy of the record-then-transmit sequence in fax/routes.ts.
   * All three fax cases that touch disclosure recording live HERE — not beside
   * their route — because the sabotage below breaks log_phi_disclosure for the
   * whole database and node:test runs files concurrently; a disclosure-
   * recording test in fax/routes.test.ts flaked exactly that way. The
   * pre-disclosure refusals (no provider, bad number, no auth) stay in
   * fax/routes.test.ts.
   */
  const sendFax = (contentText: string) =>
    fetch(`${baseUrl}/fax/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        recipientName: 'Dr. Specialist',
        recipientFax: '4165550000',
        subject: 'Referral',
        contentText,
        documentKind: 'referral',
      }),
    });

  async function faxJobRow(id: string): Promise<{
    status: string;
    provider_job_id: string | null;
    failure_detail: string | null;
  }> {
    const db = await import('../db.js');
    return db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{
        status: string;
        provider_job_id: string | null;
        failure_detail: string | null;
      }>(
        `SELECT status, provider_job_id, failure_detail FROM public.fax_jobs WHERE id = $1`,
        [id],
      );
      return rows[0]!;
    });
  }

  it('records the disclosure before the fax provider sees the document', async () => {
    const faxRoutes = await import('../fax/routes.js');
    // The assertion that matters is taken at the exact moment of egress: a
    // route that transmitted first and audited after would be caught here.
    const seenAtSendTime: number[] = [];
    faxRoutes.setFaxProviderForTests({
      name: 'test-wire',
      send: async () => {
        seenAtSendTime.push(await disclosureCount());
        return { ok: true, providerJobId: 'JOB-1' };
      },
    });
    const before = await disclosureCount();

    try {
      const res = await sendFax('Dear colleague, please assess.');
      assert.equal(res.status, 200);
      const body = (await res.json()) as { ok: boolean; jobId: string; providerJobId: string };
      assert.equal(body.ok, true);
      assert.equal(body.providerJobId, 'JOB-1');

      assert.equal(seenAtSendTime.length, 1, 'the wire should have been called exactly once');
      assert.equal(
        seenAtSendTime[0],
        before + 1,
        'the disclosure row must exist BEFORE the provider is called',
      );

      const row = await faxJobRow(body.jobId);
      assert.equal(row.status, 'sent');
      assert.equal(row.provider_job_id, 'JOB-1');
    } finally {
      faxRoutes.setFaxProviderForTests(undefined);
    }
  });

  it('reports a fax provider failure as failed, never sent', async () => {
    const faxRoutes = await import('../fax/routes.js');
    faxRoutes.setFaxProviderForTests({
      name: 'test-wire',
      send: async () => ({ ok: false, error: 'line busy' }),
    });

    try {
      const res = await sendFax('Dear colleague, please assess.');
      assert.equal(res.status, 502);
      const body = (await res.json()) as { jobId: string; status: string };
      assert.equal(body.status, 'failed');

      const row = await faxJobRow(body.jobId);
      assert.equal(row.status, 'failed');
      assert.match(row.failure_detail ?? '', /line busy/);
    } finally {
      faxRoutes.setFaxProviderForTests(undefined);
    }
  });

  it('sends no fax when the disclosure cannot be recorded', async () => {
    const faxRoutes = await import('../fax/routes.js');
    const wireCalls: string[] = [];
    faxRoutes.setFaxProviderForTests({
      name: 'test-wire',
      send: async (request) => {
        wireCalls.push(request.contentText);
        return { ok: true, providerJobId: 'X' };
      },
    });
    await breakDisclosureFunction();

    try {
      const res = await sendFax('SECRET-DO-NOT-FAX');

      assert.equal(res.status, 500);
      assert.match(((await res.json()) as { error: string }).error, /disclosure/i);
      assert.equal(
        wireCalls.length,
        0,
        'NOTHING may reach the fax provider when the disclosure could not be recorded',
      );
    } finally {
      faxRoutes.setFaxProviderForTests(undefined);
      await restoreDisclosureFunction();
    }
  });
  for (const country of ['CA','GB']) it(`retains the legacy chat and audio configuration for ${country} despite US settings`,async()=>{
    const db=await import('../db.js');
    const practice=randomUUID();
    process.env.US_PHI_CHAT_PROVIDER='deepseek';
    process.env.US_PHI_TRANSCRIBE_PROVIDER='deepgram';
    await db.withoutActor(async tx=>{
      await tx.query('INSERT INTO public.practices(id,name,country) VALUES($1,$2,$3)',[practice,'Synthetic practice',country]);
      await tx.query("INSERT INTO public.practice_members(practice_id,user_id,role,is_active) VALUES($1,$2,'owner',true)",[practice,physicianId]);
    });
    try {
      assert.equal((await callAi({noteContent:'Synthetic fixture'})).status,200);
      assert.equal(destinations.at(-1),'/v1/chat/completions');
      assert.equal(JSON.parse(received.at(-1)!).model,process.env.AI_MODEL_FLASH || 'google/gemini-2.5-flash');
      assert.equal((await callTranscribe()).status,200);
      assert.equal(destinations.at(-1),'/v1/audio/transcriptions');
      assert.ok(received.at(-1)!.includes(process.env.AI_TRANSCRIBE_MODEL || 'openai/gpt-4o-mini-transcribe'));
    } finally {
      delete process.env.US_PHI_CHAT_PROVIDER;
      delete process.env.US_PHI_TRANSCRIBE_PROVIDER;
      await db.withoutActor(tx=>tx.query('DELETE FROM public.practices WHERE id=$1',[practice]));
    }
  });

  it('checks verified Ontario excerpts only and never returns invented fees or stale matches', async () => {
    const db = await import('../db.js');
    const { config } = await import('../config.js');
    const { ohipAction } = await import('../billing/ohip-workflow.js');
    const enabled = config.AI_CLINICAL_FUNCTIONS_ENABLED;
    const practice = randomUUID(), noteId = randomUUID();
    const actor = { userId: physicianId, email: 'fixture@example.test' };
    const quote = 'Synthetic assessment completed';
    const withoutConsent = randomUUID(), unapprovedNote = randomUUID();
    await db.withoutActor(async tx => {
      await tx.query("INSERT INTO public.practices(id,name,country,subdivision) VALUES($1,'Fixture','CA','ON')",[practice]);
      await tx.query("INSERT INTO public.practice_members(practice_id,user_id,role,is_active) VALUES($1,$2,'owner',true)",[practice,physicianId]);
      await tx.query("INSERT INTO public.patient_notes(id,patient_id,physician_id,patient_name,notes,status,signed_at,signed_by) VALUES($1,$2,$3,'Fixture',$4,'approved',now(),$3)",
        [noteId,consentingPatientId,physicianId,quote+'\nUnrelated information']);
      await tx.query("INSERT INTO public.patients(id, physician_id, first_name, last_name) VALUES($1,$2,'No','Consent')",[withoutConsent,physicianId]);
      await tx.query("INSERT INTO public.patient_notes(id,patient_id,physician_id,patient_name,notes,status,signed_at,signed_by) VALUES($1,$2,$3,'Fixture',$4,'approved',now(),$3)",
        [unapprovedNote,withoutConsent,physicianId,quote]);
    });
    try {
      config.AI_CLINICAL_FUNCTIONS_ENABLED = true;
      const schedule = [{from:'2020-01-01',through:'2099-01-01',source:'test',
        codes:[{code:'X001A',description:'Synthetic assessment',unitCents:4728}]}];
      const {hash} = await ohipAction(actor,'book',{schedule}) as {hash:string};
      await ohipAction(actor,'book',{schedule,approve:hash});
      const {stamp} = await ohipAction(actor,'open',{noteId}) as {stamp:string};
      const selection = {noteId,stamp,selected:[]};
      const {fingerprint,matches} = await ohipAction(actor,'suggestions',selection) as {fingerprint:string;matches:unknown[]};
      assert.equal(matches.length,1);
      const input = {...selection,fingerprint,aiConsent:true};
      const call = (body:unknown) => fetch(baseUrl+'/ai/ohip-fee-review',{
        method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(body),
      });
      const count = received.length, audit = await disclosureCount();
      const unapproved = await ohipAction(actor,'open',{noteId:unapprovedNote}) as {stamp:string};
      const other = {noteId:unapprovedNote,stamp:unapproved.stamp,selected:[]};
      const local = await ohipAction(actor,'suggestions',other) as {fingerprint:string};
      assert.equal((await call({...other,aiConsent:true,fingerprint:local.fingerprint})).status,403);
      await db.withoutActor(tx=>tx.query("INSERT INTO public.consent_directives(physician_id,patient_id,directive,scope,effective_on) VALUES($1,$2,'withhold_records','Synthetic',public.clinic_today())",[physicianId,withoutConsent]));
      const held = await ohipAction(actor,'open',{noteId:unapprovedNote}) as {stamp:string};
      await assert.rejects(ohipAction(actor,'suggestions',{...other,stamp:held.stamp}),/Refresh/);
      assert.equal((await call({...input,aiConsent:false})).status,400);
      assert.equal((await call({...input,patientId:randomUUID()})).status,400);
      assert.equal((await call({...input,fingerprint:'0'.repeat(64)})).status,409);
      assert.equal(received.length,count);
      completion = JSON.stringify({supported:[0]});
      const ok = await call(input);
      assert.equal(ok.status,200);
      assert.deepEqual(await ok.json(),{matches});
      assert.equal(await disclosureCount(),audit+1);
      assert.ok(received.at(-1)?.includes(quote));
      for(const omitted of ['Unrelated information',consentingPatientId,noteId,'X001A','4728']) {
        assert.ok(!received.at(-1)?.includes(omitted), 'Unexpected field in outbound AI review');
      }
      completion = JSON.stringify({supported:[0],code:'X999A'});
      assert.equal((await call(input)).status,502);
      completion = 'invalid';
      assert.equal((await call(input)).status,502);
      await ohipAction(actor,'book',{schedule,approve:(await ohipAction(actor,'book',{schedule}) as {hash:string}).hash});
      assert.equal((await call(input)).status,409);
      assert.equal(received.length,count+3);
    } finally {
      config.AI_CLINICAL_FUNCTIONS_ENABLED = enabled;
      completion = 'ok';
      await db.withoutActor(async tx => {
        await tx.query("SET LOCAL app.allow_destructive_purge='on'");
        await tx.query('DELETE FROM public.patient_notes WHERE id=ANY($1::uuid[])',[[noteId,unapprovedNote]]);
        await tx.query('DELETE FROM public.practices WHERE id=$1',[practice]);
      });
    }
  });

  it('uses the signed US chart and filters a mock response before showing suggestions', async () => {
    const db = await import('../db.js');
    const practice = randomUUID(), note = randomUUID();
    const excerpt = 'Reviewed right wrist pain';
    await db.withoutActor(async tx => {
      await tx.query("INSERT INTO public.practices(id,name,country) VALUES($1,'Fixture','US')",[practice]);
      await tx.query("INSERT INTO public.practice_members(practice_id,user_id,role,is_active) VALUES($1,$2,'owner',true)",[practice,physicianId]);
      await tx.query("INSERT INTO public.patient_notes(id,patient_id,physician_id,patient_name,notes,status) VALUES($1,$2,$3,'Fixture',$4,'approved')",
        [note,consentingPatientId,physicianId,excerpt]);
    });
    const valid = {system:'CPT',code:'99213',quote:'right wrist pain'};
    completion = JSON.stringify({suggestions:[valid,{...valid,code:'99215'},{...valid,quote:'absent'}]});
    process.env.ENABLE_US_BILLING = '1';
    try {
      const before = received.length;
      const call = (payload: unknown) => fetch(baseUrl+'/ai/ai-coding-suggestions',{
        method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(payload),
      });
      const body = {noteId:note,candidates:['99213'],aiConsent:true};
      const blocked = await call(body);
      assert.equal(blocked.status,503);
      assert.match(((await blocked.json()) as {error:string}).error,/US_PHI_CHAT_PROVIDER/);
      assert.equal(received.length,before);
      assert.equal((await callTranscribe()).status,503);
      assert.equal(received.length,before);
      const events = await db.withoutActor(tx=>tx.query("SELECT new_values FROM public.audit_logs WHERE physician_id=$1 AND table_name='us_phi_routing'",[physicianId]));
      assert.ok(events.rows.some(r=>r.new_values.operation==='chat' && r.new_values.event==='transfer_refused'));
      process.env.US_PHI_CHAT_PROVIDER = 'self-hosted-openai';
      process.env.US_SELF_HOSTED_BASE_URL = new URL('/private-model/v1',process.env.AI_GATEWAY_URL).href;
      process.env.US_SELF_HOSTED_MODEL = 'local-test';
      const boundary = await (await fetch(baseUrl+'/ai/boundary',{headers:{authorization:'Bearer '+token}})).json() as {consentKind:string;consentNoticeVersion:string};
      const consent = await fetch(baseUrl+'/patients/'+consentingPatientId+'/ai-consent',{
        method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},
        body:JSON.stringify({action:'granted',expectedKind:boundary.consentKind,expectedNoticeVersion:boundary.consentNoticeVersion}),
      });
      assert.equal(consent.status,201);
      assert.equal((await call({...body,noteText:'client supplied'})).status,400);
      assert.equal(received.length,before);
      const response = await call(body);
      assert.equal(response.status,200);
      assert.deepEqual(await response.json(),{suggestions:[valid]});
      assert.equal(received.length,before+1);
      assert.ok(received.at(-1)?.includes(excerpt));
      assert.ok(received.at(-1)?.includes('supplied CPT candidates'));
      selfHostedStatus=503;
      assert.equal((await call(body)).status,502);
      assert.deepEqual(destinations.slice(-2),['/private-model/v1/chat/completions','/private-model/v1/chat/completions']);
      assert.equal(received.length,before+2);
      await db.withActor({userId:physicianId,email:'fixture@example.test'},tx=>tx.query("UPDATE public.practices SET country='CA' WHERE id=$1",[practice]));
      assert.equal((await callAi({noteContent:'Synthetic fixture'})).status,403);
      assert.equal(received.length,before+2,'A US grant cannot authorize legacy gateway processing');
    } finally {
      selfHostedStatus=200;
      completion = 'ok';
      delete process.env.US_PHI_CHAT_PROVIDER;
      delete process.env.US_SELF_HOSTED_BASE_URL;
      delete process.env.US_SELF_HOSTED_MODEL;
      delete process.env.ENABLE_US_BILLING;
    }
  });

});
