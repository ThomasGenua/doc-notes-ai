import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { stripReasoning } from './reasoning.js';
import { chatModel } from './chat-model.js';

describe('stripReasoning', () => {
  it('drops a think block and keeps the answer', () => {
    assert.equal(stripReasoning('<think>step 1\nstep 2</think>\n\nSOAP note'), 'SOAP note');
  });
  it('drops an orphan closing tag prefix', () => {
    assert.equal(stripReasoning('thinking...\n</think>\n{"a":1}'), '{"a":1}');
  });
  it('leaves plain content alone', () => {
    assert.equal(stripReasoning('plain answer'), 'plain answer');
  });
});

describe('chatModel', () => {
  it('uses the default unless AI_CHAT_MODEL is set', () => {
    const prev = process.env.AI_CHAT_MODEL;
    delete process.env.AI_CHAT_MODEL;
    assert.equal(chatModel('google/gemini-2.5-flash'), 'google/gemini-2.5-flash');
    process.env.AI_CHAT_MODEL = ' ii-medical-8b ';
    assert.equal(chatModel('google/gemini-2.5-flash'), 'ii-medical-8b');
    if (prev === undefined) delete process.env.AI_CHAT_MODEL; else process.env.AI_CHAT_MODEL = prev;
  });
});
