import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FaxProvider, InboundFax } from './provider.js';
import { pollInboundFaxes } from './poller.js';

/**
 * The fallback path: no provider must say "skipped", not "zero faxes", and a
 * provider's list must be handed to the same ingestion function the webhook
 * uses. No network and no database here.
 */

const ITEM: InboundFax = {
  providerMessageId: 'synthetic-msg-1',
  fromFax: '9055550100',
  toFax: '4165550101',
  pages: 1,
  receivedAt: '2026-11-26T12:00:00.000Z',
  documentUrl: 'https://fax.example.test/doc/1.pdf',
};

function provider(list: InboundFax[]): FaxProvider {
  return {
    name: 'srfax',
    send: async () => ({ ok: true, providerJobId: 'unused' }),
    listInbound: async () => list,
  };
}

describe('inbound fax poller', () => {
  it('is a no-op that says why when no provider is configured', async () => {
    const result = await pollInboundFaxes({ provider: null });
    assert.equal(result.skipped, true);
    assert.match(result.reason ?? '', /FAX_PROVIDER/);
    assert.equal(result.seen, 0);
  });

  it('does not claim an empty inbox when the adapter has no listing', async () => {
    const result = await pollInboundFaxes({
      provider: { name: 'srfax', send: async () => ({ ok: true }) },
    });
    assert.equal(result.skipped, true);
    assert.match(result.reason ?? '', /does not expose an inbound listing/);
  });

  it('feeds every listed fax through the same ingestion function', async () => {
    const ingested: string[] = [];
    const result = await pollInboundFaxes({
      provider: provider([
        ITEM,
        { ...ITEM, providerMessageId: 'synthetic-msg-2' },
        { ...ITEM, providerMessageId: 'synthetic-msg-3' },
      ]),
      ingest: async (item) => {
        ingested.push(item.providerMessageId);
        return {
          intakeId: `intake-${item.providerMessageId}`,
          idempotent: item.providerMessageId === 'synthetic-msg-3',
          duplicate: item.providerMessageId === 'synthetic-msg-2',
        };
      },
    });
    assert.deepEqual(ingested, ['synthetic-msg-1', 'synthetic-msg-2', 'synthetic-msg-3']);
    assert.equal(result.skipped, false);
    assert.equal(result.seen, 3);
    assert.equal(result.ingested, 2);
    assert.equal(result.duplicates, 1);
    assert.equal(result.idempotent, 1);
    assert.equal(result.failed, 0);
  });

  it('reports a failed item without hiding later ones', async () => {
    const result = await pollInboundFaxes({
      provider: provider([ITEM, { ...ITEM, providerMessageId: 'synthetic-msg-2' }]),
      ingest: async (item) => {
        if (item.providerMessageId === 'synthetic-msg-1') throw new Error('synthetic failure');
        return { intakeId: 'intake-2', idempotent: false, duplicate: false };
      },
    });
    assert.equal(result.failed, 1);
    assert.equal(result.ingested, 1);
    assert.match(result.reason ?? '', /could not be ingested/);
  });
});
