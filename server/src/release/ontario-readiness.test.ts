import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { ONTARIO_GATES, evaluateOntarioEvidence } from './ontario-readiness.js';
const candidate = 'a'.repeat(40), environmentId = 'synthetic-development';
const now = Date.parse('2026-10-26T12:00:00Z');
test('missing evidence never implies Ontario qualification', async () => {
  const report = await evaluateOntarioEvidence({ schemaVersion: 1, candidate, environmentId, reviews: [] }, '.', candidate, environmentId, now);
  assert.equal(report.evidenceComplete, false); assert.equal(report.gates.length, ONTARIO_GATES.length);
  assert.ok(report.gates.every(row => row.reason === 'review_missing'));
  assert.equal(report.qualification, 'not_determined_by_software');
});
test('checks artifacts, expiry, reviewer scope, duplicates and rejection without making a qualification claim', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'gptdoc-ontario-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const content = 'Synthetic evidence placeholder. Not a real assessment.';
  await writeFile(join(directory, 'evidence.txt'), content);
  const evidence = { path: 'evidence.txt', sha256: createHash('sha256').update(content).digest('hex') };
  const reviews = ONTARIO_GATES.map(gate => ({ gate, candidate, environmentId, reviewer: 'Synthetic reviewer', outcome: 'accepted',
    reviewedAt: '2026-10-25T12:00:00Z', validUntil: '2026-10-27T12:00:00Z', evidence }));
  const manifest = { schemaVersion: 1, candidate, environmentId, reviews };
  const evaluate = (input: unknown) => evaluateOntarioEvidence(input, directory, candidate, environmentId, now);
  const complete = await evaluate(manifest); assert.equal(complete.evidenceComplete, true);
  assert.equal(complete.qualification, 'not_determined_by_software');
  for (const change of [{ validUntil: '2026-10-26T12:00:00Z' }, { candidate: 'b'.repeat(40) },
    { reviewedAt: '2026-10-28T12:00:00Z' }, { outcome: 'rejected' },
    { evidence: { ...evidence, path: '../outside' } }, { evidence: { ...evidence, sha256: '0'.repeat(64) } }]) {
    assert.equal((await evaluate({ ...manifest, reviews: [{ ...reviews[0], ...change }, ...reviews.slice(1)] })).evidenceComplete, false);
  }
  assert.equal((await evaluate({ ...manifest, environmentId: 'different-environment' })).evidenceComplete, false);
  assert.equal((await evaluate({ ...manifest, reviews: [reviews[0], reviews[0]] })).evidenceComplete, false);
  await writeFile(join(directory, 'evidence.txt'), 'changed');
  assert.equal((await evaluate(manifest)).evidenceComplete, false);
});
