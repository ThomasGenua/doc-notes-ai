import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { ChatError, requestChat, type ChatOptions, type ChatRequest } from './chat.js';
import { configuredProviders } from './providers.js';
import { AI_FUNCTIONS } from './registry.js';
import { formatAiResult } from './results.js';
import { generateBrief, triageMessage } from '../clinical/ai-drafts.js';

const gateway = 'https://synthetic-gateway.invalid/v1/chat/completions';
const anthropic = 'https://synthetic-claude.invalid/v1/messages';
const envKeys = ['AI_PROVIDER_ORDER', 'AI_GATEWAY_URL', 'AI_GATEWAY_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY',
  'ANTHROPIC_API_URL', 'ANTHROPIC_MODEL', 'ANTHROPIC_FAST_MODEL', 'OPENAI_FAST_MODEL', 'OPENAI_PRO_MODEL'];
const saved = new Map(envKeys.map(key => [key, process.env[key]]));
const request: ChatRequest = { tier: 'fast', systemPrompt: 'Synthetic system', messages: [
  { role: 'user', content: 'Earlier question' }, { role: 'assistant', content: 'Earlier reply' }, { role: 'user', content: 'Synthetic example' },
] };
const log = { warn: mock.fn((_fields: Record<string, unknown>, _event: string) => {}) };
const options: ChatOptions = { log };
const openAiOk = () => Response.json({ choices: [{ message: { content: 'Synthetic result' } }] });
const anthropicOk = (text = 'Synthetic result') => Response.json({ content: [{ type: 'text', text }] });
function both() { process.env.OPENAI_API_KEY = 'fixture'; process.env.ANTHROPIC_API_KEY = 'fixture'; }
function unavailable(status: number) { return Response.json({ error: { message: 'synthetic upstream detail' } }, { status }); }
function events(...objects: unknown[]) {
  return new Response(objects.map(obj => `data: ${obj === '[DONE]' ? obj : JSON.stringify(obj)}\r\n\r\n`).join(''));
}
const overloaded = { type: 'error', error: { type: 'overloaded_error' } };
const textEvent = { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Synthetic text' } };

describe('clinical chat transport', () => {
  beforeEach(() => {
    envKeys.forEach(key => delete process.env[key]);
    process.env.AI_GATEWAY_URL = gateway;
    process.env.ANTHROPIC_API_URL = anthropic;
    log.warn.mock.resetCalls();
  });
  afterEach(() => {
    mock.restoreAll();
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });

  it('serves OpenAI alone with the configured tier, system and history', async () => {
    process.env.AI_GATEWAY_API_KEY = 'fixture';
    process.env.OPENAI_FAST_MODEL = 'fixture-fast';
    const fetcher = mock.method(globalThis, 'fetch', async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
      assert.equal(url, gateway);
      const body = JSON.parse(String(init?.body));
      assert.equal(body.model, 'fixture-fast');
      assert.deepEqual(body.messages, [{ role: 'system', content: request.systemPrompt }, ...request.messages]);
      return openAiOk();
    });
    assert.equal((await requestChat(request, options)).content, 'Synthetic result');
    assert.equal(fetcher.mock.callCount(), 1);
  });

  it('serves Anthropic alone with system, history, both model tiers and JSON parity', async () => {
    process.env.ANTHROPIC_API_KEY = 'fixture';
    process.env.ANTHROPIC_MODEL = 'fixture-pro';
    process.env.ANTHROPIC_FAST_MODEL = 'fixture-fast';
    const models: string[] = [];
    mock.method(globalThis, 'fetch', async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
      assert.equal(url, anthropic);
      const body = JSON.parse(String(init?.body));
      models.push(body.model);
      assert.ok(body.system.startsWith(request.systemPrompt));
      assert.match(body.system, /JSON object/);
      assert.deepEqual(body.messages, request.messages);
      return anthropicOk('```json\n{"turns":[]}\n```');
    });
    const spec = AI_FUNCTIONS['diarize-transcript']!;
    for (const tier of ['fast', 'pro'] as const) {
      const result = await requestChat({ ...request, tier, json: true }, options);
      assert.deepEqual(formatAiResult(spec, result, log), { turns: [] });
    }
    assert.deepEqual(models, ['fixture-fast', 'fixture-pro']);
  });

  it('records each actual recipient before sending and fails over once on 429', async () => {
    both(); process.env.AI_PROVIDER_ORDER = 'openai,openai,anthropic';
    const order: string[] = [];
    mock.method(globalThis, 'fetch', async (url: Parameters<typeof fetch>[0]) => {
      order.push(String(url));
      return url === gateway ? unavailable(429) : anthropicOk();
    });
    const result = await requestChat(request, { log, beforeSend: async p => { order.push(p); } });
    assert.equal(result.content, 'Synthetic result');
    assert.deepEqual(order, ['openai', gateway, 'anthropic', anthropic]);
    assert.deepEqual(log.warn.mock.calls[0]?.arguments, [{ from: 'openai', to: 'anthropic', statusClass: '4xx' }, 'ai_provider_failover']);
  });

  it('refuses a second disclosure when its audit fails', async () => {
    both();
    const fetcher = mock.method(globalThis, 'fetch', async () => unavailable(503));
    await assert.rejects(requestChat(request, { log, beforeSend: async p => {
      if (p === 'anthropic') throw new Error('synthetic audit failure');
    } }), { status: 500 });
    assert.equal(fetcher.mock.callCount(), 1);
  });

  for (const status of [400, 401, 402, 403, 404, 422]) {
    it(`keeps HTTP ${status} terminal`, async () => {
      both();
      const fetcher = mock.method(globalThis, 'fetch', async () => unavailable(status));
      await assert.rejects(requestChat(request, options), ChatError);
      assert.equal(fetcher.mock.callCount(), 1);
    });
  }
  it('tries each provider once across network errors, 408 and other 5xx statuses', async () => {
    both();
    for (const status of [0, 408, 501, 529]) {
      const fetcher = mock.method(globalThis, 'fetch', async () => {
        if (status === 0) throw new TypeError('synthetic network failure');
        return unavailable(status);
      });
      await assert.rejects(requestChat(request, options), ChatError);
      assert.equal(fetcher.mock.callCount(), 2);
      fetcher.mock.restore();
    }
  });

  it('keeps the timeout active while reading the response body', async () => {
    both();
    const fetcher = mock.method(globalThis, 'fetch', async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
      if (url === anthropic) return anthropicOk();
      return new Response(new ReadableStream({ start(controller) {
        init?.signal?.addEventListener('abort', () => controller.error(new Error('timeout')), { once: true });
      } }));
    });
    const keepAlive = setTimeout(() => {}, 500);
    try { assert.equal((await requestChat(request, { log, timeoutMs: 10 })).content, 'Synthetic result'); }
    finally { clearTimeout(keepAlive); }
    assert.equal(fetcher.mock.callCount(), 2);
  });

  it('treats refusals and malformed content as terminal', async () => {
    both();
    for (const payload of [
      { choices: [{ message: { refusal: 'declined' } }] },
      { choices: [{ finish_reason: 'content_filter' }] },
      { choices: [] },
    ]) {
      const fetcher = mock.method(globalThis, 'fetch', async () => Response.json(payload));
      await assert.rejects(requestChat(request, options), ChatError);
      assert.equal(fetcher.mock.callCount(), 1);
      fetcher.mock.restore();
    }
    process.env.AI_PROVIDER_ORDER = 'anthropic,openai';
    const fetcher = mock.method(globalThis, 'fetch', async () => Response.json({ stop_reason: 'refusal', content: [] }));
    await assert.rejects(requestChat(request, options), { status: 422 });
    assert.equal(fetcher.mock.callCount(), 1);
  });

  it('converts chart OCR base64 vision blocks and assistant PDFs to Anthropic sources', async () => {
    process.env.ANTHROPIC_API_KEY = 'fixture';
    const spec = AI_FUNCTIONS['ocr-chart-import']!;
    const fetcher = mock.method(globalThis, 'fetch', async (_url: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      const blocks = body.messages[0].content;
      assert.equal(blocks[0].type, 'text');
      assert.deepEqual(blocks[1], { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'YWJj' } });
      assert.deepEqual(blocks[2], { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'YWJj' } });
      return anthropicOk('{"problems":[]}');
    });
    const blocks = spec.buildUserMessage({ imageBase64: 'YWJj', mimeType: 'image/png' });
    assert.ok(Array.isArray(blocks));
    blocks.push({ type: 'file', file: { filename: 'synthetic.pdf', file_data: 'data:application/pdf;base64,YWJj' } });
    await requestChat({ ...spec, messages: [{ role: 'user', content: blocks }] }, options);
    assert.equal(fetcher.mock.callCount(), 1);
  });

  it('uses Anthropic for pre-charting and named, forced triage tools', async () => {
    process.env.ANTHROPIC_API_KEY = 'fixture';
    const input = { category: 'admin', urgency: 'low', suggested_reply: 'Synthetic reply' };
    mock.method(globalThis, 'fetch', async (_url: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      if (!body.tools) return anthropicOk('Synthetic brief');
      assert.equal(body.tools[0].name, 'triage');
      assert.deepEqual(body.tools[0].input_schema.required, ['category', 'urgency', 'suggested_reply']);
      assert.equal(body.tool_choice.type, 'tool');
      assert.equal(body.tool_choice.name, 'triage');
      return Response.json({ content: [{ type: 'tool_use', name: 'triage', input }] });
    });
    assert.equal(await generateBrief('visit', null, {}, options), 'Synthetic brief');
    assert.deepEqual(await triageMessage('Synthetic subject', 'Synthetic message', options), input);
  });

  it('recovers from a truncated OpenAI stream before the first client byte', async () => {
    both();
    mock.method(globalThis, 'fetch', async (url: Parameters<typeof fetch>[0]) => url === gateway
      ? events({ choices: [{ delta: { role: 'assistant' } }] })
      : events({ type: 'ping' }, textEvent, { type: 'message_stop' }));
    const frames: string[] = [];
    await requestChat(request, { log, write: frame => frames.push(frame) });
    assert.deepEqual(frames, ['data: {"choices":[{"delta":{"content":"Synthetic text"}}]}\n\n', 'data: [DONE]\n\n']);
    assert.equal(log.warn.mock.callCount(), 1);
  });

  it('handles an Anthropic in-stream overloaded_error before and after a client write', async () => {
    both(); process.env.AI_PROVIDER_ORDER = 'anthropic,openai';
    for (const partial of [false, true]) {
      const fetcher = mock.method(globalThis, 'fetch', async (url: Parameters<typeof fetch>[0]) => url === anthropic
        ? events(...(partial ? [textEvent] : [{ type: 'message_start' }]), overloaded)
        : events({ choices: [{ delta: { content: 'Recovered' } }] }, '[DONE]'));
      const frames: string[] = [];
      const task = requestChat(request, { log, write: frame => frames.push(frame) });
      if (partial) {
        await assert.rejects(task, ChatError);
        assert.equal(fetcher.mock.callCount(), 1);
        assert.equal(frames.length, 1);
      } else {
        await task;
        assert.equal(fetcher.mock.callCount(), 2);
        assert.match(frames[0]!, /Recovered/);
      }
      fetcher.mock.restore();
    }
  });

  it('does not send to an inferred OpenAI URL and returns the existing 503', async () => {
    process.env.OPENAI_API_KEY = 'fixture';
    delete process.env.AI_GATEWAY_URL;
    const fetcher = mock.method(globalThis, 'fetch', async () => openAiOk());
    assert.deepEqual(configuredProviders(), []);
    await assert.rejects(requestChat(request, options), { status: 503, message: 'AI service is not configured' });
    assert.equal(fetcher.mock.callCount(), 0);
  });
});
