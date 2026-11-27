import test from 'node:test';
import assert from 'node:assert/strict';
import type { ProvinceCode } from './provincial-formulary.js';

// The odb-badges request schema lives beside the action, which imports config.
// Synthetic values let this offline test exercise the real parse() path.
process.env.DATABASE_URL ??= 'postgres://synthetic:synthetic@127.0.0.1:55439/synthetic';
process.env.JWT_SIGNING_KEY ??= 'synthetic-provincial-formulary-tests-only-20261127';

const { PROVINCIAL_FORMULARIES, provincialFormularyBadges } = await import('./provincial-formulary.js');
const { odbBadgesRequest, odbBadgeResults, lookupOntarioOdbBadges } = await import('./connected/research-deep.js');
const { parse } = await import('./connected/shared.js');

const NON_ONTARIO = (Object.keys(PROVINCIAL_FORMULARIES) as ProvinceCode[]).filter((p) => p !== 'ON');

test('every jurisdiction has a real plan name, and only human-verified entries expose a URL', () => {
  assert.equal(Object.keys(PROVINCIAL_FORMULARIES).length, 13);
  assert.equal(PROVINCIAL_FORMULARIES.BC.formularyName, 'BC PharmaCare');
  assert.equal(PROVINCIAL_FORMULARIES.AB.formularyName, 'Alberta Drug Benefit List');
  assert.equal(PROVINCIAL_FORMULARIES.QC.formularyName, 'RAMQ Liste des médicaments');
  assert.equal(PROVINCIAL_FORMULARIES.BC.verified, false);

  for (const province of NON_ONTARIO) {
    const entry = PROVINCIAL_FORMULARIES[province];
    const [badge] = provincialFormularyBadges(['metformin'], province);
    assert.ok(badge);
    if (!entry.verified) {
      assert.equal(badge.publicLookupUrl, null, `${province} exposed an unverified formulary URL`);
      assert.equal(badge.monographUrl, null, `${province} exposed an unverified monograph URL`);
    }
  }
});

test('BC, AB and QC return a labelled non-answer with no Ontario status, DIN or effective date', () => {
  for (const [province, plan] of [
    ['BC', 'BC PharmaCare'],
    ['AB', 'Alberta Drug Benefit List'],
    ['QC', 'RAMQ Liste des médicaments'],
  ] as const) {
    const [badge] = provincialFormularyBadges(['metformin'], province);
    assert.ok(badge);
    assert.deepEqual(Object.keys(badge).sort(), [
      'formularyName', 'monographUrl', 'note', 'province', 'publicLookupUrl', 'status', 'term',
    ]);
    assert.equal(badge.status, 'not-available-in-province');
    assert.equal(badge.province, province);
    assert.equal(badge.formularyName, plan);
    assert.match(badge.note, /Only an Ontario ODB snapshot is bundled/);
    assert.ok(!('sampleDin' in badge));
    assert.ok(!('sampleName' in badge));
    assert.ok(!('criteriaGroup' in badge));
    assert.ok(!('effective' in badge));
  }
});

test('Ontario keeps today’s behaviour byte-for-byte, including through the dispatcher', async () => {
  const now = new Date('2026-11-20T12:00Z');
  const direct = await lookupOntarioOdbBadges(['metformin'], now);
  const dispatched = await odbBadgeResults(['metformin'], 'ON', now);
  assert.deepEqual(dispatched, direct);
  assert.ok(dispatched.length > 0);
  for (const badge of dispatched) {
    assert.ok(['listed', 'limited-use', 'non-benefit', 'not-found', 'outdated'].includes(badge.status));
    assert.ok('sampleDin' in badge);
    assert.ok('effective' in badge);
    assert.ok(!('province' in badge));
  }
});

test('an unknown or lowercase province is a 400 through the real request schema', () => {
  for (const province of ['bc', 'BC ', 'Ontario', 'XX', 'on', 42, null]) {
    assert.throws(
      () => parse(odbBadgesRequest, { terms: ['metformin'], province }),
      (error: unknown) => (error as { status?: number }).status === 400,
    );
  }
});

test('a missing province defaults to ON, and a named province returns the non-answer', () => {
  const omitted = parse(odbBadgesRequest, { terms: ['metformin'] });
  assert.equal(omitted.province, 'ON');

  const named = parse(odbBadgesRequest, { terms: ['metformin'], province: 'BC' });
  assert.equal(named.province, 'BC');
  const [badge] = provincialFormularyBadges(named.terms, named.province as Exclude<ProvinceCode, 'ON'>);
  assert.ok(badge);
  assert.equal(badge.status, 'not-available-in-province');
  assert.equal(badge.formularyName, 'BC PharmaCare');
});
