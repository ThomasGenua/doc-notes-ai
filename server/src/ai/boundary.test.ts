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
  it('fails closed in production and reports the local default chat host', async () => {
    const { config } = await import('../config.js');
    const { dataBoundaryRefusal, boundaryPublicState } = await import('./boundary.js');
    const prior = { env: config.NODE_ENV, acknowledged: config.AI_DATA_BOUNDARY_ACKNOWLEDGED, url: process.env.AI_GATEWAY_URL, baseUrl: process.env.AI_BASE_URL };
    try {
      config.NODE_ENV = 'production'; config.AI_DATA_BOUNDARY_ACKNOWLEDGED = false;
      delete process.env.AI_GATEWAY_URL;
      delete process.env.AI_BASE_URL;
      assert.match(dataBoundaryRefusal() ?? '', /not been acknowledged/);
      assert.equal(boundaryPublicState().acknowledged, false);
      assert.equal(boundaryPublicState().gatewayHost, '127.0.0.1:1234');
      config.AI_DATA_BOUNDARY_ACKNOWLEDGED = true;
      assert.match(dataBoundaryRefusal() ?? '', /explicitly configured HTTPS/);
      for (const url of ['http://localhost:8080', 'https://user:password@example.ca', 'https://example.ca?token=secret']) {
        process.env.AI_GATEWAY_URL = url; assert.notEqual(dataBoundaryRefusal(), null);
      }
      process.env.AI_GATEWAY_URL = 'https://approved-inference.example.ca/v1/chat/completions';
      assert.equal(dataBoundaryRefusal(), null);
    } finally {
      config.NODE_ENV = prior.env; config.AI_DATA_BOUNDARY_ACKNOWLEDGED = prior.acknowledged;
      if (prior.url === undefined) delete process.env.AI_GATEWAY_URL; else process.env.AI_GATEWAY_URL = prior.url;
      if (prior.baseUrl === undefined) delete process.env.AI_BASE_URL; else process.env.AI_BASE_URL = prior.baseUrl;
    }
  });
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
      assert.equal(boundaryPublicState().consentNoticeVersion, '2026-09-28');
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
