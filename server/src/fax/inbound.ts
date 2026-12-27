import { refuseLegacyEgress } from '../ai/legacy-egress.js';
import { createHash, randomUUID } from 'node:crypto';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { withActor, withoutActor, type Actor } from '../db.js';
import { config, isProduction } from '../config.js';
import { clinicalEndpoint, clinicalObject } from '../storage/config.js';
import { sourceIdentity } from '../documents/object.js';
import { inspectIntakePdf } from '../clinical/connected/intake-pdf.js';
import { auditSystem, writing } from '../clinical/connected/shared.js';
import { MAX_DOCUMENT_BYTES } from '../documents/extract.js';
import { normalizeFaxNumber, type InboundFax } from './provider.js';

/**
 * Inbound fax: one ingestion function for the webhook and the poller.
 *
 * The route verifies the HMAC envelope and calls this; the poller lists the
 * provider's undelivered faxes and calls the same function. Reusing one path is
 * the point â€” a second copy is where "the webhook item is filed but the polled
 * one is not" hides.
 *
 * Nothing here files to a chart. The row goes into public.document_intakes with
 * no patient column populated (there is none), state 'held', and source
 * 'efax'. Patient selection remains the existing explicit workflow.
 */

export class FaxInboundError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const endpoint = clinicalEndpoint();
const s3 = new S3Client({
  region: process.env.AWS_REGION ?? 'ca-central-1',
  ...(endpoint ? { endpoint, forcePathStyle: true } : {}),
});

const MESSAGE_ID = /^[A-Za-z0-9._-]{1,128}$/;

function objectOf(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new FaxInboundError(400, 'Invalid fax envelope.');
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new FaxInboundError(400, `Invalid fax envelope field: ${field}.`);
  }
  return value.trim();
}

/**
 * Validate the provider-agnostic inbound envelope. `event` is optional because
 * a relay may post a bare fax object; every other field is required and is
 * re-validated here even when the poller supplied it.
 */
export function parseInboundFaxEvent(value: unknown): InboundFax {
  const body = objectOf(value);
  if (body.event !== undefined && body.event !== 'inbound_fax') {
    throw new FaxInboundError(400, 'Unsupported fax webhook event.');
  }
  const providerMessageId = text(body.messageId ?? body.providerMessageId, 'messageId', 128);
  if (!MESSAGE_ID.test(providerMessageId)) {
    throw new FaxInboundError(400, 'Invalid fax provider message id.');
  }
  const from = normalizeFaxNumber(text(body.from ?? body.fromFax, 'from', 32));
  const to = normalizeFaxNumber(text(body.to ?? body.toFax, 'to', 32));
  if (!from) throw new FaxInboundError(400, 'Invalid sender fax number.');
  if (!to) throw new FaxInboundError(400, 'Invalid destination fax number.');

  const pages = body.pages;
  if (!Number.isInteger(pages) || (pages as number) < 1 || (pages as number) > 20) {
    throw new FaxInboundError(400, 'Fax page count must be between 1 and 20.');
  }

  const receivedAt = text(body.receivedAt, 'receivedAt', 64);
  const received = Date.parse(receivedAt);
  if (!Number.isFinite(received)) throw new FaxInboundError(400, 'Invalid fax received time.');

  const documentUrl = text(body.documentUrl, 'documentUrl', 2048);
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(documentUrl);
  } catch {
    throw new FaxInboundError(400, 'Invalid fax document URL.');
  }
  if (!['https:', 'http:'].includes(parsedUrl.protocol) || (parsedUrl.protocol === 'http:' && isProduction)) {
    throw new FaxInboundError(400, 'Fax document URL must use HTTPS.');
  }
  if (parsedUrl.username || parsedUrl.password) {
    throw new FaxInboundError(400, 'Fax document URL must not embed credentials.');
  }

  return {
    providerMessageId,
    fromFax: from,
    toFax: to,
    pages: pages as number,
    receivedAt: new Date(received).toISOString(),
    documentUrl: parsedUrl.toString(),
  };
}

export type FaxStatus = 'queued' | 'sent' | 'delivered' | 'failed';

export interface FaxStatusEvent {
  messageId: string;
  status: FaxStatus;
  reasonCode: string | null;
  occurredAt: string | null;
}

const STATUSES: readonly FaxStatus[] = ['queued', 'sent', 'delivered', 'failed'];

export function parseFaxStatusEvent(value: unknown): FaxStatusEvent {
  const body = objectOf(value);
  if (body.event !== undefined && body.event !== 'fax_status') {
    throw new FaxInboundError(400, 'Unsupported fax webhook event.');
  }
  const messageId = text(body.messageId ?? body.providerMessageId, 'messageId', 128);
  if (!MESSAGE_ID.test(messageId)) throw new FaxInboundError(400, 'Invalid fax provider message id.');
  if (typeof body.status !== 'string' || !STATUSES.includes(body.status as FaxStatus)) {
    throw new FaxInboundError(400, 'Fax status must be queued, sent, delivered or failed.');
  }
  let reasonCode: string | null = null;
  if (body.reasonCode !== undefined && body.reasonCode !== null) {
    reasonCode = text(body.reasonCode, 'reasonCode', 200);
  }
  let occurredAt: string | null = null;
  if (body.occurredAt !== undefined && body.occurredAt !== null) {
    const raw = text(body.occurredAt, 'occurredAt', 64);
    const parsed = Date.parse(raw);
    if (!Number.isFinite(parsed)) throw new FaxInboundError(400, 'Invalid fax status time.');
    occurredAt = new Date(parsed).toISOString();
  }
  return { messageId, status: body.status as FaxStatus, reasonCode, occurredAt };
}

/** The clinic's inbound line is the letterhead fax number printed on its mail. */
export async function resolvePhysicianByFax(toFax: string): Promise<Actor> {
  const digits = normalizeFaxNumber(toFax);
  if (!digits) throw new FaxInboundError(400, 'Invalid destination fax number.');
  const { rows } = await withoutActor((tx) =>
    tx.query<{ physician_id: string }>(
      `SELECT physician_id
         FROM public.physician_letterhead
        WHERE clinic_fax <> ''
          AND right(regexp_replace(clinic_fax, '\\D', '', 'g'), 10) = right($1, 10)
        ORDER BY physician_id
        LIMIT 2`,
      [digits],
    ),
  );
  if (rows.length === 0) {
    throw new FaxInboundError(422, 'No clinic line matches this fax destination.');
  }
  if (rows.length > 1) {
    throw new FaxInboundError(409, 'This fax destination matches more than one clinic; route it explicitly.');
  }
  return { userId: rows[0]!.physician_id, email: 'fax-inbound@local' };
}

/**
 * Where a provider-hosted fax PDF may be fetched from.
 *
 * The document URL arrives in the provider's envelope and is fetched with this
 * server's network position, so it is the one outbound request a request body
 * can name. FAX_DOCUMENT_HOSTS lists the hostnames the operator trusts; when it
 * is set no other host is fetched. When it is unset, production refuses the
 * fetch rather than guess (the caller sees 503 until a host is configured),
 * while development and tests allow public hostnames only: loopback,
 * link-local, private-network and metadata-style names are never fetched.
 */
export interface FaxDocumentPolicy {
  production: boolean;
  allowedHosts: readonly string[];
}

const PRIVATE_V4: ReadonlyArray<readonly [number, number]> = [
  [0x00000000, 8], [0x0a000000, 8], [0x64400000, 10], [0x7f000000, 8],
  [0xa9fe0000, 16], [0xac100000, 12], [0xc0a80000, 16],
];

function privateIpv4(host: string): boolean {
  const octets = host.split('.');
  if (octets.length !== 4 || octets.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return false;
  const value = octets.reduce((sum, part) => sum * 256 + Number(part), 0);
  return PRIVATE_V4.some(([base, bits]) => ((value & (0xffffffff << (32 - bits))) >>> 0) === base >>> 0);
}

function privateHostName(host: string): boolean {
  const name = host.toLowerCase();
  if (name === 'localhost' || name.endsWith('.localhost') || name.endsWith('.local') || name.endsWith('.internal')) return true;
  if (name.includes(':') || name.startsWith('[')) {
    const v6 = name.replace(/^\[|\]$/g, '');
    if (v6 === '::' || v6 === '::1') return true;
    if (/^f[cd][0-9a-f]{0,2}:/.test(v6)) return true;
    if (/^fe[89ab][0-9a-f]?:/.test(v6)) return true;
    if (v6.startsWith('::ffff:')) {
      // URL parsing rewrites an IPv4-mapped address into hex (::ffff:7f00:1).
      const rest = v6.slice('::ffff:'.length);
      if (rest.includes('.')) return privateIpv4(rest);
      const parts = rest.split(':');
      if (parts.length === 2 && parts.every((part) => /^[0-9a-f]{1,4}$/.test(part))) {
        const high = parseInt(parts[0]!, 16); const low = parseInt(parts[1]!, 16);
        return privateIpv4([high >> 8, high & 255, low >> 8, low & 255].join('.'));
      }
    }
    return false;
  }
  return privateIpv4(name);
}

/** Pure check so tests can exercise every host class without a network. */
export function faxDocumentUrl(documentUrl: string, policy: FaxDocumentPolicy): URL {
  let url: URL;
  try {
    url = new URL(documentUrl);
  } catch {
    throw new FaxInboundError(400, 'Invalid fax document URL.');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && !policy.production)) {
    throw new FaxInboundError(400, 'Fax document URL must use HTTPS.');
  }
  const host = url.hostname.toLowerCase();
  if (policy.allowedHosts.length) {
    if (!policy.allowedHosts.includes(host)) throw new FaxInboundError(400, 'The fax document host is not allowed.');
    return url;
  }
  if (policy.production) throw new FaxInboundError(503, 'The fax document host is not configured.');
  if (privateHostName(host)) throw new FaxInboundError(400, 'The fax document host is not allowed.');
  return url;
}

export interface FetchedFaxDocument {
  bytes: Buffer;
  contentType: 'application/pdf';
}

/** Fetch a provider-hosted PDF with a declared and an enforced size cap. */
export async function fetchFaxDocument(documentUrl: string): Promise<FetchedFaxDocument> {
  const url = faxDocumentUrl(documentUrl, {
    production: isProduction,
    allowedHosts: (config.FAX_DOCUMENT_HOSTS ?? '').split(',').map((host) => host.trim().toLowerCase()).filter(Boolean),
  });
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
      headers: { Accept: 'application/pdf' },
    });
  } catch {
    throw new FaxInboundError(502, 'The fax document could not be downloaded.');
  }
  if (!response.ok) throw new FaxInboundError(502, `The fax document host refused the request (${response.status}).`);

  const contentType = (response.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase();
  if (contentType !== 'application/pdf') {
    throw new FaxInboundError(415, 'The fax document host did not return a PDF.');
  }
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > MAX_DOCUMENT_BYTES) {
    throw new FaxInboundError(413, 'The inbound fax exceeds 10 MB.');
  }
  if (!response.body) throw new FaxInboundError(502, 'The fax document was empty.');

  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_DOCUMENT_BYTES) throw new FaxInboundError(413, 'The inbound fax exceeds 10 MB.');
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = Buffer.concat(chunks);
  if (!bytes.length || bytes.subarray(0, 5).toString() !== '%PDF-') {
    throw new FaxInboundError(415, 'The inbound fax is not a PDF.');
  }
  return { bytes, contentType: 'application/pdf' };
}

export interface InboundFaxDeps {
  fetchDocument?: (documentUrl: string) => Promise<FetchedFaxDocument>;
  storePdf?: (physicianId: string, messageId: string, bytes: Buffer) => Promise<string>;
  pageCount?: (bytes: Buffer) => Promise<number>;
}

async function storeInboundPdf(physicianId: string, messageId: string, bytes: Buffer): Promise<string> {
  const key = `${physicianId}/inbound-fax/${messageId}.pdf`;
  try {
    const put = await s3.send(
      new PutObjectCommand({
        ...clinicalObject(key),
        Body: bytes,
        ContentType: 'application/pdf',
        ContentLength: bytes.length,
        ServerSideEncryption: 'AES256',
        IfNoneMatch: '*',
      }),
      { abortSignal: AbortSignal.timeout(15_000) },
    );
    if (!put.ETag) throw new FaxInboundError(503, 'The inbound fax store did not return an identity.');
    return put.ETag;
  } catch (error) {
    if (error instanceof FaxInboundError) throw error;
    // A retry after a lost response finds the deterministic object already
    // there; only exact reuse is accepted, never an overwrite.
    if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 412) {
      try {
        return await sourceIdentity(key, physicianId);
      } catch {
        throw new FaxInboundError(409, 'A stored fax with this provider id differs from the retry.');
      }
    }
    throw new FaxInboundError(503, 'The inbound fax could not be stored. Nothing was queued.');
  }
}

async function pageCountOf(bytes: Buffer): Promise<number> {
  try {
    return (await inspectIntakePdf(bytes)).pageCount;
  } catch {
    throw new FaxInboundError(422, 'The inbound fax is not a static, unencrypted PDF of 1â€“20 pages.');
  }
}

async function existingIntake(physicianId: string, providerMessageId: string): Promise<string | null> {
  const { rows } = await withoutActor((tx) =>
    tx.query<{ id: string }>(
      `SELECT id FROM public.document_intakes
        WHERE physician_id = $1 AND source = 'efax' AND source_ref = $2`,
      [physicianId, providerMessageId],
    ),
  );
  return rows[0]?.id ?? null;
}

export interface InboundFaxIngestResult {
  intakeId: string;
  idempotent: boolean;
  duplicate: boolean;
  duplicateOf: string | null;
}

export async function ingestInboundFax(value: unknown, deps: InboundFaxDeps = {}): Promise<InboundFaxIngestResult> {
  const fax = parseInboundFaxEvent(value);
  const actor = await resolvePhysicianByFax(fax.toFax);

  // A provider retry names a message already ingested. Return that item
  // instead of downloading, hashing and queueing the same document twice.
  await refuseLegacyEgress(actor, 'SRFax');
  const prior = await existingIntake(actor.userId, fax.providerMessageId);
  if (prior) return { intakeId: prior, idempotent: true, duplicate: false, duplicateOf: null };

  const fetched = await (deps.fetchDocument ?? fetchFaxDocument)(fax.documentUrl);
  if (fetched.bytes.length > MAX_DOCUMENT_BYTES) {
    throw new FaxInboundError(413, 'The inbound fax exceeds 10 MB.');
  }
  const pages = await (deps.pageCount ?? pageCountOf)(fetched.bytes);
  if (!Number.isInteger(pages) || pages < 1 || pages > 20) {
    throw new FaxInboundError(422, 'The inbound fax has an unsupported page count.');
  }
  const etag = await (deps.storePdf ?? storeInboundPdf)(actor.userId, fax.providerMessageId, fetched.bytes);
  const sourceHash = createHash('sha256').update(fetched.bytes).digest('hex');
  const intakeId = randomUUID();
  const key = `${actor.userId}/inbound-fax/${fax.providerMessageId}.pdf`;

  try {
    return await withActor(actor, async (tx) => {
      await writing(tx);
      const raced = await tx.query<{ id: string }>(
        `SELECT id FROM public.document_intakes
          WHERE physician_id = $1 AND source = 'efax' AND source_ref = $2 FOR SHARE`,
        [actor.userId, fax.providerMessageId],
      );
      if (raced.rows[0]) {
        return { intakeId: raced.rows[0].id, idempotent: true, duplicate: false, duplicateOf: null };
      }

      // Exact-byte duplicates share source_hash. Serialise the lookup and the
      // insert so two deliveries cannot both decide they are the original.
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`intake-inbound:${actor.userId}:${sourceHash}`]);
      const duplicate = await tx.query<{ id: string }>(
        `SELECT id FROM public.document_intakes
          WHERE physician_id = $1 AND source_hash = $2 AND id <> $3
          ORDER BY created_at, id
          LIMIT 1`,
        [actor.userId, sourceHash, intakeId],
      );
      const duplicateOf = duplicate.rows[0]?.id ?? null;

      await tx.query(
        `INSERT INTO public.document_intakes
           (id, physician_id, file_name, source_path, source_etag, source_hash, page_count,
            source, source_ref, sender_fax, received_at, source_meta, duplicate_of_intake_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'efax', $8, $9, $10::timestamptz, $11::jsonb, $12)`,
        [
          intakeId,
          actor.userId,
          `inbound-fax-${fax.providerMessageId}.pdf`,
          key,
          etag,
          sourceHash,
          pages,
          fax.providerMessageId,
          fax.fromFax,
          fax.receivedAt,
          JSON.stringify({
            source: 'efax',
            verification: 'unverified',
            providerPages: fax.pages,
            receivedAt: fax.receivedAt,
            duplicateOf,
          }),
          duplicateOf,
        ],
      );
      await auditSystem(tx, actor.userId, 'document_intakes', 'document_intake_received', intakeId, {
        source: 'efax',
        provider_message_id: fax.providerMessageId,
        page_count: pages,
        duplicate_of: duplicateOf,
      });
      return { intakeId, idempotent: false, duplicate: Boolean(duplicateOf), duplicateOf };
    });
  } catch (error) {
    if ((error as { code?: string }).code === '23505') {
      const raced = await existingIntake(actor.userId, fax.providerMessageId);
      if (raced) return { intakeId: raced, idempotent: true, duplicate: false, duplicateOf: null };
    }
    throw error;
  }
}

const RANK: Record<string, number> = { queued: 0, sending: 1, sent: 1, failed: 1, delivered: 2 };

export interface FaxStatusResult {
  found: boolean;
  jobId: string | null;
  status: string | null;
  changed: boolean;
}

/**
 * Apply a delivery receipt to the outbound ledger. Idempotent and monotonic:
 * a late "sent" cannot walk back "delivered", and a repeated receipt writes
 * nothing. A failure is stored with the provider's reason code; it is never
 * retried here.
 */
export async function applyFaxStatus(value: unknown): Promise<FaxStatusResult> {
  const event = parseFaxStatusEvent(value);
  return withoutActor(async (tx) => {
    const { rows } = await tx.query<{ id: string; status: string; provider_reason_code: string | null }>(
      `SELECT id, status, provider_reason_code
         FROM public.fax_jobs
        WHERE provider_job_id = $1
        ORDER BY created_at DESC
        LIMIT 1
        FOR UPDATE`,
      [event.messageId],
    );
    const job = rows[0];
    if (!job) return { found: false, jobId: null, status: null, changed: false };

    const currentRank = RANK[job.status] ?? 0;
    const nextRank = RANK[event.status] ?? 0;
    let final = event.status;
    if (job.status === 'delivered' && event.status !== 'delivered') final = 'delivered';
    else if (job.status === 'failed' && event.status !== 'delivered') final = 'failed';
    else if (nextRank < currentRank) final = job.status as FaxStatus;

    // A receipt that carries no reason code must not erase one an earlier
    // receipt supplied: a late "sent" after "delivered" has nothing to say
    // about why the fax was delivered, and nulling the code loses the only
    // evidence of it.
    const reasonCode = event.reasonCode ?? job.provider_reason_code;
    const changed = final !== job.status || reasonCode !== job.provider_reason_code;
    if (changed) {
      await tx.query(
        `UPDATE public.fax_jobs
            SET status = $2,
                provider_reason_code = $3,
                provider_status_at = COALESCE($4::timestamptz, now()),
                failure_detail = CASE WHEN $2 = 'failed' THEN COALESCE($3, 'provider reported failure') ELSE failure_detail END
          WHERE id = $1`,
        [job.id, final, reasonCode, event.occurredAt],
      );
    }
    return { found: true, jobId: job.id, status: final, changed };
  });
}

