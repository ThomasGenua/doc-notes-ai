import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AiProviderNotConfiguredError,
  anthropicMessagesUrl,
  anthropicModel,
  chatCompletionWithFailover,
  gatewayUrl,
  chatModel,
  gatewayApiKey,
  transcribeUrl,
} from './providers.js';
import { flashModel, proModel } from './models.js';
import { AI_FUNCTIONS, resolveSpec } from './registry.js';

/**
 * The one chat path, offline.
 *
 * Every request is a stub: no provider is called, nothing costs money, and the
 * environment is restored in `finally` because these functions read
 * process.env at call time. The properties worth holding are narrow and
 * deliberate — the primary provider is used alone when it answers, Anthropic
 * is tried once and only for availability failures, and a retired model id
 * cannot quietly return.
 */

const ENV_KEYS = [
  'AI_GATEWAY_URL',
  'AI_GATEWAY_API_KEY',
  'AI_MODEL_FLASH',
  'AI_MODEL_PRO',
  'AI_TRANSCRIBE_URL',
  'DEEPSEEK_API_KEY',
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_API_URL',
  'ANTHROPIC_MODEL',
] as const;

function saveEnv(): Map<string, string | undefined> {
  return new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
}

function restoreEnv(saved: Map<string, string | undefined>): void {
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

function clearChatEnv(): void {
  for (const key of ENV_KEYS) delete process.env[key];
}

interface Call {
  url: string;
  init?: RequestInit;
}

function requestFrom(calls: readonly Call[], index: number): Call {
  const call = calls[index];
  assert.ok(call, `expected fetch call ${index}`);
  return call;
}

function bodyOf(call: Call): Record<string, unknown> {
  return JSON.parse(String(call.init?.body)) as Record<string, unknown>;
}

describe('chatCompletionWithFailover', () => {
  it('uses the primary provider and never calls Anthropic', async () => {
    const saved = saveEnv();
    try {
      clearChatEnv();
      process.env.DEEPSEEK_API_KEY = 'test-deepseek-key';

      const calls: Call[] = [];
      const result = await chatCompletionWithFailover({
        system: 'system prompt',
        user: 'user payload',
        maxTokens: 321,
        fetchImpl: async (input, init) => {
          calls.push({ url: String(input), ...(init ? { init } : {}) });
          return Response.json({ choices: [{ message: { content: 'deepseek answer' } }] });
        },
      });

      assert.equal(calls.length, 1);
      assert.equal(requestFrom(calls, 0).url, 'https://api.deepseek.com/chat/completions');
      const body = bodyOf(requestFrom(calls, 0));
      assert.equal(body.model, 'deepseek-flash');
      assert.equal(body.max_tokens, 321);
      assert.equal(result.provider, 'deepseek');
      assert.equal(result.model, 'deepseek-flash');
      assert.equal(result.failover, false);
      assert.equal(result.content, 'deepseek answer');
    } finally {
      restoreEnv(saved);
    }
  });

  it('fails over to Anthropic once when the primary returns 503', async () => {
    const saved = saveEnv();
    try {
      clearChatEnv();
      process.env.DEEPSEEK_API_KEY = 'test-deepseek-key';
      process.env.ANTHROPIC_API_KEY = 'test-anthropic-key';

      const calls: Call[] = [];
      const result = await chatCompletionWithFailover({
        system: 'system prompt',
        user: 'user payload',
        maxTokens: 4500,
        fetchImpl: async (input, init) => {
          calls.push({ url: String(input), ...(init ? { init } : {}) });
          if (calls.length === 1) return new Response('{}', { status: 503 });
          return Response.json({ content: [{ type: 'text', text: 'anthropic answer' }] });
        },
      });

      assert.equal(calls.length, 2);
      assert.equal(requestFrom(calls, 0).url, 'https://api.deepseek.com/chat/completions');
      assert.equal(anthropicMessagesUrl(), 'https://api.anthropic.com/v1/messages');
      assert.equal(requestFrom(calls, 1).url, anthropicMessagesUrl());
      const body = bodyOf(requestFrom(calls, 1));
      assert.equal(body.model, anthropicModel());
      assert.equal(anthropicModel(), 'claude-sonnet-5-5');
      assert.equal(body.system, 'system prompt');
      assert.equal(body.max_tokens, 4500);
      assert.deepEqual(body.messages, [{ role: 'user', content: 'user payload' }]);
      assert.equal(result.provider, 'anthropic');
      assert.equal(result.model, anthropicModel());
      assert.equal(result.failover, true);
      assert.equal(result.content, 'anthropic answer');
    } finally {
      restoreEnv(saved);
    }
  });

  it('does not fail over on a 401', async () => {
    const saved = saveEnv();
    try {
      clearChatEnv();
      process.env.DEEPSEEK_API_KEY = 'test-deepseek-key';
      process.env.ANTHROPIC_API_KEY = 'test-anthropic-key';

      let calls = 0;
      await assert.rejects(
        chatCompletionWithFailover({
          system: 'system prompt',
          user: 'user payload',
          maxTokens: 100,
          fetchImpl: async () => {
            calls += 1;
            return new Response('{}', { status: 401 });
          },
        }),
        /401/,
      );
      assert.equal(calls, 1);
    } finally {
      restoreEnv(saved);
    }
  });

  it('fails over once when the primary throws a transport error', async () => {
    const saved = saveEnv();
    try {
      clearChatEnv();
      process.env.DEEPSEEK_API_KEY = 'test-deepseek-key';
      process.env.ANTHROPIC_API_KEY = 'test-anthropic-key';

      let calls = 0;
      const result = await chatCompletionWithFailover({
        system: 'system prompt',
        user: 'user payload',
        maxTokens: 100,
        fetchImpl: async () => {
          calls += 1;
          if (calls === 1) throw new TypeError('fetch failed');
          return Response.json({ content: [{ type: 'text', text: 'recovered' }] });
        },
      });

      assert.equal(calls, 2);
      assert.equal(result.provider, 'anthropic');
      assert.equal(result.failover, true);
      assert.equal(result.content, 'recovered');
    } finally {
      restoreEnv(saved);
    }
  });

  it('throws the typed not-configured error without a fetch when no provider is configured', async () => {
    const saved = saveEnv();
    try {
      clearChatEnv();

      let calls = 0;
      await assert.rejects(
        chatCompletionWithFailover({
          system: 'system prompt',
          user: 'user payload',
          maxTokens: 100,
          fetchImpl: async () => {
            calls += 1;
            return Response.json({});
          },
        }),
        (err: unknown) => err instanceof AiProviderNotConfiguredError,
      );
      assert.equal(calls, 0);
    } finally {
      restoreEnv(saved);
    }
  });

  it('leaves gateway resolution unchanged when AI_GATEWAY_URL is set', async () => {
    const saved = saveEnv();
    try {
      clearChatEnv();
      process.env.AI_GATEWAY_URL = 'https://gateway.example.ca/v1/chat/completions';
      process.env.AI_GATEWAY_API_KEY = 'gateway-key';
      process.env.DEEPSEEK_API_KEY = 'test-deepseek-key';

      assert.equal(gatewayUrl(), 'https://gateway.example.ca/v1/chat/completions');
      // Neither the DeepSeek key nor its extra body field reaches the gateway.
      assert.equal(gatewayApiKey(), 'gateway-key');
      assert.deepEqual(chatModel('gateway-model'), { model: 'gateway-model' });

      let calls = 0;
      await assert.rejects(
        chatCompletionWithFailover({
          system: 'system prompt',
          user: 'user payload',
          maxTokens: 100,
          fetchImpl: async () => {
            calls += 1;
            return Response.json({});
          },
        }),
        (err: unknown) => err instanceof AiProviderNotConfiguredError,
      );
      assert.equal(calls, 0);
    } finally {
      restoreEnv(saved);
    }
  });
});

describe('DeepSeek is the text provider for everything', () => {
  for (const url of [undefined, 'https://api.deepseek.com/chat/completions']) {
    it(`uses its URL, key and model with AI_GATEWAY_URL ${url ? 'naming it' : 'empty'}`, () => {
      const saved = saveEnv();
      try {
        clearChatEnv();
        if (url) process.env.AI_GATEWAY_URL = url;
        process.env.AI_GATEWAY_API_KEY = 'other-provider-key';
        process.env.AI_MODEL_FLASH = 'google/left-over';
        process.env.AI_MODEL_PRO = 'google/left-over-pro';
        assert.equal(gatewayUrl(), 'https://api.deepseek.com/chat/completions');
        assert.equal(gatewayApiKey(), '', "another provider's key is never sent to DeepSeek");
        process.env.DEEPSEEK_API_KEY = 'ds-key';
        assert.equal(gatewayApiKey(), 'ds-key');
        assert.equal(flashModel(), 'deepseek-flash');
        assert.equal(proModel(), 'deepseek-flash');
        // Forced tool calls answer 400 while DeepSeek is thinking.
        assert.deepEqual(chatModel(proModel()), { model: 'deepseek-flash', thinking: { type: 'disabled' } });
      } finally {
        restoreEnv(saved);
      }
    });
  }

  it('never derives an audio address from DeepSeek, and has no production default for it', () => {
    const saved = saveEnv();
    try {
      clearChatEnv();
      for (const url of ['', 'https://api.deepseek.com/chat/completions']) {
        process.env.AI_GATEWAY_URL = url;
        assert.equal(transcribeUrl(true), null);
        assert.equal(transcribeUrl(false), 'https://ai.gateway.lovable.dev/v1/audio/transcriptions');
      }
      // A gateway deployment keeps audio on its own origin...
      process.env.AI_GATEWAY_URL = 'https://gateway.example.ca/v1/chat/completions';
      assert.equal(transcribeUrl(true), 'https://gateway.example.ca/v1/audio/transcriptions');
      process.env.AI_GATEWAY_URL = 'not a url';
      assert.equal(transcribeUrl(true), null);
      // ...unless AI_TRANSCRIBE_URL names another one, which wins wherever text goes.
      for (const url of ['https://api.deepseek.com/chat/completions', 'https://gateway.example.ca/v1/chat/completions']) {
        process.env.AI_GATEWAY_URL = url;
        process.env.AI_TRANSCRIBE_URL = 'https://speech.example.ca/v1/audio/transcriptions';
        assert.equal(transcribeUrl(true), 'https://speech.example.ca/v1/audio/transcriptions');
        for (const bad of ['http://speech.example.ca/x', 'https://u:p@speech.example.ca/x', 'https://speech.example.ca/x?k=1', 'nope']) {
          process.env.AI_TRANSCRIBE_URL = bad;
          assert.equal(transcribeUrl(true), null);
        }
      }
    } finally {
      restoreEnv(saved);
    }
  });

  it('says JSON in every JSON-mode prompt, which DeepSeek requires', () => {
    const requests: Array<[string, Record<string, unknown>]> = [
      ...Object.keys(AI_FUNCTIONS).map((name): [string, Record<string, unknown>] => [name, {}]),
      ['analyze-denial', {}],
      ['analyze-denial', { mode: 'appeal' }],
      ['visit-copilot', {}],
      ['visit-copilot', { mode: 'icd10-suggestions' }],
    ];
    for (const [name, body] of requests) {
      const spec = resolveSpec(name, body);
      if (spec.json) assert.match(spec.systemPrompt, /json/i, name);
    }
  });

  it('leaves no chat call resolving its own key or hard-coding a model', () => {
    const own = ['process.env.AI', 'GATEWAY_API_KEY'].join('_');
    const offenders = sourceFiles(SRC_ROOT)
      .filter((file) => !file.endsWith('.test.ts') && !/[\\/]ai[\\/](providers|transcribe)\.ts$/.test(file))
      .filter((file) => {
        const text = readFileSync(file, 'utf8');
        return text.includes(own) || /\bmodel: ?(flashModel|proModel)\(\)/.test(text);
      });
    assert.deepEqual(offenders, []);
  });
});

const SRC_ROOT = fileURLToPath(new URL('..', import.meta.url));

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith('.ts') ? [full] : [];
  });
}

describe('retired model ids', () => {
  it('does not name the retired DeepSeek chat id anywhere in server/src', () => {
    // Built at run time so this assertion does not satisfy itself.
    const retired = ['deepseek', 'chat'].join('-');
    const offenders = sourceFiles(SRC_ROOT).filter((file) => readFileSync(file, 'utf8').includes(retired));
    assert.deepEqual(offenders, []);
  });
});
