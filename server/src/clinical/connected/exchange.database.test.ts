import { after, before, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Actor } from '../../db.js';

const account = (): Actor => ({ userId: randomUUID(), email: randomUUID() + '@example.invalid' });
describe(
  'clinical exchange through clinician workflows and restricted PostgreSQL',
  { skip: !process.env.DATABASE_ADMIN_URL },
  () => {
    const a = account(),
      other = account(),
      practice = randomUUID(),
      patient = randomUUID(),
      note = randomUUID();
    let db: typeof import('../../db.js'), day: string;
    before(async () => {
      db = await import('../../db.js');
      await db.withoutActor(async (tx) => {
        for (const who of [a, other])
          await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())', [
            who.userId,
            who.email,
          ]);
        await tx.query(
          "INSERT INTO public.practices(id,name,country,created_by) VALUES($1,'Synthetic clinic','US',$2)",
          [practice, a.userId],
        );
        await tx.query(
          "INSERT INTO public.practice_members(practice_id,user_id,role,is_active) VALUES($1,$2,'owner',true)",
          [practice, a.userId],
        );
        await tx.query(
          "INSERT INTO public.patients(id,physician_id,first_name,last_name,date_of_birth) VALUES($1,$2,'Test','Fixture','1981-03-02')",
          [patient, a.userId],
        );
        await tx.query(
          "INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,notes,status,signed_at,signed_by) VALUES($1,$2,$3,'Test Fixture','Reviewed synthetic note','approved',now(),$2)",
          [note, a.userId, patient],
        );
        day = (await tx.query('SELECT public.clinic_today()::text AS day')).rows[0].day;
      });
    });
    after(async () => {
      if (!db) return;
      await db.withoutActor(async (tx) => {
        await tx.query("SET LOCAL app.allow_destructive_purge='on'");
        await tx.query('DELETE FROM private.learning_claims WHERE physician_id=$1', [a.userId]);
        await tx.query('DELETE FROM public.patient_notes WHERE physician_id=$1', [a.userId]);
        await tx.query('DELETE FROM public.patients WHERE physician_id=$1', [a.userId]);
        await tx.query('DELETE FROM public.practices WHERE id=$1', [practice]);
        await tx.query('DELETE FROM public.users WHERE id=ANY($1::uuid[])', [[a.userId, other.userId]]);
      });
      await Promise.all([db.pool.end(), db.adminPool.end()]);
    });
    it('compares licensed passages, rechecks full text access and immediately honours revocation', async () => {
      const { provisionExchange } = await import('./exchange-provisioning.js'),
        { licensedResearch } = await import('./licensed-research.js');
      const grant = randomUUID(),
        body = 'Synthetic background.\nSeparate evidence about a synthetic marker.';
      await db.withoutActor((tx) =>
        provisionExchange(tx, {
          action: 'publisher-import',
          id: grant,
          practiceId: practice,
          previousRevision: 0,
          publisher: 'Fixture publisher',
          reference: 'test-contract',
          startsOn: day,
          endsOn: day,
          articles: [
            {
              title: 'Fixture study',
              citation: 'Fixture journal 1',
              url: 'https://example.invalid/study',
              version: 'v1',
              body,
            },
          ],
        }),
      );
      const out = await licensedResearch(a, 'review', { questions: ['marker', 'doesnotexist'] });
      assert.equal(out.results[0].articles[0].passage, 'Separate evidence about a synthetic marker.');
      assert.equal(out.results[1].articles.length, 0);
      const id = out.results[0].articles[0].id;
      assert.equal((await licensedResearch(a, 'article', { id })).body, body);
      assert.equal(
        (await licensedResearch(other, 'review', { questions: ['marker'] })).collections.length,
        0,
      );
      await assert.rejects(licensedResearch(other, 'article', { id }), { status: 404 });
      await db.withoutActor((tx) =>
        provisionExchange(tx, { action: 'publisher-revoke', id: grant, previousRevision: 1 }),
      );
      await assert.rejects(licensedResearch(a, 'article', { id }), { status: 404 });
    });
    it('sends only selected passages to the licensed processor and rejects an ungrounded or revoked comparison', async () => {
      const { config } = await import('../../config.js');
      const { provisionExchange } = await import('./exchange-provisioning.js');
      const { licensedResearch } = await import('./licensed-research.js');
      const { licensedBrief, verifyLicensedBrief } = await import('./licensed-brief.js');
      const enabled = config.AI_RESEARCH_BRIEFS_ENABLED;
      const oldEndpoint = process.env.AI_GATEWAY_URL,
        oldKey = process.env.AI_GATEWAY_API_KEY;
      const endpoint = 'https://processor.example.invalid/generate',
        grant = randomUUID();
      const texts = [
        'The first synthetic cohort reported a marker.',
        'The second synthetic cohort reported the same marker.',
      ];
      const articles = texts.map((passage, index) => ({
        title: 'Fixture cohort ' + index,
        citation: 'Synthetic journal ' + index,
        url: 'https://example.invalid/study/' + index,
        version: 'v1',
        body: 'Excluded full text.\n' + passage,
      }));
      await db.withoutActor((tx) =>
        provisionExchange(tx, {
          action: 'publisher-import',
          id: grant,
          practiceId: practice,
          previousRevision: 0,
          publisher: 'Fixture publisher',
          reference: 'licensed-processing',
          processorEndpoint: endpoint,
          startsOn: day,
          endsOn: day,
          articles,
        }),
      );
      const found = (await licensedResearch(a, 'review', { questions: ['cohort'] })).results[0].articles;
      const sources = articles.map((article, index) => ({
        id: found.find((r: { title: string }) => r.title === article.title)!.id,
        version: 'v1',
        passage: texts[index]!,
      }));
      const citations = sources.map((s) => ({ id: s.id, quote: s.passage }));
      const finding = {
        kind: 'agreement',
        statement: 'The two synthetic cohorts reported a marker.',
        citations,
      };
      const request = {
        question: 'What do these two cohorts report?',
        confirmed: true,
        noPatientData: true,
        sources,
      };
      assert.throws(
        () =>
          verifyLicensedBrief(
            { findings: [{ ...finding, citations: [citations[0], citations[0]] }] },
            sources,
          ),
        { status: 422 },
      );
      let revokeDuringRequest = false,
        grounded = true;
      const wire = mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
        assert.equal(url, endpoint);
        assert.equal(options.redirect, 'error');
        const body = JSON.parse(String(options.body));
        assert.deepEqual(JSON.parse(body.messages[1].content), {
          question: request.question,
          sources: sources.map((s, i) => ({ id: s.id, title: articles[i]!.title, passage: s.passage })),
        });
        if (revokeDuringRequest)
          await db.withoutActor((tx) =>
            provisionExchange(tx, { action: 'publisher-revoke', id: grant, previousRevision: 1 }),
          );
        const returned = grounded
          ? finding
          : {
              ...finding,
              citations: [citations[0], { id: sources[1]!.id, quote: 'An invented unlicensed sentence.' }],
            };
        return Response.json({
          choices: [{ message: { content: JSON.stringify({ findings: [returned] }) } }],
        });
      });
      try {
        config.AI_RESEARCH_BRIEFS_ENABLED = true;
        process.env.AI_GATEWAY_API_KEY = 'synthetic';
        process.env.AI_GATEWAY_URL = 'https://other.example.invalid';
        await assert.rejects(licensedBrief(a, request), { status: 409 });
        assert.equal(wire.mock.callCount(), 0);
        process.env.AI_GATEWAY_URL = endpoint;
        const modelAvailability = async () =>
          (await licensedResearch(a, 'review', { questions: ['cohort'] })).results[0].articles.map(
            (r: { modelAllowed: boolean }) => r.modelAllowed,
          );
        config.AI_RESEARCH_BRIEFS_ENABLED = false;
        assert.deepEqual(await modelAvailability(), [false, false]);
        config.AI_RESEARCH_BRIEFS_ENABLED = true;
        assert.deepEqual(await modelAvailability(), [true, true]);
        assert.deepEqual(await licensedBrief(a, request), { findings: [finding] });
        grounded = false;
        await assert.rejects(licensedBrief(a, request), { status: 422 });
        grounded = true;
        revokeDuringRequest = true;
        await assert.rejects(licensedBrief(a, request), { status: 409 });
        assert.equal(wire.mock.callCount(), 3);
      } finally {
        wire.mock.restore();
        config.AI_RESEARCH_BRIEFS_ENABLED = enabled;
        if (oldEndpoint === undefined) delete process.env.AI_GATEWAY_URL;
        else process.env.AI_GATEWAY_URL = oldEndpoint;
        if (oldKey === undefined) delete process.env.AI_GATEWAY_API_KEY;
        else process.env.AI_GATEWAY_API_KEY = oldKey;
      }
    });
    it('publishes only explicit headings after moderation and makes one private copy across clinics', async () => {
      const { communityTemplates: run } = await import('./community-templates.js'),
        { provisionExchange } = await import('./exchange-provisioning.js');
      const id = randomUUID(),
        headings = [{ heading: 'Follow-up', instruction: 'Never publish this instruction' }];
      await db.withActor(a, (tx) =>
        tx.query(
          'INSERT INTO public.note_templates(id,physician_id,name,sections) VALUES($1,$2,$3,$4::jsonb)',
          [id, a.userId, 'Synthetic headings', JSON.stringify(headings)],
        ),
      );
      const submit = () =>
        run(a, 'submit', { sourceId: id, specialty: 'Test specialty', region: 'US', shareHeadings: true });
      const one = await submit();
      assert.equal((await submit()).id, one.id);
      const browse = () => run(other, 'browse', { query: 'Synthetic headings', region: 'US' });
      assert.equal((await browse()).items.length, 0);
      await db.withoutActor((tx) =>
        provisionExchange(tx, {
          action: 'moderate-template',
          id: one.id,
          decision: 'published',
          reviewReference: 'review-1',
        }),
      );
      assert.deepEqual((await browse()).items[0].headings, ['Follow-up']);
      for (let i = 0; i < 2; i++) await run(other, 'adopt', { id: one.id });
      const copies = await db.withActor(other, (tx) =>
        tx.query('SELECT sections FROM public.note_templates WHERE physician_id=$1', [other.userId]),
      );
      assert.equal(copies.rowCount, 1);
      assert.deepEqual(copies.rows[0].sections, [{ heading: 'Follow-up' }]);
      const sourceWithInstructions = [
        { heading: 'Follow-up', instruction: 'Summarize the follow-up plan discussed in this visit.' },
      ];
      await db.withActor(a, (tx) =>
        tx.query('UPDATE public.note_templates SET sections=$2::jsonb WHERE id=$1', [
          id,
          JSON.stringify(sourceWithInstructions),
        ]),
      );
      const shareInstructions = {
        name: 'Synthetic headings',
        headings: ['Follow-up'],
        instructions: [sourceWithInstructions[0]!.instruction],
      };
      const second = {
        sourceId: id,
        specialty: 'Test specialty',
        region: 'US',
        shareHeadings: true,
        shareInstructions,
      };
      await assert.rejects(
        run(a, 'submit', {
          ...second,
          shareInstructions: { ...shareInstructions, instructions: ['Different wording'] },
        }),
        { status: 409 },
      );
      const revision = await run(a, 'submit', second);
      assert.deepEqual((await browse()).items[0].instructions, []);
      await db.withoutActor((tx) =>
        provisionExchange(tx, {
          action: 'moderate-template',
          id: revision.id,
          decision: 'published',
          reviewReference: 'review-2',
        }),
      );
      assert.deepEqual((await browse()).items[0].instructions, shareInstructions.instructions);
      await run(other, 'adopt', { id: revision.id });
      const adopted = await db.withActor(other, (tx) =>
        tx.query(
          "SELECT sections FROM public.note_templates WHERE physician_id=$1 AND name='Synthetic headings (v2)'",
          [other.userId],
        ),
      );
      assert.deepEqual(adopted.rows[0].sections, sourceWithInstructions);
      await run(a, 'withdraw', { id: revision.id });
      assert.equal((await browse()).items.length, 0);
      await assert.rejects(run(other, 'adopt', { id: one.id }), { status: 409 });
    });
    it('binds CME to a reviewed activity and honours signed issuance, idempotence and signed revocation', async () => {
      const { workbenchLibraryAction } = await import('./workbench-library.js'),
        { researchNotebookAction } = await import('./research-notebook.js');
      const { learningPartnerAction } = await import('./learning-partners.js'),
        { learningClaims: claimAction, partnerReceipt } = await import('./learning-claims.js');
      const learningClaims = async (...args: Parameters<typeof claimAction>) => {
        const result = await claimAction(...args);
        assert.ok('claim' in result);
        return result;
      };
      const { provisionExchange } = await import('./exchange-provisioning.js');
      const lid = randomUUID(),
        entryId = randomUUID(),
        decisionId = randomUUID(),
        keys = generateKeyPairSync('ed25519');
      const library = (await workbenchLibraryAction(a, 'save', {
        id: lid,
        familyId: lid,
        previousVersion: 0,
        kind: 'evidence',
        name: 'Synthetic evidence',
        practiceId: null,
        approved: false,
        confirmed: true,
        content: {
          body: 'Synthetic learning reference',
          sourceUrl: 'https://example.invalid/article',
          revision: 'fixture',
          owner: 'Clinician',
          province: 'Ontario',
          publishedOn: day,
          reviewBy: day,
          approvalReference: '',
          permissionConfirmed: true,
          noPatientData: true,
          steps: [],
          requiredSources: [],
        },
      })) as { hash: string };
      await researchNotebookAction(a, 'save-learning', {
        id: entryId,
        name: 'Learning fixture',
        libraryId: lid,
        libraryHash: library.hash,
        question: 'Which study?',
        reflection: 'Reviewed the study methods.',
        minutes: 30,
        learnedOn: day,
        confirmed: true,
        noPatientData: true,
      });
      await assert.rejects(learningClaims(a, 'request', { entryId }), { status: 409 });
      await learningPartnerAction(a, 'record', {
        id: decisionId,
        practiceId: practice,
        country: 'US',
        previousVersion: 0,
        decision: 'approved',
        partner: 'Fixture accreditor',
        program: 'Fixture activity',
        reference: 'fixture',
        conditions: 'Synthetic eligibility',
        startsOn: day,
        endsOn: day,
        confirmed: true,
      });
      await db.withoutActor((tx) =>
        provisionExchange(tx, {
          action: 'register-issuer',
          decisionId,
          issuer: 'fixture',
          creditSystem: 'Fixture credits',
          submissionUrl: 'https://accreditor.example.invalid/submit',
          publicKey: keys.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
        }),
      );
      const { claim } = await learningClaims(a, 'request', { entryId });
      assert.equal(claim.state, 'requested');
      assert.equal((await learningClaims(a, 'request', { entryId })).claim.id, claim.id);
      assert.equal((await learningClaims(other, 'status', { entryId })).claim, null);
      const receiver = mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
        assert.equal(url, 'https://accreditor.example.invalid/submit');
        assert.equal(new Headers(options.headers).get('idempotency-key'), claim.id);
        assert.equal(options.redirect, 'error');
        const packet = JSON.parse(String(options.body));
        assert.equal(packet.packetHash, claim.packet.packetHash);
        assert.equal(packet.learnerId, a.userId);
        assert.equal(packet.reflection, undefined);
        assert.equal(packet.question, undefined);
        return new Response(null, { status: 202 });
      });
      try {
        await assert.rejects(claimAction(a, 'submit', { id: claim.id, confirmed: false }), { status: 400 });
        await assert.rejects(claimAction(other, 'submit', { id: claim.id, confirmed: true }), {
          status: 409,
        });
        for (let i = 0; i < 2; i++)
          assert.deepEqual(await claimAction(a, 'submit', { id: claim.id, confirmed: true }), {
            submitted: true,
          });
        assert.equal(receiver.mock.callCount(), 2);
      } finally {
        receiver.mock.restore();
      }
      const token = (state: 'issued' | 'revoked', rev: number) => {
        const data = {
          aud: 'gptdoc-learning-claim-v1',
          iss: 'fixture',
          claimId: claim.id,
          packetHash: claim.packet.packetHash,
          certificate: 'test-cert',
          certificateUrl: 'https://accreditor.example.invalid/certificates/test-cert.pdf',
          state,
          revision: rev,
          credits: 0.5,
          creditSystem: 'Fixture credits',
          issuedOn: day,
        };
        const prefix = [{ alg: 'EdDSA' }, data]
          .map((v) => Buffer.from(JSON.stringify(v)).toString('base64url'))
          .join('.');
        return prefix + '.' + sign(null, Buffer.from(prefix), keys.privateKey).toString('base64url');
      };
      const issued = token('issued', 1),
        apply = (t: string) => learningClaims(a, 'receipt', { id: claim.id, signedReceipt: t });
      await assert.rejects(apply(issued.slice(0, -14) + 'bogus'), { status: 422 });
      const award = (await apply(issued)).claim;
      assert.equal(award.credits, 0.5);
      assert.equal(award.certificateUrl, 'https://accreditor.example.invalid/certificates/test-cert.pdf');
      assert.equal(award.issuedOn, day);
      assert.equal((await apply(issued)).claim.revision, 1);
      assert.deepEqual(await partnerReceipt({ signedReceipt: token('revoked', 2) }), { accepted: true });
      const revoked = (await learningClaims(a, 'status', { entryId })).claim;
      assert.equal(revoked.state, 'revoked');
      assert.equal(revoked.certificateUrl, undefined);
      await assert.rejects(apply(issued), { status: 409 });
    });
    it('keeps a partial phone recording out of desktop review and survives lost acknowledgements', async () => {
      const { nativeImport } = await import('./native-import.js'),
        { recordingUploadAction } = await import('../../scribe/recording-uploads.js');
      const match = (await nativeImport(a, 'locate', { family: 'Fixture', dob: '1981-03-02' })) as {
        items: { identity: string }[];
      };
      const recordingId = randomUUID(),
        begin = {
          recordingId,
          patientId: patient,
          identity: match.items[0]!.identity,
          sourceHash: 'a'.repeat(64),
          segments: 2,
          consented: true,
        };
      assert.deepEqual(await nativeImport(a, 'begin', begin), { verified: false });
      await assert.rejects(nativeImport(a, 'begin', { ...begin, sourceHash: 'b'.repeat(64) }), {
        status: 409,
      });
      const obj = {
        bytes: 100,
        checksum: Buffer.from('c'.repeat(64), 'hex').toString('base64'),
        encrypted: true,
      };
      const store = {
        async sign() {
          return { url: 'https://example.invalid/put', headers: {} };
        },
        async inspect() {
          return obj;
        },
        async remove() {},
      };
      const keys: string[] = [];
      for (let i = 0; i < 2; i++) {
        const input = {
          recordingId,
          priorKeys: [...keys],
          sha256: 'c'.repeat(64),
          byteSize: 100,
          durationSeconds: i + 1,
        };
        const r = (await recordingUploadAction(a, 'reserve', input, store)) as unknown as {
          key: string;
          uploadId: string;
        };
        await recordingUploadAction(a, 'complete', { recordingId, uploadId: r.uploadId }, store);
        keys.push(r.key);
        if (i === 0)
          await assert.rejects(
            recordingUploadAction(
              a,
              'reconcile',
              { recordingId, patientId: patient, expectedKeys: keys },
              store,
            ),
            { status: 409 },
          );
      }
      assert.deepEqual(
        await recordingUploadAction(
          a,
          'reconcile',
          { recordingId, patientId: patient, expectedKeys: keys },
          store,
        ),
        { keys, verified: true },
      );
      assert.deepEqual(await nativeImport(a, 'begin', begin), { verified: true });
    });
    it('files a signed note with a verified FHIR receipt after an ambiguous write and rejects a different patient', async () => {
      const { fhirFiling } = await import('./fhir-filing.js');
      const dir = await mkdtemp(join(tmpdir(), 'gptdoc-fhir-')),
        config = join(dir, 'clinic.json');
      await writeFile(
        config,
        JSON.stringify([
          {
            mode: 'clinical',
            practiceId: practice,
            country: 'US',
            name: 'Synthetic EHR',
            baseUrl: 'https://fixture.invalid/fhir',
            tokenEnv: 'FHIR_TOKEN_FIXTURE',
            approvalReference: 'test',
          },
        ]),
      );
      const original = process.env.FHIR_CONNECTIONS_FILE;
      process.env.FHIR_CONNECTIONS_FILE = config;
      process.env.FHIR_TOKEN_FIXTURE = 'synthetic';
      const documents = new Map<string, { id: string; relatesTo?: { target: { reference: string } }[] }>();
      let posts = 0;
      let lose: 'before' | 'after' | null = 'after';
      const wire = mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
        assert.equal(new URL(url).origin, 'https://fixture.invalid');
        assert.equal(options.redirect, 'error');
        const path = new URL(url).pathname.split('/').pop();
        if (path === 'metadata')
          return Response.json({
            resourceType: 'CapabilityStatement',
            fhirVersion: '4.0.1',
            rest: [
              {
                mode: 'server',
                resource: [
                  {
                    type: 'DocumentReference',
                    conditionalCreate: true,
                    interaction: [{ code: 'create' }, { code: 'search-type' }],
                  },
                ],
              },
            ],
          });
        if (url.includes('/Patient/'))
          return Response.json({
            resourceType: 'Patient',
            id: path,
            name: [{ given: ['Test'], family: 'Fixture' }],
            birthDate: path === 'P1' ? '1981-03-02' : '1900-01-01',
          });
        if (url.includes('/Encounter/'))
          return Response.json({
            resourceType: 'Encounter',
            id: 'E1',
            status: 'finished',
            subject: { reference: 'Patient/P1' },
            period: { start: day },
          });
        if (options.method === 'POST') {
          posts++;
          const key = new URLSearchParams(new Headers(options.headers).get('If-None-Exist')!).get(
            'identifier',
          )!;
          assert.ok(key);
          if (lose === 'before') throw Error('synthetic unavailable EMR');
          documents.set(key, { ...JSON.parse(String(options.body)), id: 'D' + (documents.size + 1) });
          if (lose === 'after') throw Error('synthetic lost response');
          return new Response(null, { status: 201 });
        }
        const doc = documents.get(new URL(url).searchParams.get('identifier')!);
        return Response.json({
          resourceType: 'Bundle',
          type: 'searchset',
          entry: doc ? [{ resource: doc }] : [],
        });
      });
      try {
        const b = { noteId: note, patientRef: 'P1', encounterRef: 'E1' };
        await assert.rejects(fhirFiling(a, 'preview', { ...b, patientRef: 'wrong' }), { status: 409 });
        const preview = (await fhirFiling(a, 'preview', b)) as { reviewHash: string; text: string };
        assert.equal(preview.text, 'Reviewed synthetic note');
        const body = { ...b, reviewHash: preview.reviewHash, confirmed: true };
        await assert.rejects(fhirFiling(a, 'file', body), { status: 502 });
        const pending = (await fhirFiling(a, 'status', { noteId: note })) as { records: { id: string }[] };
        assert.deepEqual(
          await fhirFiling(a, 'reconcile', { filingId: pending.records[0]!.id, noteId: note }),
          { remoteId: 'D1' },
        );
        assert.deepEqual(await fhirFiling(a, 'file', body), { remoteId: 'D1' });
        assert.equal(posts, 1);
        const status = (await fhirFiling(a, 'status', { noteId: note })) as {
          records: { remoteId: string; matchesCurrent: boolean }[];
        };
        assert.equal(status.records[0]!.remoteId, 'D1');
        assert.equal(status.records[0]!.matchesCurrent, true);
        await assert.rejects(fhirFiling(a, 'status', { noteId: randomUUID() }), { status: 409 });
        const add = (text: string) =>
          db.withActor(a, (tx) =>
            tx.query(
              "INSERT INTO public.note_addenda(note_id,physician_id,body,reason) VALUES($1,$2,$3,'Correction')",
              [note, a.userId, text],
            ),
          );
        const review = () =>
          fhirFiling(a, 'preview', b) as Promise<{ reviewHash: string; text: string; earlierCopy: boolean }>;
        const file = (reviewHash: string) => fhirFiling(a, 'file', { ...b, confirmed: true, reviewHash });
        await add('First amendment');
        const amended = (await fhirFiling(a, 'status', { noteId: note })) as typeof status;
        assert.equal(amended.records[0]!.matchesCurrent, false);
        const first = await review();
        lose = 'before';
        await assert.rejects(file(first.reviewHash), { status: 502 });
        await add('Second amendment');
        const pendingCopy = await review();
        assert.equal(pendingCopy.text, first.text);
        assert.equal(pendingCopy.earlierCopy, true);
        lose = null;
        assert.deepEqual(await file(pendingCopy.reviewHash), { remoteId: 'D2' });
        const earlier = (await fhirFiling(a, 'status', { noteId: note })) as typeof status;
        assert.ok(earlier.records.every((r) => !r.matchesCurrent));
        const current = await review();
        assert.equal(current.earlierCopy, false);
        assert.match(current.text, /Second amendment/);
        assert.deepEqual(await file(current.reviewHash), { remoteId: 'D3' });
        assert.equal(
          Array.from(documents.values())[2]!.relatesTo?.[0]?.target.reference,
          'DocumentReference/D2',
        );
        assert.equal(documents.size, 3);
        const latest = (await fhirFiling(a, 'status', { noteId: note })) as typeof status;
        assert.deepEqual(latest.records.filter((r) => r.matchesCurrent).map((r) => r.remoteId), ['D3']);
      } finally {
        wire.mock.restore();
        if (original) process.env.FHIR_CONNECTIONS_FILE = original;
        else delete process.env.FHIR_CONNECTIONS_FILE;
        delete process.env.FHIR_TOKEN_FIXTURE;
        await rm(dir, { recursive: true, force: true });
      }
    });
  },
);
