/**
 * DeepSeek speech-to-text: POST https://api.deepseek.com/v1/tools/asr.
 *
 * The service is whole-file only (no streaming), takes multipart/form-data
 * with a single `file` field (16-bit PCM WAV or Ogg Opus), and caps one
 * request at 120 seconds and 8 MiB. It returns { request_id, text,
 * duration_ms } - no word timestamps, no speaker labels - and has no model,
 * language or prompt field: the language is auto-detected from the audio, and
 * a clinician's language hint or the chart vocabulary cannot be sent with it.
 * The only timing this adapter produces is the part boundary: each request
 * covers one slice of at most ASR_CHUNK_SECONDS, and every segment it returns
 * spans exactly the slice its text came from.
 *
 * The app records 16 kHz mono PCM16 WAV (client segments up to 8 minutes, the
 * listening index 60-second pieces), so this module slices the PCM into parts
 * that stay inside both caps (ASR_CHUNK_SECONDS, and 8 MiB minus the header at
 * high sample rates), rebuilds a canonical 44-byte header per part, and sends
 * one request per part. A part's text is joined to the next with a single
 * space; recognition quality at the joins is the provider's, not ours.
 */
import { deepseekApiKey, deepseekAsrUrl, providerHost } from './providers.js';
import { describeUpstreamFailure } from './upstreamFailure.js';
import type { ProviderSegment } from './transcribe-capabilities.js';

export const DEEPSEEK_ASR_MODEL = 'deepseek-asr';
/** Provider limits per request (api-docs.deepseek.com, checked 2026-12-29). */
export const ASR_MAX_SECONDS = 120;
export const ASR_MAX_BYTES = 8 * 1024 * 1024;
/** Part length we send: inside the 120 s limit with headroom. */
export const ASR_CHUNK_SECONDS = 110;

const HEADER_BYTES = 44;
const SUPPORTED_RATES = [8000, 16000, 22050, 24000, 32000, 44100, 48000] as const;
const BYTES_PER_SAMPLE = 2;

export class DeepSeekAsrFormatError extends Error {
  constructor(message = 'DeepSeek transcription requires a 16-bit PCM mono WAV recording.') {
    super(message);
    this.name = 'DeepSeekAsrFormatError';
  }
}

/** Reads the canonical 44-byte header the app's encodeWav writes; anything else is refused. */
function readCanonicalWav(wav: Buffer): { sampleRate: number; dataBytes: number } {
  if (wav.length < HEADER_BYTES) throw new DeepSeekAsrFormatError('DeepSeek transcription requires a 16-bit PCM mono WAV recording.');
  if (wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') {
    throw new DeepSeekAsrFormatError('DeepSeek transcription requires a 16-bit PCM mono WAV recording.');
  }
  if (wav.toString('ascii', 12, 16) !== 'fmt ' || wav.readUInt32LE(16) !== 16 || wav.toString('ascii', 36, 40) !== 'data') {
    throw new DeepSeekAsrFormatError('DeepSeek transcription requires a canonical 44-byte PCM WAV header.');
  }
  const audioFormat = wav.readUInt16LE(20);
  const channels = wav.readUInt16LE(22);
  const sampleRate = wav.readUInt32LE(24);
  const bitsPerSample = wav.readUInt16LE(34);
  if (audioFormat !== 1 || channels !== 1 || bitsPerSample !== 16) {
    throw new DeepSeekAsrFormatError('DeepSeek transcription requires a 16-bit PCM mono WAV recording.');
  }
  if (!(SUPPORTED_RATES as readonly number[]).includes(sampleRate)) {
    throw new DeepSeekAsrFormatError(`DeepSeek transcription requires a PCM WAV at one of ${SUPPORTED_RATES.join(', ')} Hz.`);
  }
  const dataBytes = wav.readUInt32LE(40);
  if (dataBytes === 0 || dataBytes % BYTES_PER_SAMPLE !== 0) {
    throw new DeepSeekAsrFormatError('DeepSeek transcription requires a non-empty 16-bit PCM WAV recording.');
  }
  if (wav.readUInt32LE(4) !== 36 + dataBytes || wav.length !== HEADER_BYTES + dataBytes) {
    throw new DeepSeekAsrFormatError('DeepSeek transcription requires a complete, canonical 44-byte PCM WAV recording.');
  }
  if (wav.readUInt32LE(28) !== sampleRate * BYTES_PER_SAMPLE || wav.readUInt16LE(32) !== BYTES_PER_SAMPLE) {
    throw new DeepSeekAsrFormatError('DeepSeek transcription requires a 16-bit PCM mono WAV recording.');
  }
  return { sampleRate, dataBytes };
}

function wavHeader(dataBytes: number, sampleRate: number): Buffer {
  const header = Buffer.alloc(HEADER_BYTES);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * BYTES_PER_SAMPLE, 28);
  header.writeUInt16LE(BYTES_PER_SAMPLE, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataBytes, 40);
  return header;
}

/**
 * Cuts a canonical PCM16 mono WAV into DeepSeek ASR parts. Each part is at
 * most ASR_CHUNK_SECONDS long and at most ASR_MAX_BYTES including its header
 * (at 16 kHz 110 s is 3.52 MB; at 48 kHz the byte cap shortens the part to
 * 87 s). A recording that fits is returned as a single part whose PCM is
 * identical to the input's. Parts do not overlap.
 */
export function wavAsrChunks(wav: Buffer): Buffer[] {
  const { sampleRate, dataBytes } = readCanonicalWav(wav);
  const bytesPerSecond = sampleRate * BYTES_PER_SAMPLE;
  const maxBytesByBudget = ASR_MAX_BYTES - HEADER_BYTES;
  const secondsPerPart = Math.min(ASR_CHUNK_SECONDS, Math.floor(maxBytesByBudget / bytesPerSecond));
  const partBytes = secondsPerPart * bytesPerSecond;
  const pcm = wav.subarray(HEADER_BYTES, HEADER_BYTES + dataBytes);
  const parts: Buffer[] = [];
  for (let offset = 0; offset < dataBytes; offset += partBytes) {
    const slice = pcm.subarray(offset, Math.min(offset + partBytes, dataBytes));
    parts.push(Buffer.concat([wavHeader(slice.length, sampleRate), slice]));
  }
  return parts;
}

/** Duration in seconds of one part produced by wavAsrChunks (its PCM only). */
export function wavPartSeconds(part: Buffer): number {
  const sampleRate = part.readUInt32LE(24);
  const dataBytes = part.readUInt32LE(40);
  return dataBytes / (sampleRate * BYTES_PER_SAMPLE);
}

export type DeepSeekAsrResult =
  | { ok: true; text: string; segments: ProviderSegment[] }
  | { ok: false; status: number; error: string };

export interface DeepSeekAsrOptions {
  chunks: Buffer[];
  filenamePrefix: string;
  signal?: AbortSignal;
  log: { error: (obj: unknown, msg?: string) => void };
  fetchImpl?: typeof fetch;
}

/**
 * One request per part, in order, failing the whole call if any part fails:
 * a transcript with a hole in it is worse than no transcript. The request
 * carries only `file` - never model, language or prompt - and the API key
 * never appears in an error string or log line.
 *
 * Every part becomes one segment whose start and end are that part's offsets
 * in the recording. The provider returns no finer timing, so the text of a
 * part is never split across segments.
 */
export async function deepseekAsrTranscribe(options: DeepSeekAsrOptions): Promise<DeepSeekAsrResult> {
  const doFetch = options.fetchImpl ?? globalThis.fetch;
  const url = deepseekAsrUrl();
  const key = deepseekApiKey();
  const texts: string[] = [];
  const segments: ProviderSegment[] = [];
  let offsetSeconds = 0;
  for (const [index, chunk] of options.chunks.entries()) {
    const form = new FormData();
    const part = new Blob([new Uint8Array(chunk)], { type: 'audio/wav' });
    form.append('file', part, `${options.filenamePrefix.replace(/\.[^.]*$/, '') || 'chunk'}-${index + 1}.wav`);
    const res = await doFetch(url, {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: `Bearer ${key}` },
      body: form,
      ...(options.signal ? { signal: options.signal } : {}),
    });
    if (!res.ok) {
      if (res.status === 429) return { ok: false, status: 429, error: 'Rate limited. Please try again shortly.' };
      if (res.status === 400) {
        return { ok: false, status: 415, error: 'DeepSeek transcription could not read this recording. Use a 16-bit PCM WAV recording.' };
      }
      if (res.status === 413) return { ok: false, status: 413, error: 'Recording too large. Please record shorter segments.' };
      options.log.error(await describeUpstreamFailure(res), 'deepseek transcription error');
      return { ok: false, status: 502, error: 'Transcription failed' };
    }
    let wire: { text?: unknown };
    try {
      wire = (await res.json()) as { text?: unknown };
    } catch {
      return { ok: false, status: 502, error: 'Transcription failed' };
    }
    if (typeof wire.text !== 'string') {
      options.log.error({ status: res.status }, 'deepseek transcription returned no text');
      return { ok: false, status: 502, error: 'Transcription failed' };
    }
    const endSeconds = offsetSeconds + wavPartSeconds(chunk);
    const text = wire.text.trim();
    if (text) {
      texts.push(text);
      // The segment spans the slice that produced it: no word timing exists,
      // so a review screen can only point at this part of the recording.
      segments.push({ start: roundSeconds(offsetSeconds), end: roundSeconds(endSeconds), text });
    }
    offsetSeconds = endSeconds;
  }
  return { ok: true, text: texts.join(' '), segments };
}

function roundSeconds(seconds: number): number {
  return Math.round(seconds * 1000) / 1000;
}

/** Host only, for the disclosure label. */
export function deepseekAsrHost(): string {
  return providerHost(deepseekAsrUrl());
}
