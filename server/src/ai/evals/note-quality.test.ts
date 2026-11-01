import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureNotes, gatewayUrl, hash, manifestFor, qualityReport, requestsFor, reviewWorksheet } from './note-quality.js';
import type { EvalCase } from './score.js';
import type { AiFunctionSpec } from '../registry.js';

// Harness-only fake transport. These outputs are NOT model-quality evidence.
const cases: EvalCase[] = [{ id: 'synthetic', intent: 'dose', transcript: 'Synthetic: reported 0.5 mg.',
  required: [{ label: 'dose', anyOf: ['0.5 mg'] }], forbidden: [{ label: 'wrong dose', anyOf: ['5 mg'] }] }];
const spec = { model: 'test-model', systemPrompt: 'test prompt', buildUserMessage: b => String(b.transcript), patientIdFrom: () => null } satisfies AiFunctionSpec;
const manifest = manifestFor(cases, spec, 'a'.repeat(40));
const options = { url: new URL('https://gateway.example.test/v1/chat/completions'), apiKey: 'test-secret' };
const response = (content: unknown) => new Response(JSON.stringify({ choices: [{ message: { content } }] }));
const completed = async () => captureNotes(manifest, cases, spec, { ...options, fetcher: async () => response('0.5 mg') });

test('passing harness checks cannot claim clinical release approval; reports omit output text', async () => {
  const capture = await completed(), report = qualityReport(capture, manifest, cases);
  assert.equal(report.automatedChecksPassed, true);
  assert.equal(report.clinicalReleaseReady, false);
  assert.equal(report.qualifiedReview, 'not_recorded');
  assert.ok(!JSON.stringify(report).includes('0.5 mg'));
  const worksheet = reviewWorksheet(capture);
  assert.equal(worksheet.reviewStatus, 'NOT_PERFORMED');
  assert.equal(worksheet.cases[0]?.outputHash, hash('0.5 mg'));
  assert.equal(worksheet.cases[0]?.reviewer, null);
});

test('candidate, fixture, prompt and model changes invalidate a capture', async () => {
  const capture = await completed();
  for (const expected of [
    { ...manifest, revision: 'b'.repeat(40) },
    manifestFor([{ ...cases[0]!, transcript: 'Different synthetic input' }], spec, manifest.revision),
    manifestFor(cases, { ...spec, systemPrompt: 'new' }, manifest.revision),
    manifestFor(cases, { ...spec, model: 'other' }, manifest.revision),
  ]) assert.equal(qualityReport(capture, expected, cases).automatedChecksPassed, false);
});

test('missing, duplicate, unknown, edited and malformed evidence fail closed', async () => {
  const capture = await completed(), entry = capture.entries[0]!;
  for (const input of [null, {}, { ...capture, entries: [] }, { ...capture, entries: [entry, entry] },
    { ...capture, entries: [{ ...entry, id: 'unknown' }] }, { ...capture, entries: [{ ...entry, note: 'changed' }] },
    { ...capture, capturedAt: '2999-01-01T00:00:00.000Z' }]) {
    assert.equal(qualityReport(input, manifest, cases).automatedChecksPassed, false);
  }
});

test('transport errors are separate from phrase omissions, do not leak payloads and are not retried', async () => {
  let calls = 0;
  const capture = await captureNotes(manifest, cases, spec, { ...options, fetcher: async () => {
    calls++; return new Response('secret provider diagnostic', { status: 503 });
  } });
  const report = qualityReport(capture, manifest, cases);
  assert.equal(calls, 1); assert.deepEqual(report.executionErrors, [{ id: 'synthetic', code: 'http_error' }]);
  assert.equal(report.results.length, 0); assert.equal(report.automatedChecksPassed, false);
  assert.ok(!JSON.stringify(capture).includes('secret'));
});

test('invalid, empty and oversized responses cannot become scored notes', async () => {
  for (const [body, code] of [[response(''), 'invalid_response'], [response(null), 'invalid_response'],
    [new Response('{'), 'invalid_response'], [new Response('x'.repeat(262145)), 'response_too_large']] as const) {
    const capture = await captureNotes(manifest, cases, spec, { ...options, fetcher: async () => body });
    assert.deepEqual(capture.entries, [{ id: 'synthetic', status: 'execution_error', code }]);
  }
});

test('deadline aborts a stalled transport and redirect following is disabled', async () => {
  const keepAlive = setInterval(() => {}, 50);
  try {
    const capture = await captureNotes(manifest, cases, spec, { ...options, timeoutMs: 10, fetcher: async (_url, init) => {
      assert.equal(init?.redirect, 'error'); assert.ok(init?.signal);
      return new Promise<Response>((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(new Error('sensitive diagnostic')), { once: true }));
    } });
    assert.deepEqual(capture.entries, [{ id: 'synthetic', status: 'execution_error', code: 'transport_or_timeout' }]);
  } finally { clearInterval(keepAlive); }
});

test('gateway must be explicit HTTPS without embedded secrets', () => {
  for (const url of [undefined, '', 'http://example.test', 'https://user:secret@example.test', 'https://example.test?key=secret', 'https://example.test#secret']) {
    assert.throws(() => gatewayUrl(url), error => error instanceof Error && !error.message.includes('secret'));
  }
  assert.equal(gatewayUrl(options.url.href).origin, options.url.origin);
});

test('requests use the production prompt builder, chart fields and output language', () => {
  const fixture = { ...cases[0]!, noteLanguage: 'en', chartContext: 'Known allergies: example\nCurrent medications: item one, item two\nActive problems: synthetic' };
  const builder = { ...spec, buildUserMessage: (body: Record<string, unknown>) => JSON.stringify(body) };
  const request = requestsFor([fixture], builder)[0]!;
  const body = JSON.parse(String(request.messages[1]!.content));
  assert.equal(body.noteLanguage, 'en');
  assert.deepEqual(body.patientContext, { allergies: ['example'], medications: ['item one', 'item two'], problems: ['synthetic'] });
  assert.throws(() => manifestFor([fixture, fixture], spec, manifest.revision), /Duplicate/);
});
