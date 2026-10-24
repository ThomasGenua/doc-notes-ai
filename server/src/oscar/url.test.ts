import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeOscarBaseUrl, oscarOAuthUrl, oscarServiceUrl } from './url.js';

describe('OSCAR URL builder', () => {
  it('preserves a deployment context path', () => {
    assert.equal(
      oscarServiceUrl('https://emr.example.ca/kaiemr/', 'providerService', 'provider', 'me').toString(),
      'https://emr.example.ca/kaiemr/ws/services/providerService/provider/me',
    );
    assert.equal(
      oscarOAuthUrl('https://emr.example.ca/oscar', 'initiate').toString(),
      'https://emr.example.ca/oscar/ws/oauth/initiate',
    );
  });

  it('rejects insecure or ambiguous bases', () => {
    assert.throws(() => normalizeOscarBaseUrl('http://emr.example.ca/oscar'), /HTTPS/);
    assert.throws(() => normalizeOscarBaseUrl('https://user:pass@emr.example.ca/oscar'), /credentials/);
    assert.throws(() => normalizeOscarBaseUrl('https://emr.example.ca/oscar?next=elsewhere'), /query/);
  });

  it('does not allow a reference to escape the service path', () => {
    assert.throws(() => oscarServiceUrl('https://emr.example.ca/oscar', '..'), /Invalid/);
    assert.throws(() => oscarServiceUrl('https://emr.example.ca/oscar', 'a%2Fb'), /Invalid/);
  });
});

