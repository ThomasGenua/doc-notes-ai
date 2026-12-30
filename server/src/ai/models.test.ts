import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { flashModel, proModel } from './models.js';

// These are gateway-deployment settings; DeepSeek ignores them (providers.test.ts).
const savedUrl = process.env.AI_GATEWAY_URL;
beforeEach(() => { process.env.AI_GATEWAY_URL = 'https://gateway.example.ca/v1/chat/completions'; });
const saved = {
  flash: process.env.AI_MODEL_FLASH,
  pro: process.env.AI_MODEL_PRO,
  deepseek: process.env.DEEPSEEK_API_KEY,
};
afterEach(() => {
  for (const [k, v] of [
    ['AI_GATEWAY_URL', savedUrl],
    ['AI_MODEL_FLASH', saved.flash],
    ['AI_MODEL_PRO', saved.pro],
    ['DEEPSEEK_API_KEY', saved.deepseek],
  ] as const) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

test('defaults to the hosted gateway model ids', () => {
  delete process.env.AI_MODEL_FLASH; delete process.env.AI_MODEL_PRO;
  assert.equal(flashModel(), 'google/gemini-2.5-flash');
  assert.equal(proModel(), 'google/gemini-2.5-pro');
});

test('one local model can serve both tiers', () => {
  process.env.AI_MODEL_FLASH = ' medgemma-27b-it ';
  delete process.env.AI_MODEL_PRO;
  assert.equal(flashModel(), 'medgemma-27b-it');
  assert.equal(proModel(), 'medgemma-27b-it');
});

test('AI_MODEL_PRO overrides the pro tier only', () => {
  process.env.AI_MODEL_FLASH = 'small'; process.env.AI_MODEL_PRO = 'big';
  assert.equal(flashModel(), 'small');
  assert.equal(proModel(), 'big');
});

test('the DeepSeek direct path uses deepseek-flash when AI_GATEWAY_URL is unset', () => {
  delete process.env.AI_MODEL_FLASH; delete process.env.AI_MODEL_PRO; delete process.env.AI_GATEWAY_URL;
  process.env.DEEPSEEK_API_KEY = 'test-deepseek-key';
  assert.equal(flashModel(), 'deepseek-flash');
  assert.equal(proModel(), 'deepseek-flash');
});

test('with AI_GATEWAY_URL set the gateway defaults stay Gemini', () => {
  delete process.env.AI_MODEL_FLASH; delete process.env.AI_MODEL_PRO;
  process.env.DEEPSEEK_API_KEY = 'test-deepseek-key';
  process.env.AI_GATEWAY_URL = 'https://gateway.example.ca/v1/chat/completions';
  assert.equal(flashModel(), 'google/gemini-2.5-flash');
  assert.equal(proModel(), 'google/gemini-2.5-pro');
});

test('DeepSeek ignores the gateway model overrides', () => {
  delete process.env.AI_GATEWAY_URL;
  process.env.DEEPSEEK_API_KEY = 'test-deepseek-key';
  process.env.AI_MODEL_FLASH = 'local-model';
  process.env.AI_MODEL_PRO = 'local-model-pro';
  assert.equal(flashModel(), 'deepseek-flash');
  assert.equal(proModel(), 'deepseek-flash');
});
