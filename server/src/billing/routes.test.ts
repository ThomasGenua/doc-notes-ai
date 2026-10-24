import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';

/**
 * The OHIP batch lifecycle, end to end against the real routes and schema:
 * ready claims become one deterministic file plus a ledger row, generation is
 * never reported as submission, and nobody batches a claim they do not own.
 *
 * Requires a database, gated like disclosure.test.ts.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

const PROVIDER = {
  groupNumber: '0000',
  providerNumber: '123456',
  specialtyCode: '00',
  mohOfficeCode: 'P',
};

describe('OHIP claim batching', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let token = '';
  let otherToken = '';
  let physicianId = '';
  let otherPhysicianId = '';
  let patientId = '';
  let db: typeof import('../db.js');

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    const { issueAccessToken } = await import('../auth/tokens.js');

    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;

    physicianId = randomUUID();
    otherPhysicianId = randomUUID();
    patientId = randomUUID();
    await db.withoutActor(async (tx) => {
      for (const id of [physicianId, otherPhysicianId]) {
        await tx.query(
          `INSERT INTO public.users (id, email, email_confirmed_at)
           VALUES ($1, $2, now()) ON CONFLICT (id) DO NOTHING`,
          [id, `ohip-${id}@test.local`],
        );
      }
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name)
         VALUES ($1, $2, 'Ohip', 'Testpatient')`,
        [patientId, physicianId],
      );
    });
    token = await issueAccessToken({ userId: physicianId, email: `ohip-${physicianId}@test.local` });
    otherToken = await issueAccessToken({
      userId: otherPhysicianId,
      email: `ohip-${otherPhysicianId}@test.local`,
    });
  });

  after(async () => {
    if (api) await new Promise<void>((r) => api.close(() => r()));
    await db?.pool?.end();
  });

  /** A ready claim owned by the main physician, inserted service-side. */
  const otherPatientId = randomUUID();
  async function insertReadyClaim(overrides: { status?: string; owner?: string } = {}): Promise<string> {
    const id = randomUUID();
    const owner = overrides.owner ?? physicianId;
    await db.withoutActor(async (tx) => {
      if (owner !== physicianId) {
        // Another physician's claim needs another physician's patient —
        // patients carry an owner too.
        await tx.query(
          `INSERT INTO public.patients (id, physician_id, first_name, last_name)
           VALUES ($1, $2, 'Other', 'Patient') ON CONFLICT (id) DO NOTHING`,
          [otherPatientId, owner],
        );
      }
      await tx.query(
        `INSERT INTO public.ohip_claims
           (id, physician_id, patient_id, health_number, version_code, patient_dob,
            payment_program, payee, items, status)
         VALUES ($1, $2, $3, '9876543217', 'AB', '1980-01-31', 'HCP', 'P', $4, $5)`,
        [
          id,
          owner,
          owner === physicianId ? patientId : otherPatientId,
          JSON.stringify([
            { feeCode: 'A007A', feeCents: 3745, services: 1, serviceDate: '2026-09-04', diagnosticCode: '250' },
          ]),
          overrides.status ?? 'ready',
        ],
      );
    });
    return id;
  }

  const post = (path: string, body: unknown, auth = token) =>
    fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth}` },
      body: JSON.stringify(body),
    });

  async function claimRow(id: string): Promise<{ status: string; batch_id: string | null }> {
    return db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ status: string; batch_id: string | null }>(
        `SELECT status, batch_id FROM public.ohip_claims WHERE id = $1`,
        [id],
      );
      return rows[0]!;
    });
  }

  it('validates a claim without writing anything', async () => {
    const res = await post('/billing/ohip/validate', {
      claim: {
        healthNumber: '9876543212', // fails the check digit
        versionCode: 'AB',
        patientDob: '1980-01-31',
        paymentProgram: 'HCP',
        payee: 'P',
        items: [],
      },
    });
    assert.equal(res.status, 200);
    const { issues } = (await res.json()) as { issues: string[] };
    assert.ok(issues.some((i) => /check digit/.test(i)));
    assert.ok(issues.some((i) => /at least one/.test(i)));
  });

  it('turns ready claims into a file, a ledger row and batched statuses — atomically', async () => {
    const claimA = await insertReadyClaim();
    const claimB = await insertReadyClaim();

    const res = await post('/billing/ohip/batch', { claimIds: [claimA, claimB], provider: PROVIDER });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      batchId: string;
      fileName: string;
      fileSha256: string;
      content: string;
      claimCount: number;
      totalFeeCents: number;
    };

    // The file is the v03 shape and the hash on the ledger names those bytes.
    const lines = body.content.split('\r\n').slice(0, -1);
    assert.equal(lines[0]!.slice(0, 6), 'HEBV03');
    assert.deepEqual(
      lines.map((l) => l.slice(0, 3)),
      ['HEB', 'HEH', 'HET', 'HEH', 'HET', 'HEE'],
    );
    for (const line of lines) assert.equal(line.length, 79);
    assert.equal(
      createHash('sha256').update(body.content, 'utf8').digest('hex'),
      body.fileSha256,
    );
    assert.equal(body.claimCount, 2);
    assert.equal(body.totalFeeCents, 7490);

    // Claims moved with the ledger, not before or after it.
    for (const id of [claimA, claimB]) {
      const row = await claimRow(id);
      assert.equal(row.status, 'batched');
      assert.equal(row.batch_id, body.batchId);
    }

    // Generation is not submission.
    const batch = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ status: string; submitted_at: string | null }>(
        `SELECT status, submitted_at FROM public.ohip_claim_batches WHERE id = $1`,
        [body.batchId],
      );
      return rows[0]!;
    });
    assert.equal(batch.status, 'generated');
    assert.equal(batch.submitted_at, null);
  });

  it('increments the batch sequence per physician per day', async () => {
    // Two consecutive batches, compared to each other rather than to absolute
    // numbers: this database persists between local runs, so "the second batch
    // ever" is not a stable claim while "one more than the last" is.
    const first = await post('/billing/ohip/batch', {
      claimIds: [await insertReadyClaim()],
      provider: PROVIDER,
    });
    const second = await post('/billing/ohip/batch', {
      claimIds: [await insertReadyClaim()],
      provider: PROVIDER,
    });
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    const nameOf = (b: unknown) => (b as { fileName: string }).fileName;
    const seqOf = (name: string) => Number(name.match(/(\d{4})\.txt$/)![1]);
    const a = seqOf(nameOf(await first.json()));
    const b = seqOf(nameOf(await second.json()));
    assert.equal(b, a + 1);
  });

  it('attests an upload: batch and claims become submitted, and only once', async () => {
    const claim = await insertReadyClaim();
    const generated = await post('/billing/ohip/batch', { claimIds: [claim], provider: PROVIDER });
    const { batchId } = (await generated.json()) as { batchId: string };

    const attest = await post(`/billing/ohip/batch/${batchId}/submitted`, {});
    assert.equal(attest.status, 200);
    assert.equal((await claimRow(claim)).status, 'submitted');

    // A second attestation has nothing to attest.
    const again = await post(`/billing/ohip/batch/${batchId}/submitted`, {});
    assert.equal(again.status, 404);
  });

  it('refuses a batch containing a claim that is not ready', async () => {
    const ready = await insertReadyClaim();
    const draft = await insertReadyClaim({ status: 'draft' });
    const res = await post('/billing/ohip/batch', { claimIds: [ready, draft], provider: PROVIDER });
    assert.equal(res.status, 400);
    assert.match(((await res.json()) as { error: string }).error, /not/);
    // The ready one was not half-batched by the refusal.
    assert.equal((await claimRow(ready)).status, 'ready');
  });

  it("refuses another physician's claims without revealing they exist", async () => {
    const theirs = await insertReadyClaim({ owner: otherPhysicianId });
    const res = await post('/billing/ohip/batch', { claimIds: [theirs], provider: PROVIDER });
    assert.equal(res.status, 400);
    assert.match(((await res.json()) as { error: string }).error, /not found/i);
    assert.equal((await claimRow(theirs)).status, 'ready');
  });

  it("refuses to attest another physician's batch", async () => {
    const claim = await insertReadyClaim();
    const generated = await post('/billing/ohip/batch', { claimIds: [claim], provider: PROVIDER });
    const { batchId } = (await generated.json()) as { batchId: string };

    const res = await post(`/billing/ohip/batch/${batchId}/submitted`, {}, otherToken);
    assert.equal(res.status, 404);
  });

  it('refuses provider particulars the ministry would bounce', async () => {
    const claim = await insertReadyClaim();
    const res = await post('/billing/ohip/batch', {
      claimIds: [claim],
      provider: { ...PROVIDER, providerNumber: '12345' },
    });
    assert.equal(res.status, 400);
    assert.match(((await res.json()) as { error: string }).error, /6 digits/);
  });

  it('files a claim exactly once when two batch calls race for it', async () => {
    // The double-bill scenario from review: both calls read the claim as
    // ready, both write a file, the visit is billed twice. The advisory lock
    // plus FOR UPDATE plus the status-guarded UPDATE must let exactly one
    // through, whichever order they land in.
    const claim = await insertReadyClaim();
    const [a, b] = await Promise.all([
      post('/billing/ohip/batch', { claimIds: [claim], provider: PROVIDER }),
      post('/billing/ohip/batch', { claimIds: [claim], provider: PROVIDER }),
    ]);
    const statuses = [a.status, b.status].sort();
    assert.deepEqual(statuses, [200, 400], 'exactly one call may generate a file');

    const row = await claimRow(claim);
    assert.equal(row.status, 'batched');
    // Exactly one ledger row names this claim.
    const batchCount = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ n: string }>(
        `SELECT count(DISTINCT batch_id)::text AS n FROM public.ohip_claims WHERE id = $1`,
        [claim],
      );
      return Number(rows[0]!.n);
    });
    assert.equal(batchCount, 1);
  });

  it('stamps the file, the filename and the ledger from one clock', async () => {
    const claim = await insertReadyClaim();
    const res = await post('/billing/ohip/batch', { claimIds: [claim], provider: PROVIDER });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { batchId: string; fileName: string; content: string };

    const ledgerDate = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ d: string }>(
        `SELECT to_char(batch_date, 'YYYYMMDD') AS d FROM public.ohip_claim_batches WHERE id = $1`,
        [body.batchId],
      );
      return rows[0]!.d;
    });
    // HEB batch identification carries the date at offset 7; the filename
    // carries it after the provider number. All three must be the ledger's.
    assert.equal(body.content.slice(7, 15), ledgerDate, 'file header date must match the ledger');
    assert.match(body.fileName, new RegExp(`^HG123456\\.${ledgerDate}\\d{4}\\.txt$`));
  });

  it('refuses to move a batched claim back to ready — the re-file hole', async () => {
    const claim = await insertReadyClaim();
    const generated = await post('/billing/ohip/batch', { claimIds: [claim], provider: PROVIDER });
    assert.equal(generated.status, 200);

    // Straight at the table as the physician, the way a /data PATCH would
    // arrive — the route never sees this, so only the trigger can refuse it.
    await assert.rejects(
      db.withActor(
        { userId: physicianId, email: `ohip-${physicianId}@test.local` },
        (tx) => tx.query(`UPDATE public.ohip_claims SET status = 'ready' WHERE id = $1`, [claim]),
      ),
      /not an allowed transition/,
    );
    assert.equal((await claimRow(claim)).status, 'batched');
  });

  it('freezes a batched claim\'s content, but lets a rejected one reopen as a draft', async () => {
    const claim = await insertReadyClaim();
    const generated = await post('/billing/ohip/batch', { claimIds: [claim], provider: PROVIDER });
    assert.equal(generated.status, 200);
    const actor = { userId: physicianId, email: `ohip-${physicianId}@test.local` };

    // The file's hash describes these columns; editing them under a generated
    // file would make the ledger lie.
    await assert.rejects(
      db.withActor(actor, (tx) =>
        tx.query(`UPDATE public.ohip_claims SET items = '[]'::jsonb WHERE id = $1`, [claim]),
      ),
      /cannot be edited/,
    );

    // The legitimate lifecycle the ministry's own process requires: attest,
    // reject per the RA, reopen as a draft to fix and resubmit.
    const { batchId } = (await generated.json()) as { batchId: string };
    await post(`/billing/ohip/batch/${batchId}/submitted`, {});
    await db.withActor(actor, (tx) =>
      tx.query(`UPDATE public.ohip_claims SET status = 'rejected', disposition = 'EDT-25' WHERE id = $1`, [claim]),
    );
    await db.withActor(actor, (tx) =>
      tx.query(`UPDATE public.ohip_claims SET status = 'draft' WHERE id = $1`, [claim]),
    );
    assert.equal((await claimRow(claim)).status, 'draft');
  });

  it('refuses the unauthenticated', async () => {
    const res = await fetch(`${baseUrl}/billing/ohip/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ claim: {} }),
    });
    assert.equal(res.status, 401);
  });
});
