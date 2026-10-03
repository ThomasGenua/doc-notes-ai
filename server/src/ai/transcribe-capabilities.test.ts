import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { providerDiarization, timingForModel, transcriptionFields, validatedProviderSegments } from './transcribe-capabilities.js';

const model = 'openai/gpt-4o-transcribe-diarize';
const spans = [{ start: 1.2, end: 4.3, text: 'How are you feeling?', speaker: 'A' }, { start: 4.3, end: 8, text: 'My cough is better.', speaker: 'B' }];
describe('documented audio-provider capabilities', () => {
  it('requests real audio diarization without unsupported vocabulary, language or timestamp parameters', () => {
    assert.equal(providerDiarization(model), true);
    assert.equal(timingForModel(model), 'segment');
    assert.deepEqual(transcriptionFields(model, 'clinical terms', 'fr'), { response_format: 'diarized_json', chunking_strategy: 'auto' });
    assert.deepEqual(transcriptionFields('openai/whisper-1', 'terms', 'fr'), { prompt: 'terms', language: 'fr', response_format: 'verbose_json', 'timestamp_granularities[]': 'segment' });
  });
  it('preserves measured offsets and opaque labels without inferring clinical roles', () => {
    assert.deepEqual(validatedProviderSegments(spans, model, 60), [
      { start: 1.2, end: 4.3, text: 'How are you feeling?', speakerId: 'A' },
      { start: 4.3, end: 8, text: 'My cough is better.', speakerId: 'B' },
    ]);
  });
  it('falls back honestly when timestamps or labels are missing, out of bounds, non-finite or invalid', () => {
    for (const malformed of [
      [{ ...spans[0], speaker: undefined }], [{ ...spans[0], start: NaN }], [{ ...spans[0], end: Infinity }],
      [{ ...spans[0], end: 61 }], [{ ...spans[0], start: 5 }], [{ ...spans[0], speaker: 'doctor:real-name' }],
      [spans[1], spans[0]],
    ]) assert.equal(validatedProviderSegments(malformed, model, 60), null);
    assert.equal(validatedProviderSegments(spans, 'openai/gpt-4o-mini-transcribe', 60), null);
    assert.equal(providerDiarization('custom-unknown-model'), false);
  });
});
