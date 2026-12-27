import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

// `inbound.js` reads the server configuration when it loads; these placeholders
// are only there to let a pure host check run without a database. Synthetic.
process.env.DATABASE_URL ??= 'postgres://gptdoc_api@localhost:5432/gptdoc';
process.env.JWT_SIGNING_KEY ??= 'test-signing-key-that-is-long-enough';
const { FaxInboundError, faxDocumentUrl } = await import('./inbound.js');

/** Synthetic hosts only; nothing here touches the network. */

const dev = { production: false, allowedHosts: [] as string[] };
const configured = { production: true, allowedHosts: ['fax.example.test'] };

function refused(policy: { production: boolean; allowedHosts: string[] }, url: string, status: number): void {
  assert.throws(
    () => faxDocumentUrl(url, policy),
    (error: unknown) => error instanceof FaxInboundError && error.status === status,
    `${url} should be refused with ${status}`,
  );
}

describe('the fax document host guard', () => {
  it('allows an https document host in development when no allowlist is set', () => {
    assert.equal(faxDocumentUrl('https://fax.example.test/doc/1.pdf', dev).hostname, 'fax.example.test');
  });

  it('never fetches loopback, link-local, private, shared or metadata style hosts', () => {
    for (const host of ['127.0.0.1', '10.1.2.3', '172.16.0.5', '192.168.1.10', '169.254.169.254', '100.64.0.1', '0.0.0.0',
      'localhost', 'api.localhost', 'printer.local', 'metadata.internal']) {
      refused(dev, `https://${host}/doc.pdf`, 400);
    }
    for (const host of ['[::1]', '[fe80::1]', '[fc00::1]', '[::ffff:127.0.0.1]']) {
      refused(dev, `https://${host}/doc.pdf`, 400);
    }
  });

  it('refuses a plain http document URL in production', () => {
    refused(configured, 'http://fax.example.test/doc.pdf', 400);
  });

  it('refuses to fetch anything in production until a host allowlist is configured', () => {
    refused({ production: true, allowedHosts: [] }, 'https://fax.example.test/doc.pdf', 503);
  });

  it('fetches only the operator listed hosts once FAX_DOCUMENT_HOSTS is set', () => {
    assert.equal(faxDocumentUrl('https://fax.example.test/doc.pdf', configured).hostname, 'fax.example.test');
    refused(configured, 'https://elsewhere.example.test/doc.pdf', 400);
    refused(configured, 'https://127.0.0.1/doc.pdf', 400);
  });
});