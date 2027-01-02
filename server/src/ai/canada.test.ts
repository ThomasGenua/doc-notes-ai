import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import type { ConverseCommandInput } from '@aws-sdk/client-bedrock-runtime';
import type { converse } from './us-adapters.js';

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);
process.env.DATABASE_URL ??= 'postgres://gptdoc_api@localhost:5432/gptdoc';
process.env.JWT_SIGNING_KEY ??= 'test-signing-key-that-is-long-enough';

const { config } = await import('../config.js');
const { canadaChat, chatFetch, converseInput } = await import('./canada-chat.js');
const { canadaModelRefusal } = await import('./canada.js');
const { boundaryPublicState, dataBoundaryRefusal } = await import('./boundary.js');
const providers = await import('./providers.js');
const { flashModel, proModel } = await import('./models.js');
const { transcribeModel, transcribeProvider, transcribeUpstream, isRefusal } = await import('./transcribe.js');
const { usTranscribe } = await import('./us-adapters.js');
const { pieceWav } = await import('./wav-review.js');

const SONNET = 'ca.anthropic.claude-sonnet-5-5';
const HAIKU = 'ca.anthropic.claude-haiku-5-5';
const ENV = {
  AI_CANADA_ROUTE: 'aws',
  AI_CANADA_MODEL_FLASH: undefined,
  AI_CANADA_MODEL_PRO: undefined,
  // Left over from the previous provider: none of these may be used.
  AI_GATEWAY_URL: 'https://gateway.example.com/v1/chat/completions',
  AI_GATEWAY_API_KEY: 'old-gateway-key',
  DEEPSEEK_API_KEY: 'old-deepseek-key',
  DEEPGRAM_API_KEY: 'old-deepgram-key',
  AI_TRANSCRIBE_URL: 'https://api.openai.com/v1/audio/transcriptions',
} as const;
const savedEnv = Object.fromEntries(Object.keys(ENV).map((key) => [key, process.env[key]]));
const savedConfig = { ...config };

function setEnv(values: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

beforeEach(() => {
  setEnv(ENV);
  config.NODE_ENV = 'production';
  config.AI_DATA_BOUNDARY_ACKNOWLEDGED = true;
  config.AI_CANADA_DATA_TERMS_CONFIRMED = true;
  config.AI_TRANSCRIBE_PROVIDER = 'deepgram';
});
after(() => {
  setEnv(savedEnv);
  Object.assign(config, savedConfig);
});

describe('Canadian route configuration', () => {
  it('covers text and audio with one switch and ignores every other provider setting', () => {
    assert.equal(providers.usesDeepSeek(), false);
    assert.equal(new URL(providers.gatewayUrl()).host, 'bedrock-runtime.ca-central-1.amazonaws.com');
    assert.doesNotMatch(providers.gatewayApiKey(), /old-/);
    assert.equal(providers.transcribeUrl(false), null);
    assert.deepEqual([flashModel(), proModel()], [SONNET, SONNET]);
    assert.equal(transcribeProvider(), 'aws-canada');
    assert.equal(transcribeModel(), 'aws-transcribe');
  });

  it('accepts only Canada inference profiles, in every environment', () => {
    config.NODE_ENV = 'development';
    for (const model of [
      'us.anthropic.claude-sonnet-5-5', 'global.anthropic.claude-sonnet-5-5', 'anthropic.claude-sonnet-5-5',
      'arn:aws:bedrock:ca-central-1:111122223333:inference-profile/ca.anthropic.claude-sonnet-5-5', 'deepseek-flash', 'CA.anthropic.claude-x',
    ]) {
      process.env.AI_CANADA_MODEL_PRO = model;
      assert.match(canadaModelRefusal() ?? '', /Canada inference profiles/, model);
      assert.notEqual(dataBoundaryRefusal(), null, model);
      assert.equal(boundaryPublicState().residesInCanada, false, model);
    }
    process.env.AI_CANADA_MODEL_PRO = HAIKU;
    assert.equal(dataBoundaryRefusal(), null);
  });

  it('needs both operator statements in production before it is open or called Canadian', () => {
    assert.equal(dataBoundaryRefusal(), null);
    assert.equal(boundaryPublicState().consentKind, 'in-canada');
    config.AI_CANADA_DATA_TERMS_CONFIRMED = false;
    assert.match(dataBoundaryRefusal() ?? '', /opt-out/);
    assert.equal(boundaryPublicState().consentKind, 'cross-border');
    config.AI_CANADA_DATA_TERMS_CONFIRMED = true;
    config.AI_DATA_BOUNDARY_ACKNOWLEDGED = false;
    assert.match(dataBoundaryRefusal() ?? '', /not been acknowledged/);
  });

  it('does not fail over to another provider', async () => {
    let calls = 0;
    await assert.rejects(
      providers.chatCompletionWithFailover({ system: 's', user: 'u', maxTokens: 10, fetchImpl: async () => { calls += 1; return new Response(); } }),
      providers.AiProviderNotConfiguredError,
    );
    assert.equal(calls, 0);
  });
});

describe('Canadian chat translation', () => {
  const tool = { type: 'function', function: { name: 'triage', description: 'd', parameters: { type: 'object' } } };
  const ask = { model: SONNET, messages: [{ role: 'system', content: 'Rules' }, { role: 'user', content: 'Synthetic text' }] };
  const reply = (content: unknown[], stopReason = 'end_turn') =>
    (async () => ({ stopReason, output: { message: { role: 'assistant', content } } })) as unknown as typeof converse;
  const signal = () => AbortSignal.timeout(5_000);

  it('translates text, images, history and limits', () => {
    const input = converseInput({
      model: SONNET,
      max_tokens: 750,
      messages: [
        { role: 'system', content: 'Rules' },
        { role: 'assistant', content: 'Hello' },
        { role: 'user', content: 'one' },
        { role: 'user', content: [{ type: 'text', text: 'two' }, { type: 'image_url', image_url: { url: 'data:image/jpg;base64,AAAA' } }] },
      ],
    });
    assert.deepEqual(input.system, [{ text: 'Rules' }]);
    assert.deepEqual(input.messages?.map((m) => m.role), ['user', 'assistant', 'user']);
    assert.deepEqual(input.messages?.[2]?.content, [
      { text: 'one' }, { text: 'two' }, { image: { format: 'jpeg', source: { bytes: Buffer.from('AAAA', 'base64') } } },
    ]);
    assert.ok(input.inferenceConfig!.maxTokens! >= 750);
    assert.deepEqual(input.additionalModelRequestFields, { thinking: { type: 'between_tools' }, output_config: { effort: 'medium' } });
    assert.deepEqual(converseInput({ ...ask, model: HAIKU }).additionalModelRequestFields, { thinking: { type: 'disabled' }, output_config: { effort: 'medium' } });
  });

  it('asks for the tool instead of forcing it, and returns its arguments', async () => {
    let sent: ConverseCommandInput | undefined;
    let region = '';
    const response = await canadaChat({ ...ask, tools: [tool] }, signal(), (async (r: string, input: ConverseCommandInput) => {
      region = r; sent = input;
      return { stopReason: 'tool_use', output: { message: { content: [{ toolUse: { name: 'triage', input: { urgency: 'high' } } }] } } };
    }) as unknown as typeof converse);
    assert.equal(region, 'ca-central-1');
    assert.deepEqual(sent?.toolConfig?.toolChoice, { auto: {} });
    assert.match(JSON.stringify(sent?.system), /calling the triage tool/);
    const wire = await response.json() as { choices: { message: { tool_calls: { function: { arguments: string } }[] } }[] };
    assert.deepEqual(JSON.parse(wire.choices[0]!.message.tool_calls[0]!.function.arguments), { urgency: 'high' });
  });

  it('unwraps fenced JSON, and streams the finished answer as one event', async () => {
    const fenced = await canadaChat({ ...ask, response_format: { type: 'json_object' } }, signal(), reply([{ text: '```json\n{"a":1}\n```' }]));
    assert.equal((await fenced.json() as { choices: { message: { content: string } }[] }).choices[0]!.message.content, '{"a":1}');
    const stream = await canadaChat({ ...ask, stream: true }, signal(), reply([{ text: 'answer' }]));
    assert.equal(stream.headers.get('content-type'), 'text/event-stream');
    assert.equal(await stream.text(), 'data: {"choices":[{"delta":{"content":"answer"}}]}\n\ndata: [DONE]\n\n');
  });

  it('never passes off a cut-off, withheld or empty answer as a whole one', async () => {
    for (const reason of ['max_tokens', 'refusal', 'content_filtered', 'model_context_window_exceeded']) {
      assert.equal((await canadaChat(ask, signal(), reply([{ text: 'half a no' }], reason))).status, 502, reason);
    }
    assert.equal((await canadaChat(ask, signal(), reply([]))).status, 502);
  });

  it('reports AWS failures by class without the message, and keeps a timeout a timeout', async () => {
    const failing = (name: string) => (async () => { throw Object.assign(new Error('quotes the patient'), { name }); }) as unknown as typeof converse;
    for (const [name, status] of [['ThrottlingException', 429], ['ValidationException', 400], ['AccessDeniedException', 403], ['CredentialsProviderError', 503]] as const) {
      const response = await canadaChat(ask, signal(), failing(name));
      assert.equal(response.status, status);
      assert.deepEqual(await response.json(), { error: { type: name } });
    }
    await assert.rejects(canadaChat(ask, AbortSignal.abort(new DOMException('t', 'TimeoutError')), failing('AbortError')), { name: 'TimeoutError' });
  });

  it('sends nothing for a model outside Canada or an input it cannot carry', async () => {
    const never = (async () => assert.fail('reached AWS')) as unknown as typeof converse;
    await assert.rejects(canadaChat({ ...ask, model: 'us.anthropic.claude-sonnet-5-5' }, signal(), never), /not a Canada inference profile/);
    const remote = { ...ask, messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'https://example.com/scan.png' } }] }] };
    assert.equal((await canadaChat(remote, signal(), never)).status, 422);
  });

  it('is plain fetch while the route is off, and never fetch while it is on', async () => {
    const fetched = mock.method(globalThis, 'fetch', async () => new Response('plain'));
    try {
      const init = { method: 'POST', body: JSON.stringify({ ...ask, model: 'not-canadian' }) };
      await assert.rejects(chatFetch('https://gateway.example.com', init));
      assert.equal(fetched.mock.callCount(), 0);
      delete process.env.AI_CANADA_ROUTE;
      assert.equal(await (await chatFetch('https://gateway.example.com', init)).text(), 'plain');
    } finally { fetched.mock.restore(); }
  });
});

it('identifies every language spoken in a mixed recording', async () => {
  const wav = new Blob([new Uint8Array(pieceWav(Buffer.alloc(640, 1)))]);
  await usTranscribe('ca-central-1', wav, null, AbortSignal.timeout(1000), async (_region, input) => {
    assert.equal(input.IdentifyMultipleLanguages, true);
    assert.equal(input.IdentifyLanguage, undefined);
    assert.equal(input.LanguageCode, undefined);
    return '';
  }, true);
});

describe('Canadian transcription', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  const physicianId = randomUUID();
  const actor = { userId: physicianId, email: `canada-${physicianId}@test.local` };
  const wav = new Blob([new Uint8Array(pieceWav(Buffer.alloc(640, 1)))], { type: 'audio/wav' });

  before(async () => {
    db = await import('../db.js');
    await db.withoutActor((tx) => tx.query('INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())', [physicianId, actor.email]));
  });
  after(async () => {
    await db.pool.end();
    if (db.adminPool !== db.pool) await db.adminPool.end();
  });

  const run = (file: Blob, language: string | null, awsTranscribe: typeof usTranscribe, model?: string) =>
    transcribeUpstream({ actor, file, filename: 'r.wav', patientId: null, language, mixed: false, bias: 'Drug names', purpose: 'ai:canada-test',
      awsTranscribe, log: { error: () => {} }, ...(model ? { model } : {}) });
  const disclosures = () => db.withoutActor(async (tx) => (await tx.query<{ row: string }>(
    `SELECT to_jsonb(a)::text AS row FROM public.audit_logs a WHERE physician_id = $1 AND action = 'disclose'`, [physicianId])).rows);

  it('refuses what AWS cannot take, and an unconfirmed account, before recording a disclosure', async () => {
    const never = (async () => assert.fail('reached AWS')) as unknown as typeof usTranscribe;
    const format = await run(new Blob(['not a wav']), 'en', never);
    assert.ok(isRefusal(format) && format.status === 415);
    const language = await run(wav, 'pa', never);
    assert.ok(isRefusal(language) && language.status === 422);
    config.AI_CANADA_DATA_TERMS_CONFIRMED = false;
    const terms = await run(wav, 'en', never);
    assert.ok(isRefusal(terms) && terms.status === 503);
    assert.equal((await disclosures()).length, 0);
  });

  it('sends the recording to Montréal even when a review model is named, and records that', async () => {
    const result = await run(wav, 'fr', (async (region: string) => { assert.equal(region, 'ca-central-1'); return 'texte'; }) as unknown as typeof usTranscribe, 'openai/other');
    assert.deepEqual(result, { text: 'texte', timing: 'none', segments: null });
    const [entry] = await disclosures();
    assert.match(entry!.row, /aws-transcribe via transcribestreaming\.ca-central-1\.amazonaws\.com/);
  });
});
