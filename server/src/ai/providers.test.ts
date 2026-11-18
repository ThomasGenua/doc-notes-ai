import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';

/**
 * Provider config resolution and the small OpenAI-compatible chat client,
 * against a local HTTP stub — no live model is ever contacted.
 *
 * The point of the defaults is the point of the feature: an unconfigured
 * deployment must draft against local LM Studio, never a US-hosted API, so the
 * resolution order is asserted rather than only the override behaviour.
 */
import {
  AI_CHAT_TIMEOUT_MS,
  ChatClientError,
  chatApiKey,
  chatCompletionsUrl,
  chatModel,
  completeChat,
} from './providers.js';

async function withEnv(
  overrides: Record<string, string | undefined>,
  fn: () => void | Promise<void>,
): Promise<void> {
  const prior = new Map<string, string | undefined>();
  for (const key of Object.keys(overrides)) prior.set(key, process.env[key]);
  try {
    for (const [key, value] of Object.entries(overrides)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await fn();
  } finally {
    for (const [key, value] of prior) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const CLEAR = {
  AI_BASE_URL: undefined,
  AI_MODEL: undefined,
  AI_API_KEY: undefined,
  AI_GATEWAY_URL: undefined,
  AI_GATEWAY_API_KEY: undefined,
  DEEPSEEK_API_KEY: undefined,
  OPENAI_API_KEY: undefined,
};

describe('provider configuration defaults', () => {
  it('defaults to local LM Studio Qwen when nothing is configured', async () => {
    await withEnv(CLEAR, () => {
      assert.equal(chatCompletionsUrl(), 'http://127.0.0.1:1234/v1/chat/completions');
      assert.equal(chatModel(), 'qwen3.8-9b-distill');
      assert.equal(chatApiKey(), 'lm-studio');
    });
  });

  it('honours the canonical AI_BASE_URL / AI_MODEL / AI_API_KEY', async () => {
    await withEnv(
      { ...CLEAR, AI_BASE_URL: 'https://ollama.com/v1', AI_MODEL: 'deepseek-v4-pro:cloud', AI_API_KEY: 'ollama-key' },
      () => {
        assert.equal(chatCompletionsUrl(), 'https://ollama.com/v1/chat/completions');
        assert.equal(chatModel(), 'deepseek-v4-pro:cloud');
        assert.equal(chatApiKey(), 'ollama-key');
      },
    );
  });

  it('does not double-append the chat-completions suffix', async () => {
    await withEnv({ ...CLEAR, AI_BASE_URL: 'http://127.0.0.1:1234/v1/chat/completions' }, () => {
      assert.equal(chatCompletionsUrl(), 'http://127.0.0.1:1234/v1/chat/completions');
    });
  });

  it('falls back to the legacy AI_GATEWAY_URL / AI_GATEWAY_API_KEY', async () => {
    await withEnv(
      { ...CLEAR, AI_GATEWAY_URL: 'https://gateway.example.ca/v1/chat/completions', AI_GATEWAY_API_KEY: 'legacy-key' },
      () => {
        assert.equal(chatCompletionsUrl(), 'https://gateway.example.ca/v1/chat/completions');
        assert.equal(chatApiKey(), 'legacy-key');
      },
    );
  });
});

describe('completeChat', () => {
  let server: Server;
  let received: { url: string; auth: string | undefined; body: string };

  before(async () => {
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        received = { url: req.url ?? '', auth: req.headers.authorization, body };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: 'plain-language draft' } }] }));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  });

  after(async () => {
    await new Promise<void>((r) => server.close(() => r()));
  });

  it('POSTs to $AI_BASE_URL/chat/completions and returns the assistant text', async () => {
    const port = (server.address() as { port: number }).port;
    await withEnv({ ...CLEAR, AI_BASE_URL: `http://127.0.0.1:${port}/v1`, AI_MODEL: 'qwen3.8-9b-distill', AI_API_KEY: 'lm-studio' }, async () => {
      const content = await completeChat({
        messages: [
          { role: 'system', content: 'Rewrite in plain language.' },
          { role: 'user', content: 'The patient presents with pharyngitis.' },
        ],
      });
      assert.equal(content, 'plain-language draft');
      assert.equal(received.url, '/v1/chat/completions');
      assert.equal(received.auth, 'Bearer lm-studio');
      const parsed = JSON.parse(received.body) as { model: string; messages: Array<{ role: string }> };
      assert.equal(parsed.model, 'qwen3.8-9b-distill');
      assert.deepEqual(parsed.messages.map((m) => m.role), ['system', 'user']);
    });
  });

  it('reports a clear error when the endpoint is down', async () => {
    // A port with no listener: connection refused, no retry storm.
    await withEnv({ ...CLEAR, AI_BASE_URL: 'http://127.0.0.1:1/v1' }, async () => {
      await assert.rejects(
        completeChat({ messages: [{ role: 'user', content: 'hello' }], timeoutMs: 2000 }),
        (err: unknown) => err instanceof ChatClientError && /could not be reached/.test(err.message),
      );
    });
  });

  it('reports a clear error on a non-2xx upstream response without echoing the body', async () => {
    const status = 500;
    const failing = createServer((_req, res) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'secret clinical echo', type: 'upstream_error' } }));
    });
    await new Promise<void>((r) => failing.listen(0, '127.0.0.1', r));
    const failingPort = (failing.address() as { port: number }).port;
    try {
      await withEnv({ ...CLEAR, AI_BASE_URL: `http://127.0.0.1:${failingPort}/v1` }, async () => {
        await assert.rejects(
          completeChat({ messages: [{ role: 'user', content: 'hello' }], timeoutMs: 2000 }),
          (err: unknown) => err instanceof ChatClientError && err.status === 500 && /returned an error/.test(err.message) && !err.message.includes('secret'),
        );
      });
    } finally {
      await new Promise<void>((r) => failing.close(() => r()));
    }
  });
});

describe('timeout constant', () => {
  it('bounds a single completion so a hung endpoint cannot stall a request', () => {
    assert.ok(AI_CHAT_TIMEOUT_MS > 0);
  });
});
