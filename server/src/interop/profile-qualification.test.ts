import { it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { checkSandboxProfile, FhirTransport, type FhirConnection } from './fhir-r4.js';

const local = {
  first: 'Synthetic',
  last: 'Person',
  dob: '1970-04-01',
  external: '4711',
  timeZone: 'America/Toronto',
  day: '2026-08-21',
};
const start = '2026-08-21T16:00:00Z';
for (const profile of [
  { product: 'epic-r4' as const },
  ...(['ps-suite-bridge-r4', 'accuro-bridge-r4', 'med-access-bridge-r4'] as const).map((product) => ({
    product,
    vendorVersion: 'Synthetic 1',
    hosting: 'hosted' as const,
  })),
  { product: 'oscar-bridge-r4' as const, integrationId: randomUUID() },
]) {
  it('checks a synthetic schedule, chart and conditional filing for ' + profile.product, async () => {
    const c: FhirConnection = {
      profile,
      mode: 'sandbox',
      country: 'CA',
      practiceId: randomUUID(),
      name: 'Sandbox',
      baseUrl: 'https://fixture.invalid/r4',
      identifierSystem: 'urn:test:chart',
      tokenEnv: 'FHIR_TOKEN_TEST',
      approvalReference: 'synthetic',
    };
    if ('vendorVersion' in profile) {
      checkSandboxProfile(c, profile);
      assert.throws(() => checkSandboxProfile(c, undefined));
      assert.throws(() => checkSandboxProfile(c, { ...profile, vendorVersion: 'wrong' }));
      assert.throws(() => checkSandboxProfile(c, { ...profile, hosting: 'on-premises' }));
      assert.throws(() => new FhirTransport({ ...c, mode: 'clinical' }, 'test'));
      assert.throws(() => new FhirTransport({ ...c, country: 'US' }, 'test'));
    }
    const subject = { reference: 'Patient/A' };
    let wrongOwner = false,
      writes = 0,
      missing = false;
    let filed: unknown;
    const search = (resources: unknown[]) =>
      Response.json({
        resourceType: 'Bundle',
        type: 'searchset',
        entry: resources.map((resource) => ({ resource })),
      });
    const service = new FhirTransport(c, 'synthetic', async (url, init) => {
      const path = url.slice(c.baseUrl.length + 1).split('?')[0];
      assert.equal(init.redirect, 'error');
      if (path === 'metadata')
        return Response.json({
          resourceType: 'CapabilityStatement',
          fhirVersion: '4.0.1',
          rest: [
            {
              mode: 'server',
              resource: [
                'Patient',
                'Encounter',
                'Appointment',
                'Condition',
                'AllergyIntolerance',
                'MedicationRequest',
                'DocumentReference',
              ]
                .filter((x) => !missing || x !== 'Condition')
                .map((type) => ({
                  type,
                  conditionalCreate: true,
                  interaction: ['read', 'create', 'search-type'].map((code) => ({ code })),
                })),
            },
          ],
        });
      if (path === 'Patient/A')
        return Response.json({
          resourceType: 'Patient',
          id: 'A',
          birthDate: local.dob,
          name: [{ family: local.last, given: [local.first] }],
          identifier: [{ system: c.identifierSystem, value: local.external }],
        });
      if (path === 'Encounter/E')
        return Response.json({
          resourceType: 'Encounter',
          id: 'E',
          subject,
          status: 'finished',
          period: { start },
        });
      if (path === 'Appointment')
        return search([
          {
            resourceType: path,
            id: 'B',
            status: 'booked',
            start,
            end: '2026-08-21T16:15:00Z',
            participant: [{ actor: subject }, { actor: { reference: 'Practitioner/P' } }],
          },
        ]);
      if (path === 'DocumentReference') {
        if (init.method === 'POST') {
          writes++;
          filed = { ...JSON.parse(String(init.body)), id: 'receipt' };
          return new Response('', { status: 201 });
        }
        return search(filed ? [filed] : []);
      }
      assert.equal(new URL(url).searchParams.get('patient'), subject.reference);
      return search([
        {
          resourceType: path,
          id: 'example',
          [path === 'AllergyIntolerance' ? 'patient' : 'subject']: wrongOwner
            ? { reference: 'Patient/B' }
            : subject,
          code: { text: 'Test' },
          medicationCodeableConcept: { text: 'Synthetic' },
          status: 'active',
        },
      ]);
    });
    missing = true;
    await assert.rejects(service.match('A', 'E', local));
    missing = false;
    await service.match('A', 'E', local);
    await assert.rejects(service.chart('A', { ...local, external: 'another' }));
    assert.equal((await service.schedule('A', 'P', local)).items[0]?.minutes, 15);
    assert.equal((await service.chart('A', local)).items.length, 3);
    wrongOwner = true;
    await assert.rejects(service.chart('A', local), /unexpected chart/);
    for (let attempt = 0; attempt < 2; attempt++)
      assert.equal(await service.file('key', 'A', 'E', 'Synthetic', start, null), 'receipt');
    assert.equal(writes, 1);
    await assert.rejects(service.file('key', 'A', 'E', 'Different', start, null), /does not match/);
  });
}
