import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { normalizeFaxNumber, providerFromEnv, srfaxProvider } from './provider.js';

describe('providerFromEnv', () => {
  it('yields null with nothing configured — the fail-closed default', () => {
    assert.equal(providerFromEnv({}), null);
  });

  it('yields null when the provider is named but a credential is missing', () => {
    assert.equal(
      providerFromEnv({
        FAX_PROVIDER: 'srfax',
        FAX_API_URL: 'https://example.test',
        FAX_ACCOUNT_ID: 'a',
        FAX_PASSWORD: 'b',
        FAX_SENDER_EMAIL: 'c@example.test',
        // FAX_SENDER_FAX missing
      }),
      null,
    );
  });

  it('yields the srfax adapter when fully configured', () => {
    const provider = providerFromEnv({
      FAX_PROVIDER: 'srfax',
      FAX_API_URL: 'https://example.test',
      FAX_ACCOUNT_ID: 'a',
      FAX_PASSWORD: 'b',
      FAX_SENDER_EMAIL: 'c@example.test',
      FAX_SENDER_FAX: '4165550000',
    });
    assert.equal(provider?.name, 'srfax');
  });
});

describe('normalizeFaxNumber', () => {
  it('strips human formatting', () => {
    assert.equal(normalizeFaxNumber('(416) 555-0000'), '4165550000');
    assert.equal(normalizeFaxNumber('1-416-555-0000'), '14165550000');
  });

  it('refuses lengths a fax switch cannot dial', () => {
    assert.equal(normalizeFaxNumber('555-0000'), null);
    assert.equal(normalizeFaxNumber('24165550000'), null);
  });
});

describe('srfaxProvider', () => {
  let server: Server | undefined;

  after(() => server?.close());

  /** A local stand-in for the provider, capturing what would have been sent. */
  function listen(
    handler: (body: URLSearchParams) => { status: number; json: unknown },
  ): Promise<{ url: string; requests: URLSearchParams[] }> {
    const requests: URLSearchParams[] = [];
    return new Promise((resolve) => {
      server = createServer((req, res) => {
        let raw = '';
        req.on('data', (chunk) => (raw += chunk));
        req.on('end', () => {
          const body = new URLSearchParams(raw);
          requests.push(body);
          const { status, json } = handler(body);
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(json));
        });
      });
      server.listen(0, '127.0.0.1', () => {
        const address = server!.address() as { port: number };
        resolve({ url: `http://127.0.0.1:${address.port}`, requests });
      });
    });
  }

  const REQUEST = {
    recipientName: 'Dr. Referral',
    recipientFax: '4165550000',
    subject: 'Referral',
    contentText: 'Dear colleague,',
    senderName: 'sender@clinic.test',
  };

  it('sends the document base64-encoded and reports the provider job id', async () => {
    const { url, requests } = await listen(() => ({
      status: 200,
      json: { Status: 'Success', Result: 123456 },
    }));
    const provider = srfaxProvider({
      apiUrl: url,
      accountId: 'acct',
      password: 'pw',
      senderEmail: 'sender@clinic.test',
      senderFax: '6475550000',
    });

    const result = await provider.send(REQUEST);
    assert.deepEqual(result, { ok: true, providerJobId: '123456' });

    const sent = requests[0]!;
    assert.equal(sent.get('action'), 'Queue_Fax');
    assert.equal(sent.get('sToFaxNumber'), '4165550000');
    assert.equal(
      Buffer.from(sent.get('sFileContent_1')!, 'base64').toString('utf8'),
      'Dear colleague,',
    );
    server!.close();
    server = undefined;
  });

  it('reports the provider refusal without inventing success', async () => {
    const { url } = await listen(() => ({
      status: 200,
      json: { Status: 'Failed', Result: 'Invalid Fax Number' },
    }));
    const provider = srfaxProvider({
      apiUrl: url,
      accountId: 'acct',
      password: 'pw',
      senderEmail: 'sender@clinic.test',
      senderFax: '6475550000',
    });

    const result = await provider.send(REQUEST);
    assert.equal(result.ok, false);
    assert.match(result.error ?? '', /Invalid Fax Number/);
    server!.close();
    server = undefined;
  });

  it('reports an unreachable provider as a failure, not an exception', async () => {
    const provider = srfaxProvider({
      // A port nothing listens on; connection is refused immediately.
      apiUrl: 'http://127.0.0.1:1',
      accountId: 'acct',
      password: 'pw',
      senderEmail: 'sender@clinic.test',
      senderFax: '6475550000',
    });
    const result = await provider.send(REQUEST);
    assert.equal(result.ok, false);
    assert.match(result.error ?? '', /unreachable/);
  });
});
