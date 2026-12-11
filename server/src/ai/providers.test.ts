import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { openAiApiKey, openAiChatUrl, openAiFastModel, openAiProModel, anthropicModel, isProviderAvailabilityFailure } from './providers.js';
process.env.DATABASE_URL ??= 'postgres://unused:unused@127.0.0.1:1/unused';
process.env.JWT_SIGNING_KEY ??= 'synthetic-unit-signing-key-at-least-32-bytes';
const { DEEPGRAM_LISTEN_URL, transcriptionConfigured } = await import('./transcribe.js');

describe('approved AI providers', () => {
  it('ignores a retired DeepSeek key and retains explicit gateway/model precedence', () => {
    const keys = ['DEEPSEEK_API_KEY', 'AI_GATEWAY_URL', 'OPENAI_API_KEY', 'AI_GATEWAY_API_KEY', 'OPENAI_FAST_MODEL', 'OPENAI_PRO_MODEL'];
    const previous = keys.map(key => process.env[key]);
    try {
      keys.forEach(key => delete process.env[key]);
      process.env.DEEPSEEK_API_KEY = 'synthetic-retired-key';
      assert.equal(openAiChatUrl(), ''); assert.equal(openAiApiKey(), '');
      assert.equal(openAiFastModel(), 'gpt-4.1-mini'); assert.equal(openAiProModel(), 'gpt-4.1');
      process.env.AI_GATEWAY_URL = 'https://gateway.example.test/chat';
      process.env.AI_GATEWAY_API_KEY = 'gateway-test'; process.env.OPENAI_API_KEY = 'openai-test';
      process.env.OPENAI_FAST_MODEL = 'custom-fast'; process.env.OPENAI_PRO_MODEL = 'custom-pro';
      assert.equal(openAiChatUrl(), process.env.AI_GATEWAY_URL);
      assert.equal(openAiApiKey(), 'openai-test');
      assert.equal(openAiFastModel(), 'custom-fast'); assert.equal(openAiProModel(), 'custom-pro');
      delete process.env.OPENAI_API_KEY; assert.equal(openAiApiKey(), 'gateway-test');
    } finally { keys.forEach((key, index) => { if (previous[index] === undefined) delete process.env[key]; else process.env[key] = previous[index]; }); }
  });
  it('retains Anthropic availability fallback', () => {
    assert.ok(anthropicModel()); assert.equal(isProviderAvailabilityFailure(503), true);
    assert.equal(isProviderAvailabilityFailure(400), false);
  });
  it('uses the direct transcription URL and native model only for explicit OpenAI', () => {
    const keys = ['AI_GATEWAY_URL', 'OPENAI_API_KEY', 'AI_GATEWAY_API_KEY'];
    const original = keys.map(key => process.env[key]);
    try {
      process.env.AI_GATEWAY_URL = 'https://api.openai.com/v1/chat/completions';
      process.env.OPENAI_API_KEY = 'synthetic';
      delete process.env.AI_GATEWAY_API_KEY;
      const direct = transcriptionConfigured();
      assert.equal(direct?.mode, 'gateway');
      if (direct?.mode === 'gateway') {
        assert.equal(direct.url, 'https://api.openai.com/v1/audio/transcriptions');
        assert.equal(direct.model, 'gpt-4o-mini-transcribe');
      }
      process.env.AI_GATEWAY_URL = 'https://synthetic.example.test/v1/chat/completions';
      process.env.AI_GATEWAY_API_KEY = 'synthetic';
      const gateway = transcriptionConfigured();
      assert.equal(gateway?.mode, 'gateway');
      if (gateway?.mode === 'gateway') assert.equal(gateway.model, 'openai/gpt-4o-mini-transcribe');
    } finally {
      keys.forEach((key, i) => {
        if (original[i] === undefined) delete process.env[key]; else process.env[key] = original[i];
      });
    }
  });
  it('opts every Deepgram listen request out of model improvement', () => {
    const url = new URL(DEEPGRAM_LISTEN_URL);
    assert.equal(url.searchParams.get('mip_opt_out'), 'true');
    assert.equal(url.searchParams.get('model'), 'nova-2');
    assert.equal(url.searchParams.get('smart_format'), 'true');
  });
});
