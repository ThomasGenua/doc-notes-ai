import { createPublicKey, randomUUID, verify } from 'node:crypto';
import { z } from 'zod';
import type { QueryResultRow } from 'pg';
import { withoutActor, type Actor, type Executor } from '../../db.js';
import { regionalPractice } from '../../account/workspace-region.js';
import { practiceTransaction } from './practice-work.js';
import { digest, id, parse, WorkflowError } from './shared.js';

const receipt = z
  .object({
    aud: z.literal('gptdoc-learning-claim-v1'),
    iss: z.string().min(1).max(160),
    claimId: id,
    packetHash: z.string().regex(/^[a-f0-9]{64}$/),
    certificate: z.string().trim().min(1).max(160),
    certificateUrl: z
      .url()
      .max(2048)
      .refine((value) => {
        const url = new URL(value);
        return url.protocol === 'https:' && !url.username && !url.password;
      })
      .optional(),
    state: z.enum(['issued', 'revoked']),
    revision: z.number().int().positive().max(2147483647),
    credits: z.number().positive().max(1000).multipleOf(0.01),
    creditSystem: z.string().min(1).max(160),
    issuedOn: z.iso.date(),
  })
  .strict();
export function verifyLearningReceipt(token: string, pem: string) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3 || parts.some((p) => !p || !/^[A-Za-z0-9_-]+$/.test(p))) throw Error();
    const [header, payload, signature] = parts as [string, string, string];
    z.object({ alg: z.literal('EdDSA'), typ: z.literal('JWT').optional() })
      .strict()
      .parse(JSON.parse(Buffer.from(header, 'base64url').toString()));
    const key = createPublicKey(pem);
    if (
      key.asymmetricKeyType !== 'ed25519' ||
      !verify(null, Buffer.from(header + '.' + payload), key, Buffer.from(signature, 'base64url'))
    )
      throw Error();
    return receipt.parse(JSON.parse(Buffer.from(payload, 'base64url').toString()));
  } catch {
    throw new WorkflowError(422, 'The accreditor signature or receipt fields could not be verified.');
  }
}
const claimFields = 'id,packet,state,certificate,credits::float8,revision,signed_receipt AS "signedReceipt"';
const readClaim =
  'SELECT ' +
  claimFields +
  ',(SELECT public_key FROM private.learning_issuers WHERE decision_id=private.learning_claims.decision_id) AS issuer_key FROM private.learning_claims';
function presentClaim(row: QueryResultRow): QueryResultRow {
  const { issuer_key, ...claim } = row;
  if (claim.state === 'issued' && claim.signedReceipt) {
    const signed = verifyLearningReceipt(claim.signedReceipt, issuer_key);
    return { ...claim, issuedOn: signed.issuedOn, certificateUrl: signed.certificateUrl ?? null };
  }
  return claim;
}
export async function learningClaims(actor: Actor, action: string, raw: unknown) {
  if (action === 'submit') {
    const b = parse(z.object({ id, confirmed: z.literal(true) }).strict(), raw);
    const claim = await practiceTransaction(
      actor,
      async (tx) =>
        (
          await tx.query(
            `SELECT c.packet,i.submission_url,i.token_env FROM private.learning_claims c
      JOIN private.learning_issuers i ON i.decision_id=c.decision_id JOIN private.learning_partner_reviews r ON r.id=i.decision_id
      WHERE c.id=$1 AND c.physician_id=$2 AND c.state='requested' AND r.decision='approved'
      AND public.clinic_today() BETWEEN r.starts_on AND r.ends_on AND NOT EXISTS (SELECT 1 FROM private.learning_partner_reviews newer
        WHERE newer.practice_id=r.practice_id AND newer.country=r.country AND newer.version>r.version)`,
            [b.id, actor.userId],
          )
        ).rows[0],
    );
    if (!claim?.submission_url || (claim.token_env && !process.env[claim.token_env]))
      throw new WorkflowError(
        409,
        'Direct submission is unavailable for this claim. Use the program submission channel.',
      );
    try {
      const result = await fetch(claim.submission_url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': b.id,
          ...(claim.token_env && { Authorization: 'Bearer ' + process.env[claim.token_env] }),
        },
        body: JSON.stringify(claim.packet),
      });
      await result.body?.cancel();
      if (!result.ok) throw Error();
    } catch {
      throw new WorkflowError(502, 'Delivery was not confirmed. Retry with the same claim reference.');
    }
    return { submitted: true };
  }
  return practiceTransaction(actor, async (tx) => {
    if (action === 'request' || action === 'status') {
      const b = parse(z.object({ entryId: id }).strict(), raw);
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['claim:' + b.entryId]);
      const existing = (
        await tx.query(readClaim + ' WHERE entry_id=$1 AND physician_id=$2', [b.entryId, actor.userId])
      ).rows[0];
      if (existing || action === 'status') return { claim: existing ? presentClaim(existing) : null };
      const clinic = await regionalPractice(tx, actor);
      if (!clinic || !['owner', 'provider', 'admin'].includes(clinic.role))
        throw new WorkflowError(403, 'An eligible clinic membership is required.');
      const entry = (
        await tx.query(
          `SELECT c.content FROM public.practice_work_configs c
        JOIN public.workbench_library l ON l.id::text=c.content->>'libraryId' AND l.physician_id=c.physician_id
        AND l.hash=c.content->>'libraryHash' AND NOT l.withdrawn
        WHERE c.id=$1 AND c.physician_id=$2 AND c.kind='research-learning' AND c.content->>'archived'='false'
        AND c.content->>'noPatientData'='true' AND (c.content->>'minutes')::int BETWEEN 1 AND 480`,
          [b.entryId, actor.userId],
        )
      ).rows[0]?.content;
      if (!entry)
        throw new WorkflowError(
          409,
          'An active learning entry with its reviewed evidence source is required.',
        );
      const program = (
        await tx.query(
          `WITH latest AS (SELECT * FROM private.learning_partner_reviews WHERE practice_id=$1 AND country=$2 ORDER BY version DESC LIMIT 1)
        SELECT r.id,r.partner,r.program,r.reference,i.issuer,i.credit_system,i.submission_url FROM latest r JOIN private.learning_issuers i ON i.decision_id=r.id
        WHERE r.decision='approved' AND public.clinic_today() BETWEEN r.starts_on AND r.ends_on AND $3::date BETWEEN r.starts_on AND r.ends_on`,
          [clinic.id, clinic.country, entry.learnedOn],
        )
      ).rows[0];
      if (!program)
        throw new WorkflowError(
          409,
          'No accredited program with a registered issuer covers this activity and date.',
        );
      const claimId = randomUUID();
      const packet = {
        protocol: 'gptdoc-learning-claim-v1',
        claimId,
        learnerId: actor.userId,
        program: program.program,
        partner: program.partner,
        programReference: program.reference,
        issuer: program.issuer,
        directSubmission: !!program.submission_url,
        creditSystem: program.credit_system,
        learnedOn: entry.learnedOn,
        minutes: entry.minutes,
        evidence: entry.sourceUrl,
        evidenceVersion: entry.sourceVersion,
        activity: 'Evidence appraisal',
      };
      const saved = await tx.query(
        'INSERT INTO private.learning_claims(id,physician_id,entry_id,decision_id,packet) VALUES($1,$2,$3,$4,$5::jsonb) RETURNING ' +
          claimFields,
        [
          claimId,
          actor.userId,
          b.entryId,
          program.id,
          JSON.stringify({ ...packet, packetHash: digest(packet) }),
        ],
      );
      return { claim: saved.rows[0] };
    }
    if (action !== 'receipt') throw new WorkflowError(404, 'Unknown credit claim action.');
    const b = parse(z.object({ id, signedReceipt: z.string().min(40).max(10000) }).strict(), raw);
    await applyReceipt(tx, b.id, b.signedReceipt, actor.userId);
    return {
      claim: presentClaim((await tx.query(readClaim + ' WHERE id=$1', [b.id])).rows[0]!),
    };
  });
}

async function applyReceipt(tx: Executor, claimId: string, token: string, owner: string | null) {
  const row = (
    await tx.query(
      `SELECT c.*,i.public_key,i.issuer,i.credit_system,r.starts_on::text,r.ends_on::text,
      public.clinic_today()::text AS today, (r.decision='approved' AND NOT EXISTS (
        SELECT 1 FROM private.learning_partner_reviews later WHERE later.practice_id=r.practice_id AND later.country=r.country AND later.version>r.version)) AS current
      FROM private.learning_claims c JOIN private.learning_issuers i ON i.decision_id=c.decision_id
      JOIN private.learning_partner_reviews r ON r.id=i.decision_id WHERE c.id=$1 AND ($2::uuid IS NULL OR c.physician_id=$2) FOR UPDATE OF c`,
      [claimId, owner],
    )
  ).rows[0];
  if (!row) throw new WorkflowError(404, 'Credit claim unavailable.');
  const signed = verifyLearningReceipt(token, row.public_key);
  if (
    signed.claimId !== claimId ||
    signed.packetHash !== row.packet.packetHash ||
    signed.iss !== row.issuer ||
    signed.creditSystem !== row.credit_system ||
    signed.issuedOn < row.packet.learnedOn ||
    signed.issuedOn > row.today ||
    (row.certificate && row.certificate !== signed.certificate)
  )
    throw new WorkflowError(409, 'This receipt belongs to a different claim, date or program.');
  if (row.signed_receipt !== token) {
    if (
      signed.revision <= row.revision ||
      row.state === 'revoked' ||
      (signed.state === 'issued' &&
        (!row.current || signed.issuedOn < row.starts_on || signed.issuedOn > row.ends_on))
    )
      throw new WorkflowError(409, 'This receipt is stale or the accredited program is no longer eligible.');
    await tx.query(
      'UPDATE private.learning_claims SET state=$2,certificate=$3,credits=$4,revision=$5,signed_receipt=$6 WHERE id=$1',
      [claimId, signed.state, signed.certificate, signed.credits, signed.revision, token],
    );
  }
}

// The unsigned claim ID is a lookup hint only. applyReceipt verifies the pinned issuer key and packet before updating.
export async function partnerReceipt(raw: unknown) {
  const b = parse(z.object({ signedReceipt: z.string().min(40).max(10000) }).strict(), raw);
  let claimId: string;
  try {
    claimId = id.parse(
      JSON.parse(Buffer.from(b.signedReceipt.split('.')[1] ?? '', 'base64url').toString()).claimId,
    );
  } catch {
    throw new WorkflowError(422, 'Receipt could not be verified.');
  }
  try {
    await withoutActor((tx) => applyReceipt(tx, claimId, b.signedReceipt, null));
  } catch {
    throw new WorkflowError(422, 'Receipt could not be applied to the referenced claim.');
  }
  return { accepted: true };
}
