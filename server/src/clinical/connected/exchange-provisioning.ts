import { createPublicKey } from 'node:crypto';
import { z } from 'zod';
import type { Tx } from './shared.js';
const label = z.string().trim().min(1).max(240);
const article = z
  .object({
    title: label,
    citation: z.string().trim().min(1).max(1000),
    url: z
      .url()
      .max(1200)
      .refine((s) => s.startsWith('https://')),
    version: label,
    body: z.string().trim().min(1).max(400000),
  })
  .strict();
const httpsEndpoint = z
  .url()
  .max(1200)
  .refine((s) => {
    const u = new URL(s);
    return u.protocol === 'https:' && !u.username && !u.password && !u.hash && !u.search;
  });
const library = z
  .object({
    action: z.literal('publisher-import'),
    id: z.uuid(),
    practiceId: z.uuid(),
    publisher: label,
    reference: label,
    processorEndpoint: httpsEndpoint.optional(),
    previousRevision: z.number().int().min(0),
    startsOn: z.iso.date(),
    endsOn: z.iso.date(),
    articles: z.array(article).min(1).max(1000),
  })
  .strict();
export const exchangeManifest = z.discriminatedUnion('action', [
  library,
  z
    .object({
      action: z.literal('publisher-revoke'),
      id: z.uuid(),
      previousRevision: z.number().int().positive(),
    })
    .strict(),
  z
    .object({
      action: z.literal('register-issuer'),
      decisionId: z.uuid(),
      issuer: label,
      creditSystem: label,
      submissionUrl: httpsEndpoint.optional(),
      tokenEnv: z
        .string()
        .regex(/^CME_TOKEN_[A-Z0-9_]+$/)
        .optional(),
      publicKey: z.string().min(50).max(1000),
    })
    .strict(),
  z
    .object({
      action: z.literal('moderate-template'),
      id: z.uuid(),
      decision: z.enum(['published', 'declined']),
      reviewReference: label,
    })
    .strict(),
]);
export async function provisionExchange(tx: Tx, input: z.infer<typeof exchangeManifest>) {
  if (input.action === 'publisher-import') {
    if (
      input.startsOn > input.endsOn ||
      new Set(input.articles.map((a) => a.url)).size !== input.articles.length
    )
      throw Error('Check the grant dates and duplicate article URLs.');
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [input.id]);
    const prev = (
      await tx.query('SELECT revision,practice_id,publisher FROM private.publisher_grants WHERE id=$1', [
        input.id,
      ])
    ).rows[0];
    if (
      (prev?.revision ?? 0) !== input.previousRevision ||
      (prev && (prev.practice_id !== input.practiceId || prev.publisher !== input.publisher))
    )
      throw Error('Grant revision or owner changed.');
    await tx.query(
      `INSERT INTO private.publisher_grants(id,practice_id,publisher,reference,starts_on,ends_on,processor_endpoint) VALUES($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(id) DO UPDATE SET processor_endpoint=excluded.processor_endpoint,reference=excluded.reference,starts_on=excluded.starts_on,ends_on=excluded.ends_on,revoked=false,revision=publisher_grants.revision+1`,
      [
        input.id,
        input.practiceId,
        input.publisher,
        input.reference,
        input.startsOn,
        input.endsOn,
        input.processorEndpoint ?? null,
      ],
    );
    for (const a of input.articles)
      await tx.query(
        `INSERT INTO private.publisher_articles(grant_id,citation,title,url,version,body) VALUES($1,$2,$3,$4,$5,$6)
      ON CONFLICT(grant_id,url) DO UPDATE SET citation=excluded.citation,title=excluded.title,version=excluded.version,body=excluded.body`,
        [input.id, a.citation, a.title, a.url, a.version, a.body],
      );
    await tx.query('DELETE FROM private.publisher_articles WHERE grant_id=$1 AND NOT(url=ANY($2::text[]))', [
      input.id,
      input.articles.map((a) => a.url),
    ]);
    return;
  }
  if (input.action === 'publisher-revoke') {
    const changed = await tx.query(
      'UPDATE private.publisher_grants SET revoked=true,revision=revision+1 WHERE id=$1 AND revision=$2',
      [input.id, input.previousRevision],
    );
    if (!changed.rowCount) throw Error('Grant revision changed.');
    return;
  }
  if (input.action === 'register-issuer') {
    if (createPublicKey(input.publicKey).asymmetricKeyType !== 'ed25519')
      throw Error('An Ed25519 public key is required.');
    const result = await tx.query(
      `INSERT INTO private.learning_issuers(decision_id,issuer,credit_system,public_key,submission_url,token_env)
      SELECT id,$2,$3,$4,$5,$6 FROM private.learning_partner_reviews WHERE id=$1 AND decision='approved'
      ON CONFLICT(decision_id) DO NOTHING`,
      [
        input.decisionId,
        input.issuer,
        input.creditSystem,
        input.publicKey,
        input.submissionUrl ?? null,
        input.tokenEnv ?? null,
      ],
    );
    if (!result.rowCount) throw Error('Use a new approved decision to register or rotate a partner key.');
    return;
  }
  const item = (await tx.query('SELECT source_id FROM private.community_templates WHERE id=$1', [input.id]))
    .rows[0];
  if (!item) throw Error('Submission unavailable.');
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [item.source_id]);
  if (
    input.decision === 'published' &&
    (
      await tx.query(
        "SELECT 1 FROM private.community_templates WHERE source_id=$1 AND version>(SELECT version FROM private.community_templates WHERE id=$2) AND state='published'",
        [item.source_id, input.id],
      )
    ).rowCount
  )
    throw Error('A newer version is published.');
  const changed = await tx.query(
    "UPDATE private.community_templates SET state=$2,review_reference=$3 WHERE id=$1 AND state='pending'",
    [input.id, input.decision, input.reviewReference],
  );
  if (!changed.rowCount) throw Error('Only a pending submission can be moderated.');
  if (input.decision === 'published')
    await tx.query(
      "UPDATE private.community_templates SET state='withdrawn' WHERE source_id=$1 AND id<>$2 AND state='published'",
      [item.source_id, input.id],
    );
}
