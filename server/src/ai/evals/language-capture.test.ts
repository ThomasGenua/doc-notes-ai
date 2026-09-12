import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureLanguages, languageContractHash, languageReleaseReport, languageRequests, languageReviewPack } from './language-capture.js';
import { LANGUAGE_CASES } from './language-cases.js';
import { outputHash } from './language-score.js';

const options = { endpoint: 'https://synthetic.invalid/v1/chat/completions', apiKey: 'test-secret', revision: 'a'.repeat(40), allowPaid: true, maxCalls: 13 };
test('capture refuses unapproved calls, unbounded calls and unsafe endpoints before sending', async () => {
  let calls = 0;
  const fetcher: typeof fetch = async () => { calls++; throw new Error('must not call'); };
  for (const patch of [{ allowPaid: false }, { maxCalls: 14 }, { maxCalls: 12 }, { revision: 'main' }, { endpoint: 'http://remote.invalid/' }, { endpoint: 'https://user:password@remote.invalid/' }]) {
    await assert.rejects(captureLanguages({ ...options, ...patch, fetcher }));
  }
  assert.equal(calls, 0);
});
test('synthetic capture uses registry requests, checkpoints each output and never approves itself', async () => {
  let calls = 0; let checkpoints = 0;
  const fetcher: typeof fetch = async (_url, init) => {
    const expected = languageRequests()[calls++]!;
    assert.deepEqual(JSON.parse(String(init?.body)), expected.request);
    assert.equal(init?.redirect, 'error');
    return new Response(JSON.stringify({ model: 'provider-model-version', choices: [{ finish_reason: 'stop', message: { content: '<script>untrusted</script> denies chest pain; 5 mg; 2 weeks' } }] }));
  };
  const evidence = await captureLanguages({ ...options, fetcher, checkpoint: async () => { checkpoints++; } });
  assert.equal(calls, 13); assert.equal(checkpoints, 13); assert.deepEqual(evidence.reviews, []);
  assert.equal(evidence.contractHash, languageContractHash());
  assert.equal(languageReleaseReport(evidence, options.revision).releaseReady, false);
  const html = languageReviewPack(evidence);
  assert.ok(html.includes('&lt;script&gt;untrusted')); assert.ok(!html.includes('<script>'));
  assert.ok(!JSON.stringify(evidence).includes(options.apiKey));
});
test('failed or truncated gateway calls are not retried', async () => {
  for (const response of [new Response('failure', { status: 429 }), new Response(JSON.stringify({ model: 'test', choices: [{ finish_reason: 'length', message: { content: 'partial' } }] }))]) {
    let calls = 0;
    await assert.rejects(captureLanguages({ ...options, fetcher: async () => { calls++; return response; } }));
    assert.equal(calls, 1);
  }
});
test('release evidence binds outputs, requests, revision and dated reviews', async () => {
  let at = 0;
  const evidence = await captureLanguages({ ...options, fetcher: async () => new Response(JSON.stringify({ model: 'test', choices: [{ finish_reason: 'stop', message: {
    content: LANGUAGE_CASES[at++]!.required.map(item => item.anyOf[0]).join('; '),
  } }] })) });
  evidence.reviews = LANGUAGE_CASES.map(fixture => ({ caseId: fixture.id, reviewer: 'Fictional unit test reviewer', reviewedAt: new Date().toISOString(),
    outputHash: outputHash(evidence.outputs[fixture.id]!), approved: true, fixtureReviewed: true }));
  assert.equal(languageReleaseReport(evidence, options.revision).releaseReady, true);
  assert.equal(languageReleaseReport(evidence, 'b'.repeat(40)).releaseReady, false);
  const copy = structuredClone(evidence); copy.contractHash = 'old';
  assert.equal(languageReleaseReport(copy, options.revision).releaseReady, false);
  copy.contractHash = evidence.contractHash; copy.outputs[LANGUAGE_CASES[0]!.id] += ' altered';
  assert.equal(languageReleaseReport(copy, options.revision).releaseReady, false);
  evidence.reviews[0]!.reviewedAt = '2999-01-01';
  assert.equal(languageReleaseReport(evidence, options.revision).releaseReady, false);
});
