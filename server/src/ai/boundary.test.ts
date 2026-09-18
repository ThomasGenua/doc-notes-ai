import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ??= 'postgres://gptdoc_api@localhost:5432/gptdoc';
process.env.JWT_SIGNING_KEY ??= 'test-signing-key-that-is-long-enough';

/**
 * Residency and consent copy, without a database.
 *
 * The production 503 is covered against a live gateway in
 * clinical-boundary.test.ts. This file also proves that residency cannot be
 * claimed when no inference endpoint is configured.
 */

describe('gateway residency', () => {
  it('refuses to claim Canadian residency without a configured endpoint', async () => {
    const priorUrl = process.env.AI_GATEWAY_URL;
    const priorFlag = process.env.AI_GATEWAY_RESIDES_IN_CANADA;
    delete process.env.AI_GATEWAY_URL;
    process.env.AI_GATEWAY_RESIDES_IN_CANADA = 'true';
    // config is imported once; flip the parsed field the way the boundary
    // suite does, after importing.
    const { config } = await import('../config.js');
    const { gatewayResidesInCanada, gatewayHost, boundaryPublicState } = await import('./boundary.js');
    const prior = config.AI_GATEWAY_RESIDES_IN_CANADA;
    config.AI_GATEWAY_RESIDES_IN_CANADA = true;
    try {
      assert.equal(gatewayHost(), '');
      assert.equal(gatewayResidesInCanada(), false);
      assert.equal(boundaryPublicState().defaultGateway, false);
      assert.equal(boundaryPublicState().residesInCanada, false);
      assert.equal(boundaryPublicState().consentKind, 'cross-border');
      assert.match(boundaryPublicState().consentNotice, /outside Canada/);
      assert.equal(boundaryPublicState().consentNoticeVersion, '2026-08-24');
    } finally {
      config.AI_GATEWAY_RESIDES_IN_CANADA = prior;
      if (priorUrl === undefined) delete process.env.AI_GATEWAY_URL;
      else process.env.AI_GATEWAY_URL = priorUrl;
      if (priorFlag === undefined) delete process.env.AI_GATEWAY_RESIDES_IN_CANADA;
      else process.env.AI_GATEWAY_RESIDES_IN_CANADA = priorFlag;
    }
  });

  it('honours the flag for a host that is not the default gateway', async () => {
    const priorUrl = process.env.AI_GATEWAY_URL;
    process.env.AI_GATEWAY_URL = 'https://ai.example.ca/v1/chat/completions';
    const { config } = await import('../config.js');
    const { gatewayResidesInCanada } = await import('./boundary.js');
    const prior = config.AI_GATEWAY_RESIDES_IN_CANADA;
    config.AI_GATEWAY_RESIDES_IN_CANADA = true;
    try {
      assert.equal(gatewayResidesInCanada(), true);
      config.AI_GATEWAY_RESIDES_IN_CANADA = false;
      assert.equal(gatewayResidesInCanada(), false);
    } finally {
      config.AI_GATEWAY_RESIDES_IN_CANADA = prior;
      if (priorUrl === undefined) delete process.env.AI_GATEWAY_URL;
      else process.env.AI_GATEWAY_URL = priorUrl;
    }
  });
});

describe('encounter-consent request flag', () => {
  it('refuses a scribe function without aiConsent, and ignores the flag on others', async () => {
    const { requestConsentRefusal } = await import('./consent.js');
    assert.match(requestConsentRefusal({}, true) ?? '', /aiConsent/);
    assert.equal(requestConsentRefusal({ aiConsent: true }, true), null);
    assert.equal(requestConsentRefusal({}, false), null);
  });
});
