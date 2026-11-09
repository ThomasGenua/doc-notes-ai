import { describe, it, expect } from 'vitest';
import { scrubError, scrubIdentifiers, scrubUrl } from './errorScrub';

/**
 * These tests are the reason the reporting exists at all. Sending client errors
 * somewhere visible is easy; sending them without leaking patient data off a
 * clinical system is the part that needed doing carefully, and a regression
 * here is silent — it produces working error reports that happen to contain a
 * health card number.
 */
describe('scrubUrl', () => {
  it('drops the query string entirely rather than redacting it', () => {
    // The search box on this app is used for patient names, so `?q=` is a
    // patient identifier in practice. Nothing in the query is worth the risk.
    const out = scrubUrl('https://app.example/app/patients?q=Margaret%20Okonkwo&tab=notes');
    expect(out).toBe('/app/patients');
    expect(out).not.toContain('Okonkwo');
    expect(out).not.toContain('q=');
  });

  it('drops the fragment too', () => {
    expect(scrubUrl('https://app.example/app/notes#patient-margaret')).toBe('/app/notes');
  });

  it('redacts identifiers left in the path', () => {
    expect(scrubUrl('https://app.example/app/patients/3f2504e0-4f89-11d3-9a0c-0305e82c3301')).toBe(
      '/app/patients/<uuid>',
    );
  });

  it('does not throw on a malformed url', () => {
    expect(scrubUrl('not a url at all')).toBe('/not%20a%20url%20at%20all');
    expect(scrubUrl('')).toBe('/');
  });
});

describe('scrubError', () => {
  const base = { source: 'react', url: 'https://app.example/app' };

  it('cannot redact an unknown name; must not be used for automatic telemetry', () => {
    // It cannot: a name is not a pattern. This test documents the limit
    // honestly rather than implying a guarantee the scrubber does not provide —
    // the control for this case is not writing PHI into error messages.
    const out = scrubError({ ...base, message: 'Failed to save note for Margaret Okonkwo' });
    expect(out.message).toContain('Margaret Okonkwo');
  });

  it('redacts uuids, which is how patients actually appear', () => {
    const out = scrubError({
      ...base,
      message: 'insert into patient_notes failed for 3f2504e0-4f89-11d3-9a0c-0305e82c3301',
    });
    expect(out.message).not.toContain('3f2504e0');
    expect(out.message).toContain('<uuid>');
  });

  it('redacts email addresses', () => {
    const out = scrubError({ ...base, message: 'no portal account for jane.doe@example.com' });
    expect(out.message).not.toContain('jane.doe@example.com');
    expect(out.message).toContain('<email>');
  });

  it('redacts a JWT, which is a live credential and worse than the PHI', () => {
    const jwt =
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';
    const out = scrubError({ ...base, message: `request failed with ${jwt}` });
    expect(out.message).not.toContain(jwt);
    expect(out.message).toContain('<token>');
  });

  it('redacts long digit runs — health card and phone numbers', () => {
    const out = scrubError({ ...base, message: 'health card 1234567890 rejected' });
    expect(out.message).not.toContain('1234567890');
    expect(out.message).toContain('<digits>');
  });

  it('redacts dates of birth in both common forms', () => {
    expect(scrubError({ ...base, message: 'dob 1974-03-11' }).message).toContain('<date>');
    expect(scrubError({ ...base, message: 'dob 11/03/1974' }).message).toContain('<date>');
  });

  it('redacts the stack, not just the message', () => {
    const out = scrubError({
      ...base,
      message: 'boom',
      stack: 'at load (/app/patients/3f2504e0-4f89-11d3-9a0c-0305e82c3301:1:1)',
    });
    expect(out.stack).not.toContain('3f2504e0');
    expect(out.stack).toContain('<uuid>');
  });

  it('caps the message and the stack so a payload cannot be smuggled through', () => {
    const out = scrubError({
      ...base,
      message: 'x'.repeat(5000),
      stack: 'y'.repeat(20_000),
    });
    expect(out.message.length).toBe(500);
    expect(out.stack!.length).toBe(4000);
  });

  it('never carries the query string through from the url', () => {
    const out = scrubError({
      source: 'window',
      message: 'boom',
      url: 'https://app.example/app/search?q=Okonkwo&patient=3f2504e0-4f89-11d3-9a0c-0305e82c3301',
    });
    expect(out.url).toBe('/app/search');
  });
});


describe('scrubIdentifiers', () => {
  it('redacts uuids emails and known patient names before AI send', () => {
    const out = scrubIdentifiers(
      'Margaret Okonkwo (id 3f2504e0-4f89-11d3-9a0c-0305e82c3301) called jane@example.com',
      ['Margaret Okonkwo'],
    );
    expect(out).not.toMatch(/Margaret/i);
    expect(out).toContain('<uuid>');
    expect(out).toContain('<email>');
    expect(out).toContain('<name>');
  });
});
