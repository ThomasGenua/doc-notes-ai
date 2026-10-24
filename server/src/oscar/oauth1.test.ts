import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createOAuthAuthorization, oauthPercentEncode, parseOAuthForm } from './oauth1.js';

describe('OAuth 1.0a signing', () => {
  it('uses RFC 5849 percent encoding', () => {
    assert.equal(oauthPercentEncode("Ladies + Gentlemen"), 'Ladies%20%2B%20Gentlemen');
    assert.equal(oauthPercentEncode("An encoded string!"), 'An%20encoded%20string%21');
  });

  it('matches the RFC 5849 HMAC-SHA1 example signature', () => {
    const header = createOAuthAuthorization({
      method: 'POST',
      url: new URL('http://example.com/request?b5=%3D%253D&a3=a&c%40=&a2=r%20b'),
      consumerKey: '9djdj82h48djs9d2',
      consumerSecret: 'j49sk3j29djd',
      token: 'kkk9d7dh3k39sjv7',
      tokenSecret: 'dh893hdasih9',
      bodyParameters: { c2: '', a3: '2 q' },
      nonce: '7d8f3e4a',
      timestamp: '137131201',
    });
    // RFC 5849's printed bYT5... value was corrected by verified erratum 2550;
    // it had accidentally been calculated using GET instead of POST.
    assert.match(header, /oauth_signature="r6%2FTJjbCOr97%2F%2BUU0NsvSne7s5g%3D"/);
  });

  it('rejects incomplete token responses', () => {
    assert.throws(() => parseOAuthForm('oauth_token=only-one-half'), /incomplete/);
  });
});
