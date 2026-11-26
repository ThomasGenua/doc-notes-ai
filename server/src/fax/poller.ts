import type { FaxProvider, InboundFax } from './provider.js';

/**
 * Poller fallback for a missed inbound webhook.
 *
 * The list is the provider's, the ingestion is the same function the webhook
 * calls. No second queue, no second filing rule. With no provider configured
 * the result says so instead of reporting a quiet zero: an operator reading
 * scheduled_job_runs should be able to tell "nothing arrived" from "we are not
 * polling".
 */

export interface PollInboundResult {
  skipped: boolean;
  reason: string | null;
  seen: number;
  ingested: number;
  duplicates: number;
  idempotent: number;
  failed: number;
}

export interface PollInboundDeps {
  provider?: FaxProvider | null;
  ingest?: (item: InboundFax) => Promise<{ intakeId: string; idempotent: boolean; duplicate: boolean }>;
}

export async function pollInboundFaxes(deps: PollInboundDeps = {}): Promise<PollInboundResult> {
  // Resolve lazily so "no provider" is a pure, testable path; nothing about
  // DATABASE_URL or the rest of the server is touched in that case.
  const provider = deps.provider !== undefined ? deps.provider : (await import('./current.js')).faxProvider();
  if (!provider) {
    return { skipped: true, reason: 'FAX_PROVIDER is not configured', seen: 0, ingested: 0, duplicates: 0, idempotent: 0, failed: 0 };
  }
  if (!provider.listInbound) {
    return {
      skipped: true,
      reason: 'the configured fax provider does not expose an inbound listing',
      seen: 0,
      ingested: 0,
      duplicates: 0,
      idempotent: 0,
      failed: 0,
    };
  }

  const items = await provider.listInbound();
  const ingest = deps.ingest ?? (await import('./inbound.js')).ingestInboundFax;
  let ingested = 0;
  let duplicates = 0;
  let idempotent = 0;
  let failed = 0;

  for (const item of items) {
    try {
      const result = await ingest(item);
      if (result.idempotent) idempotent++;
      if (result.duplicate) duplicates++;
      if (!result.idempotent) ingested++;
    } catch {
      // One malformed fax must not hide the rest of the inbox. The count is
      // surfaced so the scheduler records a failure for retry.
      failed++;
    }
  }

  if (failed) {
    // The caller (the scheduled job) turns this into a failure so the next tick
    // retries. Returning the counts here keeps the reason readable.
    return { skipped: false, reason: `${failed} item(s) could not be ingested`, seen: items.length, ingested, duplicates, idempotent, failed };
  }
  return { skipped: false, reason: null, seen: items.length, ingested, duplicates, idempotent, failed };
}
