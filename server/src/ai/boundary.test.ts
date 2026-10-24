import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ??= 'postgres://gptdoc_api@localhost:5432/gptdoc';
process.env.JWT_SIGNING_KEY ??= 'test-signing-key-that-is-long-enough';

/**
 * Residency and consent copy, without a database.
 *
 * The production 503 is covered against a live gateway in
 * clinical-boundary.test.ts. This file holds the cheaper claim: the default
 * Lovable host cannot be declared Canadian, and a request without aiConsent
 * is refused before anyone talks to Postgres.
 */

describe('gateway residency', () => {
  it('refuses to treat the default Lovable host as Canadian', async () => {
    const priorUrl = process.env.AI_GATEWAY_URL;
    const priorFlag = process.env.AI_GATEWAY_RESIDES_IN_CANADA;
    process.env.AI_GATEWAY_URL = 'https://ai.gateway.lovable.dev/v1/chat/completions';
    process.env.AI_GATEWAY_RESIDES_IN_CANADA = 'true';
    // config is imported once; flip the parsed field the way the boundary
    // suite does, after importing.
    const { config } = await import('../config.js');
    const { gatewayResidesInCanada, gatewayHost, boundaryPublicState } = await import('./boundary.js');
    const prior = config.AI_GATEWAY_RESIDES_IN_CANADA;
    config.AI_GATEWAY_RESIDES_IN_CANADA = true;
    try {
      assert.equal(gatewayHost(), 'ai.gateway.lovable.dev');
      assert.equal(gatewayResidesInCanada(), false);
      assert.equal(boundaryPublicState().defaultGateway, true);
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

describe('clinical functions flag in the public boundary state', () => {
  it('reports whether the clinical-decision functions can run, so the client can hide what would only 403', async () => {
    const { config } = await import('../config.js');
    const { boundaryPublicState } = await import('./boundary.js');
    const prior = config.AI_CLINICAL_FUNCTIONS_ENABLED;
    try {
      config.AI_CLINICAL_FUNCTIONS_ENABLED = false;
      assert.equal(boundaryPublicState().clinicalFunctionsEnabled, false);
      config.AI_CLINICAL_FUNCTIONS_ENABLED = true;
      assert.equal(boundaryPublicState().clinicalFunctionsEnabled, true);
    } finally {
      config.AI_CLINICAL_FUNCTIONS_ENABLED = prior;
    }
  });
});
