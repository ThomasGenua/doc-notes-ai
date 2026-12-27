import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

import {
  claimIdentityKey,
  matchRemittanceLines,
  parseBatchEdit,
  parseRemittance,
  remittanceKind,
  SYNTHETIC_REMITTANCE_FORMAT,
  type MatchableClaim,
  type RemittanceLine,
} from './remittance.js';

/**
 * The reconciliation half of the OHIP loop.
 *
 * The parser tests run everywhere. The route tests need a database and are
 * gated like routes.test.ts: they prove a re-import is a no-op, that matching
 * counts matched/unmatched/ambiguous without assigning a guess, that a billed
 * visit is excluded from signed-unbilled, and that another practice sees none
 * of it.
 *
 * Every patient, card and amount below is synthetic.
 */

const RA_TEXT = readFileSync(new URL('./fixtures/synthetic-remittance.json', import.meta.url), 'utf8');
const BATCH_EDIT_TEXT = readFileSync(
  new URL('./fixtures/synthetic-batch-edit.json', import.meta.url),
  'utf8',
);

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('synthetic remittance parser', () => {
  it('accepts the documented synthetic sample', () => {
    const parsed = parseRemittance(RA_TEXT);
    assert.equal(parsed.kind, 'ra');
    assert.equal(parsed.period, '202609');
    assert.equal(parsed.lines.length, 3);
    assert.deepEqual(parsed.warnings, []);
    assert.deepEqual(parsed.lines[0], {
      sourcePosition: 1,
      healthNumber: '9876543217',
      serviceDate: '2026-09-04',
      feeCode: 'A007A',
      submittedCents: 3745,
      paidCents: 3745,
      adjustmentCents: 0,
    });
  });

  it('rejects a file whose header is not the documented format', () => {
    const wrong = RA_TEXT.replace(SYNTHETIC_REMITTANCE_FORMAT, 'MCEDT/RA/v1');
    assert.throws(() => parseRemittance(wrong), /Unrecognised remittance header/);
  });

  it('refuses a batch edit report at the remittance-advice door, and the reverse', () => {
    assert.throws(() => parseRemittance(BATCH_EDIT_TEXT), /kind is not ra/);
    assert.throws(() => parseBatchEdit(RA_TEXT), /kind is not batch_edit/);
  });

  it('names the document kind only from the documented header', () => {
    assert.equal(remittanceKind(RA_TEXT), 'ra');
    assert.equal(remittanceKind(BATCH_EDIT_TEXT), 'batch_edit');
    assert.throws(() => remittanceKind('{}'), /Unrecognised remittance header/);
  });

  it('keys batch edit errors by the identity the batch writer embeds', () => {
    const parsed = parseBatchEdit(BATCH_EDIT_TEXT);
    assert.equal(parsed.lines.length, 2);
    const key = claimIdentityKey({
      healthNumber: '9876543217',
      serviceDate: '2026-09-04',
      feeCode: 'K030A',
    });
    assert.deepEqual(parsed.errors[key], [
      {
        rejectionCode: 'A4',
        rejectionText: 'Synthetic rejection: service not eligible as submitted',
      },
    ]);
  });

  it('rejects a value that is not a real calendar date', () => {
    const notADate = RA_TEXT.replace('2026-09-04', '2026-02-31');
    const parsed = parseRemittance(notADate);
    assert.equal(parsed.lines.length, 2);
    assert.ok(parsed.warnings.some((warning) => /service date/.test(warning)));
    assert.deepEqual(parsed.lines.map((l) => l.sourcePosition), [2, 3]);
  });
});

describe('remittance matching', () => {
  const line = (overrides: Partial<RemittanceLine> = {}): RemittanceLine => ({
    healthNumber: '9876543217',
    serviceDate: '2026-09-04',
    feeCode: 'A007A',
    submittedCents: 3745,
    paidCents: 3745,
    adjustmentCents: 0,
    ...overrides,
  });

  const claim = (id: string, feeCode = 'A007A', serviceDate = '2026-09-04'): MatchableClaim => ({
    id,
    healthNumber: '9876543217',
    items: [{ feeCode, serviceDate }],
  });

  it('counts one candidate as matched, none as unmatched, several as ambiguous', () => {
    const matched = matchRemittanceLines([line()], [claim('c1')]);
    assert.equal(matched[0]!.matchStatus, 'matched');
    assert.equal(matched[0]!.claimId, 'c1');

    const unmatched = matchRemittanceLines([line({ feeCode: 'A001A' })], [claim('c1')]);
    assert.equal(unmatched[0]!.matchStatus, 'unmatched');
    assert.equal(unmatched[0]!.claimId, null);

    const ambiguous = matchRemittanceLines([line()], [claim('c1'), claim('c2')]);
    assert.equal(ambiguous[0]!.matchStatus, 'ambiguous');
    assert.equal(ambiguous[0]!.claimId, null, 'an ambiguous line is never silently assigned');
  });

  it('counts a repeated identical item on one claim once, not as ambiguity', () => {
    const repeated: MatchableClaim = {
      id: 'c1',
      healthNumber: '9876543217',
      items: [
        { feeCode: 'A007A', serviceDate: '2026-09-04' },
        { feeCode: 'A007A', serviceDate: '2026-09-04' },
      ],
    };
    assert.equal(matchRemittanceLines([line()], [repeated])[0]!.matchStatus, 'matched');
  });
});

describe('OHIP remittance routes', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let token = '';
  let otherToken = '';
  let physicianId = '';
  let otherPhysicianId = '';
  let patientId = '';
  let claimId = '';
  let db: typeof import('../db.js');

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    const { issueAccessToken } = await import('../auth/tokens.js');

    api = createServer(buildApp());
    await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;

    physicianId = randomUUID();
    otherPhysicianId = randomUUID();
    patientId = randomUUID();
    const billedNoteId = randomUUID();
    const unbilledNoteId = randomUUID();

    await db.withoutActor(async (tx) => {
      for (const id of [physicianId, otherPhysicianId]) {
        await tx.query(
          `INSERT INTO public.users (id, email, email_confirmed_at)
           VALUES ($1, $2, now()) ON CONFLICT (id) DO NOTHING`,
          [id, `remit-${id}@test.local`],
        );
      }
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name)
         VALUES ($1, $2, 'Remit', 'Testpatient')`,
        [patientId, physicianId],
      );
      // One signed visit that is billed (through claimId below) and one that is
      // not: the reconciliation must count only the second.
      for (const noteId of [billedNoteId, unbilledNoteId]) {
        await tx.query(
          `INSERT INTO public.patient_notes
             (id, physician_id, patient_id, patient_name, created_at, signed_at)
           VALUES ($1, $2, $3, 'Remit Testpatient', '2026-09-04T15:00:00Z', '2026-09-04T15:30:00Z')`,
          [noteId, physicianId, patientId],
        );
      }

      claimId = randomUUID();
      const items = (feeCode: string) =>
        JSON.stringify([{ feeCode, feeCents: 3745, services: 1, serviceDate: '2026-09-04' }]);
      // A007A has exactly one claim; K030A has two, so the RA line for it must
      // be ambiguous. A001A has none.
      const claims: Array<[string, string, string | null]> = [
        [claimId, 'A007A', billedNoteId],
        [randomUUID(), 'K030A', null],
        [randomUUID(), 'K030A', null],
      ];
      for (const [id, feeCode, noteId] of claims) {
        await tx.query(
          `INSERT INTO public.ohip_claims
             (id, physician_id, patient_id, note_id, health_number, version_code, patient_dob,
              payment_program, payee, items, status)
           VALUES ($1, $2, $3, $4, '9876543217', 'AB', '1980-01-31', 'HCP', 'P', $5, 'submitted')`,
          [id, physicianId, patientId, noteId, items(feeCode)],
        );
      }
    });

    token = await issueAccessToken({ userId: physicianId, email: `remit-${physicianId}@test.local` });
    otherToken = await issueAccessToken({
      userId: otherPhysicianId,
      email: `remit-${otherPhysicianId}@test.local`,
    });
  });

  after(async () => {
    if (api) await new Promise<void>((resolve) => api.close(() => resolve()));
    await db?.pool?.end();
  });

  const postText = (text: string, auth = token) =>
    fetch(`${baseUrl}/billing/ohip/remittances`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain; charset=utf-8', Authorization: `Bearer ${auth}` },
      body: text,
    });

  const reconciliation = async (auth = token, period = '202609') => {
    const response = await fetch(`${baseUrl}/billing/ohip/reconciliation?period=${period}`, {
      headers: { Authorization: `Bearer ${auth}` },
    });
    assert.equal(response.status, 200);
    return response.json() as Promise<{
      period: string;
      totals: { paidCents: number; rejectedCents: number; adjustedCents: number };
      counts: { lines: number; matched: number; unmatched: number; ambiguous: number };
      topRejectionCodes: { code: string; count: number }[];
      signedUnbilled: { count: number; notes: unknown[] };
    }>;
  };

  it('imports the synthetic advice and records matched, ambiguous and unmatched lines', async () => {
    const response = await postText(RA_TEXT);
    assert.equal(response.status, 200);
    const body = (await response.json()) as {
      imported: boolean;
      lineCount: number;
      matchedCount: number;
      unmatchedCount: number;
      ambiguousCount: number;
    };
    assert.equal(body.imported, true);
    assert.equal(body.lineCount, 3);
    assert.equal(body.matchedCount, 1);
    assert.equal(body.ambiguousCount, 1);
    assert.equal(body.unmatchedCount, 1);

    const state = await reconciliation();
    assert.deepEqual(state.counts, { lines: 3, matched: 1, unmatched: 1, ambiguous: 1 });
    assert.equal(state.totals.paidCents, 3745 + 4200);
    assert.equal(state.totals.adjustedCents, -800);
    assert.equal(state.totals.rejectedCents, 4000 + 5000, 'submitted value of the two rejected lines');
    assert.deepEqual(
      state.topRejectionCodes.map(({ code, count }) => ({ code, count })),
      [
        { code: 'A4', count: 1 },
        { code: 'AD', count: 1 },
      ],
    );
  });

  it('treats a re-import of the same bytes as a no-op', async () => {
    const response = await postText(RA_TEXT);
    assert.equal(response.status, 200);
    const body = (await response.json()) as {
      imported: boolean;
      lineCount: number;
      matchedCount: number;
      unmatchedCount: number;
      ambiguousCount: number;
    };
    assert.equal(body.imported, false);
    assert.equal(body.lineCount, 3);

    const rows = await db.withoutActor(async (tx) => {
      const { rows: counted } = await tx.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM public.ohip_remittance_lines WHERE physician_id = $1`,
        [physicianId],
      );
      return counted[0]!.count;
    });
    assert.equal(rows, '3', 'a second import must not add lines');
  });

  it('excludes an already-billed visit from signed-unbilled', async () => {
    const state = await reconciliation();
    assert.equal(state.signedUnbilled.count, 1, 'only the visit with no claim counts');
    assert.equal(state.signedUnbilled.notes.length, 1);
  });

  it('does not expose one practice’s remittance to another, or match its claims', async () => {
    const before = await reconciliation(otherToken);
    assert.deepEqual(before.counts, { lines: 0, matched: 0, unmatched: 0, ambiguous: 0 });
    assert.equal(before.signedUnbilled.count, 0);

    const response = await postText(RA_TEXT, otherToken);
    assert.equal(response.status, 200);
    const body = (await response.json()) as { imported: boolean; matchedCount: number; unmatchedCount: number };
    assert.equal(body.imported, true, 'the unique key is per physician, not global');
    assert.equal(body.matchedCount, 0, 'another practice’s claims are never candidates');
    assert.equal(body.unmatchedCount, 3);

    const own = await reconciliation();
    assert.equal(own.counts.matched, 1, 'the first practice’s reconciliation is unchanged');
  });

  it('refuses another file shape at the same access rule', async () => {
    const response = await postText('{"format":"not-ours"}');
    assert.equal(response.status, 400);
  });

  it('rejects a missing or malformed period', async () => {
    const response = await fetch(`${baseUrl}/billing/ohip/reconciliation?period=2026-09`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 400);
  });
});
