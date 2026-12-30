import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * Transcription provider independence: AI_TRANSCRIBE_PROVIDER=deepseek sends
 * audio to DeepSeek's speech-to-text endpoint (whole-file, sliced server-side)
 * without involving the chat gateway, AI_TRANSCRIBE_PROVIDER=deepgram is not
 * suppressed by AI_GATEWAY_URL any more, AI_TRANSCRIBE_URL points the gateway
 * provider at an OpenAI-compatible server of its own, and the disclosure
 * records what DeepSeek was and was not sent.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('DeepSeek ASR transcription', { skip: !HAS_DB }, () => {
  interface Hit { url: string; authorization: string | undefined; body: string }
  let asrHits: Hit[] = [];
  let chatHits: Hit[] = [];
  let whisperHits: Hit[] = [];
  let deepgramHits: Hit[] = [];
  let asrStatus = 200;
  let asrTexts: string[] = ['first part', 'second part'];
  let asr: Server;
  let chat: Server;
  let whisper: Server;
  let deepgram: Server;
  let api: Server;
  let baseUrl = '';
  let token = '';
  let physicianId = '';
  let pool: typeof import('../db.js').pool;
  let config: typeof import('../config.js').config;

  function readBody(req: import('node:http').IncomingMessage): Promise<Buffer> {
    return new Promise((resolve) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => resolve(Buffer.concat(chunks)));
    });
  }

  function listen(server: Server): Promise<number> {
    return new Promise((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve((server.address() as { port: number }).port));
    });
  }

  before(async () => {
    asr = createServer((req, res) => {
      void readBody(req).then((buf) => {
        const index = asrHits.length;
        asrHits.push({ url: req.url ?? '', authorization: req.headers.authorization, body: buf.toString('latin1') });
        res.statusCode = asrStatus;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ request_id: `req-${index}`, text: asrTexts[index] ?? '', duration_ms: 1000 }));
      });
    });
    chat = createServer((req, res) => {
      void readBody(req).then((buf) => {
        chatHits.push({ url: req.url ?? '', authorization: req.headers.authorization, body: buf.toString('latin1') });
        res.setHeader('Content-Type', 'application/json');
        res.end(
          (req.url ?? '').includes('/audio/transcriptions')
            ? JSON.stringify({ text: 'gateway text' })
            : JSON.stringify({ choices: [{ message: { content: 'ok' } }] }),
        );
      });
    });
    whisper = createServer((req, res) => {
      void readBody(req).then((buf) => {
        whisperHits.push({ url: req.url ?? '', authorization: req.headers.authorization, body: buf.toString('latin1') });
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ text: 'whisper text' }));
      });
    });
    deepgram = createServer((req, res) => {
      void readBody(req).then((buf) => {
        deepgramHits.push({ url: req.url ?? '', authorization: req.headers.authorization, body: buf.toString('latin1') });
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ results: { channels: [{ alternatives: [{ transcript: 'deepgram text' }] }] } }));
      });
    });
    const chatPort = await listen(chat);
    const whisperPort = await listen(whisper);
    const dgPort = await listen(deepgram);
    await listen(asr);
    const asrPort = (asr.address() as { port: number }).port;

    process.env.AI_GATEWAY_URL = `http://127.0.0.1:${chatPort}/v1/chat/completions`;
    process.env.AI_GATEWAY_API_KEY = 'test-gateway-key';
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    process.env.DEEPSEEK_API_KEY = 'test-deepseek-key';
    process.env.DEEPSEEK_ASR_URL = `http://127.0.0.1:${asrPort}/v1/tools/asr`;
    process.env.DEEPGRAM_API_KEY = 'test-dg-key';
    process.env.DEEPGRAM_API_URL = `http://127.0.0.1:${dgPort}/v1/listen`;
    process.env.AI_TRANSCRIBE_URL = `http://127.0.0.1:${whisperPort}/v1/audio/transcriptions`;
    process.env.AI_TRANSCRIBE_API_KEY = 'test-whisper-key';

    const { buildApp } = await import('../app.js');
    const db = await import('../db.js');
    const { issueAccessToken } = await import('../auth/tokens.js');
    config = (await import('../config.js')).config;
    pool = db.pool;

    api = createServer(buildApp());
    baseUrl = `http://127.0.0.1:${await listen(api)}`;

    physicianId = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at)
         VALUES ($1, $2, now()) ON CONFLICT (id) DO NOTHING`,
        [physicianId, `deepseek-asr-${physicianId}@test.local`],
      );
    });
    token = await issueAccessToken({ userId: physicianId, email: `deepseek-asr-${physicianId}@test.local` });
  });

  after(async () => {
    for (const server of [api, asr, chat, whisper, deepgram]) {
      if (server) await new Promise<void>((r) => server.close(() => r()));
    }
    await pool?.end();
  });

  beforeEach(() => {
    asrHits = []; chatHits = []; whisperHits = []; deepgramHits = [];
    asrStatus = 200;
    asrTexts = ['first part', 'second part'];
    delete (config as { AI_TRANSCRIBE_PROVIDER?: 'gateway' | 'deepgram' | 'deepseek' }).AI_TRANSCRIBE_PROVIDER;
  });

  /** Canonical 16 kHz mono PCM16 WAV, synthetic silence. */
  function makeWav(seconds: number): Buffer {
    const dataBytes = 16000 * 2 * seconds;
    const wav = Buffer.alloc(44 + dataBytes);
    wav.write('RIFF', 0, 'ascii');
    wav.writeUInt32LE(36 + dataBytes, 4);
    wav.write('WAVE', 8, 'ascii');
    wav.write('fmt ', 12, 'ascii');
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(16000, 24);
    wav.writeUInt32LE(16000 * 2, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write('data', 36, 'ascii');
    wav.writeUInt32LE(dataBytes, 40);
    return wav;
  }

  async function postAudio(bytes: Buffer, filename = 'recording-1.wav', type = 'audio/wav', language?: string) {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(bytes)], { type }), filename);
    form.append('aiConsent', 'true');
    if (language) form.append('language', language);
    return fetch(`${baseUrl}/transcribe-audio`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
  }

  async function latestDisclosure(): Promise<Record<string, unknown> | null> {
    const db = await import('../db.js');
    return db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ new_values: Record<string, unknown> | null }>(
        `SELECT new_values FROM public.audit_logs
          WHERE physician_id = $1 AND action = 'disclose' AND table_name = 'ai:transcribe-audio'
          ORDER BY seq DESC LIMIT 1`,
        [physicianId],
      );
      return rows[0]?.new_values ?? null;
    });
  }

  async function disclosureCount(): Promise<number> {
    const db = await import('../db.js');
    return db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM public.audit_logs
          WHERE physician_id = $1 AND action = 'disclose' AND table_name = 'ai:transcribe-audio'`,
        [physicianId],
      );
      return Number(rows[0]?.n ?? 0);
    });
  }

  it('sends audio to DeepSeek in 110 s parts, never to the chat gateway, and records honestly', async () => {
    (config as { AI_TRANSCRIBE_PROVIDER?: string }).AI_TRANSCRIBE_PROVIDER = 'deepseek';
    const wav = makeWav(130);
    const res = await postAudio(wav, 'recording-1.wav', 'audio/wav', 'fr');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {
      text: 'first part second part',
      segments: [
        { start: 0, end: 110, text: 'first part' },
        { start: 110, end: 130, text: 'second part' },
      ],
    });

    assert.equal(chatHits.length, 0, 'the chat gateway receives nothing');
    assert.equal(asrHits.length, 2, '130 s is sliced into a 110 s part and a 20 s part');
    for (const hit of asrHits) {
      assert.equal(hit.url, '/v1/tools/asr');
      assert.equal(hit.authorization, 'Bearer test-deepseek-key');
      assert.ok(hit.body.includes('name="file"'));
      assert.ok(!hit.body.includes('name="model"'), 'no model field');
      assert.ok(!hit.body.includes('name="language"'), 'no language field');
      assert.ok(!hit.body.includes('name="prompt"'), 'no prompt field');
    }

    const disclosure = await latestDisclosure();
    assert.ok(disclosure);
    const asrPort = (asr.address() as { port: number }).port;
    assert.equal(disclosure!.provider, `deepseek-asr via 127.0.0.1:${asrPort}`);
    assert.equal(disclosure!.audio_bytes, wav.length);
    assert.equal(disclosure!.vocabulary_chars, 0);
    assert.equal(disclosure!.language_mode, 'auto');
    assert.equal(disclosure!.acoustic_diarization, false);
    assert.equal(disclosure!.chunks, 2);
  });

  it('uses Deepgram when AI_TRANSCRIBE_PROVIDER=deepgram even though AI_GATEWAY_URL is set', async () => {
    (config as { AI_TRANSCRIBE_PROVIDER?: string }).AI_TRANSCRIBE_PROVIDER = 'deepgram';
    const res = await postAudio(makeWav(2));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { text: 'deepgram text' });
    assert.equal(deepgramHits.length, 1, 'the Deepgram endpoint receives the audio');
    assert.equal(deepgramHits[0]!.authorization, 'Token test-dg-key');
    assert.equal(chatHits.length, 0);
    const dgPort = (deepgram.address() as { port: number }).port;
    const disclosure = await latestDisclosure();
    assert.equal(disclosure!.provider, `nova-2 via 127.0.0.1:${dgPort}`);
  });

  it('sends gateway-provider audio to AI_TRANSCRIBE_URL with AI_TRANSCRIBE_API_KEY', async () => {
    const res = await postAudio(makeWav(2));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { text: 'whisper text' });
    assert.equal(whisperHits.length, 1);
    assert.equal(whisperHits[0]!.url, '/v1/audio/transcriptions');
    assert.equal(whisperHits[0]!.authorization, 'Bearer test-whisper-key');
    assert.ok(whisperHits[0]!.body.includes(config.AI_TRANSCRIBE_MODEL), 'the gateway model id is sent');
    assert.equal(chatHits.length, 0, 'the chat gateway receives nothing');
  });

  it('keeps the legacy gateway path when no transcription setting is given', async () => {
    const priorUrl = process.env.AI_TRANSCRIBE_URL;
    delete process.env.AI_TRANSCRIBE_URL;
    try {
      const res = await postAudio(makeWav(2));
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { text: 'gateway text' });
      assert.equal(chatHits.filter((h) => h.url === '/v1/audio/transcriptions').length, 1);
      assert.equal(whisperHits.length, 0);
    } finally {
      process.env.AI_TRANSCRIBE_URL = priorUrl;
    }
  });

  it('does not follow text to DeepSeek when no transcription setting is given', async () => {
    const prior = { gateway: process.env.AI_GATEWAY_URL, audio: process.env.AI_TRANSCRIBE_URL, env: config.NODE_ENV };
    process.env.AI_GATEWAY_URL = 'https://api.deepseek.com/chat/completions';
    delete process.env.AI_TRANSCRIBE_URL;
    try {
      const res = await postAudio(makeWav(2));
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { text: 'deepgram text' });
      assert.equal(deepgramHits.length, 1, 'a configured Deepgram key takes the audio');

      const { transcribeEndpoint } = await import('./transcribe.js');
      assert.notEqual(transcribeEndpoint().host, 'api.deepseek.com');
      config.NODE_ENV = 'production';
      assert.equal(transcribeEndpoint().url, '', 'production has no default to fall back to');
    } finally {
      config.NODE_ENV = prior.env;
      process.env.AI_GATEWAY_URL = prior.gateway;
      process.env.AI_TRANSCRIBE_URL = prior.audio;
    }
  });

  it('refuses a non-WAV upload with 415 before writing a disclosure or calling DeepSeek', async () => {
    (config as { AI_TRANSCRIBE_PROVIDER?: string }).AI_TRANSCRIBE_PROVIDER = 'deepseek';
    const before = await disclosureCount();
    const res = await postAudio(Buffer.from('not a wav file at all'), 'recording-1.m4a', 'audio/mp4');
    assert.equal(res.status, 415);
    assert.equal(asrHits.length, 0);
    assert.equal(await disclosureCount(), before);
  });

  it('answers 503 when the DeepSeek key is missing and writes no disclosure', async () => {
    (config as { AI_TRANSCRIBE_PROVIDER?: string }).AI_TRANSCRIBE_PROVIDER = 'deepseek';
    const priorKey = process.env.DEEPSEEK_API_KEY;
    delete process.env.DEEPSEEK_API_KEY;
    try {
      const before = await disclosureCount();
      const res = await postAudio(makeWav(2));
      assert.equal(res.status, 503);
      assert.deepEqual(await res.json(), { error: 'Transcription is not configured' });
      assert.equal(await disclosureCount(), before);
    } finally {
      process.env.DEEPSEEK_API_KEY = priorKey;
    }
  });
});
