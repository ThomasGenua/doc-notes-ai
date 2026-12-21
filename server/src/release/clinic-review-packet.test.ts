import { it } from 'node:test';
import assert from 'node:assert/strict';
import { EVAL_CASES } from '../ai/evals/cases.js';
import { AI_FUNCTIONS } from '../ai/registry.js';
import { manifestFor } from '../ai/evals/note-quality.js';
import { clinicReviewPacket, renderClinicReviewPacket } from './clinic-review-packet.js';

it('prepares all 15 fixtures without fabricated outputs, reviews or device results', () => {
  const manifest = manifestFor(EVAL_CASES, AI_FUNCTIONS['voice-to-note']!, 'a'.repeat(40));
  const packet = clinicReviewPacket(EVAL_CASES, manifest);
  assert.equal(packet.cases.length, 15); assert.equal(packet.providerCallsMade, 0); assert.equal(packet.clinicalReleaseReady, false);
  assert.equal(packet.clinicalSignOff, null);
  for (const row of packet.cases) { assert.equal(row.generatedNote, null); assert.equal(row.review.decision, null); assert.equal(row.review.outputHash, null); }
  assert.equal(packet.deviceExercises.length, 8);
  assert.ok(packet.deviceExercises.every(row => row.status === 'NOT_RUN' && row.actualResult === null));
  const html = renderClinicReviewPacket(packet);
  assert.equal((html.match(/data-case-id=/g) ?? []).length, 15);
  assert.match(html, /billing-pilot\.json/);
  assert.match(html, /duplicate-and-conflict/);
  assert.ok(!html.includes('<script')); assert.ok(!html.includes('<iframe')); assert.match(html, /no scripts, autosave or network calls/);
  assert.throws(() => clinicReviewPacket(EVAL_CASES.slice(1), manifest));
});
it('escapes fixture content in printable output', () => {
  const cases = [{ ...EVAL_CASES[0]!, transcript: '<img src=x onerror="alert(1)">' }];
  const manifest = manifestFor(cases, AI_FUNCTIONS['voice-to-note']!, 'b'.repeat(40));
  const html = renderClinicReviewPacket(clinicReviewPacket(cases, manifest));
  assert.ok(!html.includes('<img')); assert.match(html, /&lt;img/);
});
