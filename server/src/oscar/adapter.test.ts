import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { getLivePatient, getLiveProvider, getLiveSchedule } from './adapter.js';
import { OscarProtocolError } from './oauth1.js';

const originalFetch = globalThis.fetch;
const credentials = {
  baseUrl: 'https://emr.example.ca/kaiemr',
  consumerKey: 'consumer-key',
  consumerSecret: 'consumer-secret',
  accessToken: 'access-token',
  accessTokenSecret: 'access-secret',
};

function respond(body: unknown, status = 200) {
  globalThis.fetch = async () => new Response(
    typeof body === 'string' ? body : JSON.stringify(body),
    { status, headers: { 'Content-Type': 'application/json' } },
  );
}

afterEach(() => { globalThis.fetch = originalFetch; });

describe('OSCAR response normalization', { concurrency: false }, () => {
  it('normalizes provider wrappers and common field variants', async () => {
    respond({ provider: { provider_no: 42, first_name: 'Ada', last_name: 'Lovelace' } });
    assert.deepEqual(await getLiveProvider(credentials), {
      reference: '42',
      displayName: 'Ada Lovelace',
    });
  });

  it('normalizes schedule wrappers without interpreting an unzoned clinic time in the server zone', async () => {
    respond({ content: [{
      appointment_id: 71,
      demographic_id: 84,
      demographicName: 'Test Patient',
      appointmentDateTime: '2026-11-01T08:30:00',
      appointmentStatus: 'booked',
      type: 'Follow-up',
    }] });
    assert.deepEqual(await getLiveSchedule(credentials, '2026-11-01', 'America/Toronto'), [{
      reference: '71',
      demographicReference: '84',
      patientLabel: 'Test Patient',
      startsAt: '2026-11-01T08:30:00',
      status: 'booked',
      reason: 'Follow-up',
      timeZone: 'America/Toronto',
      source: 'OSCAR Pro',
    }]);
  });

  it('normalizes demographic wrappers and snake-case names', async () => {
    respond({ data: { demographic_no: '84', first_name: 'Test', last_name: 'Patient', dob: '1980-01-01' } });
    assert.deepEqual(await getLivePatient(credentials, '84'), {
      demographicReference: '84',
      displayName: 'Test Patient',
      birthDate: '1980-01-01',
      source: 'OSCAR Pro',
    });
  });

  it('classifies an OSCAR 401 as reauthorization without returning an application-session 401', async () => {
    respond({ error: 'expired token' }, 401);
    await assert.rejects(
      () => getLiveProvider(credentials),
      (error: unknown) => error instanceof OscarProtocolError
        && error.category === 'authentication_failure'
        && error.status === 409,
    );
  });

  it('rejects malformed response shapes instead of guessing clinical data', async () => {
    respond({ unexpected: true });
    await assert.rejects(
      () => getLivePatient(credentials, '84'),
      (error: unknown) => error instanceof OscarProtocolError
        && error.category === 'malformed_response',
    );
  });
});
