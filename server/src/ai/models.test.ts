import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { flashModel, proModel } from './models.js';

const saved = {
  flash: process.env.AI_MODEL_FLASH,
  pro: process.env.AI_MODEL_PRO,
  deepseek: process.env.DEEPSEEK_API_KEY,
  gateway: process.env.AI_GATEWAY_URL,
};
const restore = (key: string, value: string | undefined) => {
  if (value === undefined) delete process.env[key]; else process.env[key] = value;
};
afterEach(() => {
  restore('AI_MODEL_FLASH', saved.flash);
  restore('AI_MODEL_PRO', saved.pro);
  restore('DEEPSEEK_API_KEY', saved.deepseek);
  restore('AI_GATEWAY_URL', saved.gateway);
});

test('defaults to the hosted gateway model ids', () => {
  delete process.env.AI_MODEL_FLASH; delete process.env.AI_MODEL_PRO;
  delete process.env.DEEPSEEK_API_KEY; delete process.env.AI_GATEWAY_URL;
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

test('an explicit AI_MODEL_FLASH wins over the DeepSeek default', () => {
  delete process.env.AI_MODEL_PRO; delete process.env.AI_GATEWAY_URL;
  process.env.DEEPSEEK_API_KEY = 'test-deepseek-key';
  process.env.AI_MODEL_FLASH = 'local-model';
  assert.equal(flashModel(), 'local-model');
  assert.equal(proModel(), 'local-model');
});
