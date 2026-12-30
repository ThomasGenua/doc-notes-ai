import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import {
  ASR_CHUNK_SECONDS,
  ASR_MAX_BYTES,
  DeepSeekAsrFormatError,
  deepseekAsrTranscribe,
  wavAsrChunks,
} from './deepseek-asr.js';

// config.ts validates DATABASE_URL and JWT_SIGNING_KEY at import; the boundary
// test below only needs the module to load (same placeholder pattern as
// boundary.test.ts), so this file stays runnable without a database.
process.env.DATABASE_URL ??= 'postgres://gptdoc_api@localhost:5432/gptdoc';
process.env.JWT_SIGNING_KEY ??= 'test-signing-key-that-is-long-enough';

/** A canonical 44-byte PCM16 mono WAV of the given length (synthetic samples). */
function makeWav(seconds: number, sampleRate = 16000, channels = 1, bits = 16): Buffer {
  const bytesPerSample = bits / 8;
  const dataBytes = Math.round(sampleRate * seconds) * bytesPerSample * channels;
  const wav = Buffer.alloc(44 + dataBytes);
  wav.write('RIFF', 0, 'ascii');
  wav.writeUInt32LE(36 + dataBytes, 4);
  wav.write('WAVE', 8, 'ascii');
  wav.write('fmt ', 12, 'ascii');
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(channels, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * bytesPerSample * channels, 28);
  wav.writeUInt16LE(bytesPerSample * channels, 32);
  wav.writeUInt16LE(bits, 34);
  wav.write('data', 36, 'ascii');
  wav.writeUInt32LE(dataBytes, 40);
  return wav;
}

function pcmOf(wav: Buffer): Buffer {
  return wav.subarray(44, 44 + wav.readUInt32LE(40));
}

describe('DeepSeek ASR WAV slicing', () => {
  it('cuts an 8-minute 16 kHz recording into 110 s parts with valid headers', () => {
    const wav = makeWav(480, 16000);
    const parts = wavAsrChunks(wav);
    assert.equal(parts.length, 5);
    const seconds = parts.map((p) => p.readUInt32LE(40) / (16000 * 2));
    assert.deepEqual(seconds, [110, 110, 110, 110, 40]);
    for (const part of parts) {
      assert.equal(part.toString('ascii', 0, 4), 'RIFF');
      assert.equal(part.toString('ascii', 8, 12), 'WAVE');
      assert.equal(part.toString('ascii', 36, 40), 'data');
      assert.equal(part.readUInt32LE(4), part.length - 8);
      assert.equal(part.readUInt32LE(40), part.length - 44);
      assert.equal(part.readUInt32LE(24), 16000);
      assert.ok(part.length <= ASR_MAX_BYTES, 'each part stays under 8 MiB');
      assert.ok(part.readUInt32LE(40) / (16000 * 2) <= 120, 'each part stays under 120 s');
    }
    assert.ok(Buffer.compare(Buffer.concat(parts.map(pcmOf)), pcmOf(wav)) === 0, 'parts cover the PCM exactly once');
  });

  it('returns a short recording as one part with identical PCM', () => {
    const wav = makeWav(2, 16000);
    const parts = wavAsrChunks(wav);
    assert.equal(parts.length, 1);
    assert.ok(Buffer.compare(parts[0]!, wav) === 0);
  });

  it('caps a 48 kHz part below 8 MiB by shortening it', () => {
    const wav = makeWav(100, 48000);
    const parts = wavAsrChunks(wav);
    assert.ok(parts.length >= 2);
    for (const part of parts) {
      assert.ok(part.length <= ASR_MAX_BYTES);
      const seconds = part.readUInt32LE(40) / (48000 * 2);
      assert.ok(seconds <= 120 && seconds > 0);
    }
    assert.ok(Buffer.compare(Buffer.concat(parts.map(pcmOf)), pcmOf(wav)) === 0);
  });

  it('refuses anything that is not a canonical 16-bit PCM mono WAV', () => {
    const notRiff = makeWav(1); notRiff.write('XXXX', 0, 'ascii');
    const stereo = makeWav(1, 16000, 2);
    const eightBit = makeWav(1, 16000, 1, 8);
    const oddRate = makeWav(1, 11025);
    const oddLength = makeWav(1);
    oddLength.writeUInt32LE(oddLength.readUInt32LE(40) - 1, 40);
    oddLength.writeUInt32LE(oddLength.length - 9, 4);
    const truncated = makeWav(1).subarray(0, 44 + 100);
    for (const bad of [notRiff, stereo, eightBit, oddRate, oddLength, truncated, Buffer.alloc(20)]) {
      assert.throws(() => wavAsrChunks(bad), DeepSeekAsrFormatError);
    }
  });
});

describe('DeepSeek ASR adapter', () => {
  const saved = { key: process.env.DEEPSEEK_API_KEY, url: process.env.DEEPSEEK_ASR_URL };
  afterEach(() => {
    for (const [k, v] of [['DEEPSEEK_API_KEY', saved.key], ['DEEPSEEK_ASR_URL', saved.url]] as const) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  });

  async function withServer(
    handler: (index: number, body: string, authorization: string | undefined, url: string | undefined) => { status: number; body?: unknown; raw?: string },
    run: (requests: Array<{ body: string; authorization: string | undefined; url: string | undefined }>) => Promise<void>,
  ): Promise<void> {
    const requests: Array<{ body: string; authorization: string | undefined; url: string | undefined }> = [];
    const server: Server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const index = requests.length;
        requests.push({ body, authorization: req.headers.authorization, url: req.url });
        const answer = handler(index, body, req.headers.authorization, req.url);
        res.statusCode = answer.status;
        res.setHeader('Content-Type', 'application/json');
        res.end(answer.raw ?? JSON.stringify(answer.body ?? {}));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    process.env.DEEPSEEK_ASR_URL = `http://127.0.0.1:${port}/v1/tools/asr`;
    process.env.DEEPSEEK_API_KEY = 'test-deepseek-asr-key';
    try {
      await run(requests);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  }

  const log = { error: () => {} };

  it('sends only the file field, one request per part, and joins the texts', async () => {
    await withServer(
      (index) => ({ status: 200, body: { request_id: `req-${index}`, text: index === 0 ? ' part one ' : 'part two', duration_ms: 110000 } }),
      async (requests) => {
        const chunks = wavAsrChunks(makeWav(150, 16000));
        assert.equal(chunks.length, 2);
        const result = await deepseekAsrTranscribe({ chunks, filenamePrefix: 'recording.wav', log });
        // Segments are the slice boundaries (110 s + 40 s here), not the
        // provider's duration_ms - a wrong duration_ms cannot move them.
        assert.deepEqual(result, {
          ok: true,
          text: 'part one part two',
          segments: [
            { start: 0, end: 110, text: 'part one' },
            { start: 110, end: 150, text: 'part two' },
          ],
        });
        assert.equal(requests.length, 2);
        for (const request of requests) {
          assert.equal(request.url, '/v1/tools/asr');
          assert.equal(request.authorization, 'Bearer test-deepseek-asr-key');
          assert.ok(request.body.includes('name="file"'));
          assert.ok(!request.body.includes('name="model"'));
          assert.ok(!request.body.includes('name="language"'));
          assert.ok(!request.body.includes('name="prompt"'));
        }
      },
    );
  });

  it('maps provider errors without echoing the upstream body or the key', async () => {
    const cases: Array<{ status: number; expected: number; raw?: string }> = [
      { status: 429, expected: 429 },
      { status: 400, expected: 415 },
      { status: 413, expected: 413 },
      { status: 503, expected: 502 },
      { status: 200, expected: 502, raw: JSON.stringify({ text: 42 }) },
    ];
    for (const c of cases) {
      await withServer(
        () => ({ status: c.status, body: { error: { message: 'SECRET-UPSTREAM-BODY' } }, ...(c.raw !== undefined ? { raw: c.raw } : {}) }),
        async () => {
          const result = await deepseekAsrTranscribe({ chunks: wavAsrChunks(makeWav(1)), filenamePrefix: 'recording.wav', log });
          assert.equal(result.ok, false);
          if (!result.ok) {
            assert.equal(result.status, c.expected);
            assert.ok(!result.error.includes('SECRET-UPSTREAM-BODY'));
            assert.ok(!result.error.includes('test-deepseek-asr-key'));
          }
        },
      );
    }
  });

  it('fails the whole call when a later part fails', async () => {
    await withServer(
      (index) => (index === 0 ? { status: 200, body: { text: 'first part' } } : { status: 503, body: {} }),
      async (requests) => {
        const result = await deepseekAsrTranscribe({ chunks: wavAsrChunks(makeWav(150)), filenamePrefix: 'recording.wav', log });
        assert.equal(requests.length, 2);
        assert.deepEqual(result, { ok: false, status: 502, error: 'Transcription failed' });
      },
    );
  });
});

describe('DeepSeek ASR boundary', () => {
  it('gates production on acknowledgement and a credential-free HTTPS endpoint', async () => {
    const { config } = await import('../config.js');
    const { deepseekBoundaryRefusal } = await import('./boundary.js');
    const prior = {
      env: config.NODE_ENV,
      acknowledged: config.AI_DATA_BOUNDARY_ACKNOWLEDGED,
      url: process.env.DEEPSEEK_ASR_URL,
    };
    try {
      delete process.env.DEEPSEEK_ASR_URL;
      config.NODE_ENV = 'production';
      config.AI_DATA_BOUNDARY_ACKNOWLEDGED = false;
      assert.match(deepseekBoundaryRefusal() ?? '', /not been acknowledged/);
      config.AI_DATA_BOUNDARY_ACKNOWLEDGED = true;
      assert.equal(deepseekBoundaryRefusal(), null, 'the default https endpoint passes once acknowledged');
      for (const url of [
        'http://127.0.0.1:8080/v1/tools/asr',
        'https://user:pw@asr.example.ca/v1/tools/asr',
        'https://asr.example.ca/v1/tools/asr?t=1',
        'https://asr.example.ca/v1/tools/asr#frag',
      ]) {
        process.env.DEEPSEEK_ASR_URL = url;
        const refusal = deepseekBoundaryRefusal();
        assert.notEqual(refusal, null, url);
        assert.ok(!(refusal ?? '').includes('user:pw'), 'refusal must not echo a credential');
        assert.ok(!(refusal ?? '').includes('t=1'), 'refusal must not echo a query string');
        assert.match(refusal ?? '', /DEEPSEEK_ASR_URL/);
      }
      config.NODE_ENV = 'test';
      process.env.DEEPSEEK_ASR_URL = 'http://127.0.0.1:8080/v1/tools/asr';
      assert.equal(deepseekBoundaryRefusal(), null, 'outside production nothing changes');
    } finally {
      config.NODE_ENV = prior.env;
      config.AI_DATA_BOUNDARY_ACKNOWLEDGED = prior.acknowledged;
      if (prior.url === undefined) delete process.env.DEEPSEEK_ASR_URL; else process.env.DEEPSEEK_ASR_URL = prior.url;
    }
  });

  it('sends parts of at most ASR_CHUNK_SECONDS', () => {
    assert.equal(ASR_CHUNK_SECONDS, 110);
    const parts = wavAsrChunks(makeWav(111, 16000));
    assert.equal(parts.length, 2);
    assert.equal(parts[0]!.readUInt32LE(40) / 32000, 110);
    assert.equal(parts[1]!.readUInt32LE(40) / 32000, 1);
  });
});
