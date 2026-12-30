import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { AiFunctionSpec } from '../registry.js';
import { scoreCase, summarizeRun, type EvalCase } from './score.js';

export const hash = (text: string): string => createHash('sha256').update(text).digest('hex');
export const SCORER_VERSION = 'phrase-boundaries-v2';
export const LIMITATION = 'Synthetic text screening only, not clinical accuracy, acoustic/transcription qualification, or release approval. Qualified clinical review required; hashes are provenance checks, not signatures.';
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const manifestSchema = z.object({
  revision: z.string().regex(/^[a-f0-9]{40}$/), model: z.string().min(1).max(200),
  fixtureHash: digest, promptHash: digest, scorer: z.literal(SCORER_VERSION),
  caseIds: z.array(z.string().min(1).max(100)).min(1).max(100),
}).strict();
export type Manifest = z.infer<typeof manifestSchema>;
const entrySchema = z.discriminatedUnion('status', [
  z.object({ id: z.string(), status: z.literal('completed'), note: z.string().min(1).max(262144), noteHash: digest }).strict(),
  z.object({ id: z.string(), status: z.literal('execution_error'), code: z.enum(['http_error', 'invalid_response', 'response_too_large', 'transport_or_timeout']) }).strict(),
]);
export type CaptureEntry = z.infer<typeof entrySchema>;
const captureSchema = z.object({
  schema: z.literal(1), manifest: manifestSchema, capturedAt: z.iso.datetime(),
  gatewayOrigin: z.string().url(), entries: z.array(entrySchema).max(100),
}).strict();
export type NoteCapture = z.infer<typeof captureSchema>;

export function requestsFor(cases: EvalCase[], spec: AiFunctionSpec) {
  return cases.map(fixture => {
    const body: Record<string, unknown> = { transcript: fixture.transcript, ...(fixture.noteLanguage ? { noteLanguage: fixture.noteLanguage } : {}) };
    if (fixture.chartContext) {
      const pick = (label: string) => fixture.chartContext!.split('\n').find(line => line.startsWith(label))?.slice(label.length).split(',').map(s => s.trim()).filter(Boolean) ?? [];
      body.patientContext = { allergies: pick('Known allergies:'), medications: pick('Current medications:'), problems: pick('Active problems:') };
    }
    return { model: spec.model, messages: [{ role: 'system', content: spec.systemPrompt }, { role: 'user', content: spec.buildUserMessage(body) }] };
  });
}

export function manifestFor(cases: EvalCase[], spec: AiFunctionSpec, revision: string): Manifest {
  if (new Set(cases.map(c => c.id)).size !== cases.length) throw new Error('Duplicate fixture IDs');
  return manifestSchema.parse({ revision, model: spec.model, fixtureHash: hash(JSON.stringify(cases)),
    promptHash: hash(JSON.stringify(requestsFor(cases, spec))), scorer: SCORER_VERSION, caseIds: cases.map(c => c.id) });
}

/** Never print URL/key values: validation failures are safe operator messages. */
export function gatewayUrl(value: string | undefined): URL {
  let url: URL;
  try { url = new URL(value ?? ''); } catch { throw new Error('Set an explicit HTTPS AI_GATEWAY_URL.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('AI_GATEWAY_URL must be HTTPS with no credentials, query or fragment.');
  }
  return url;
}

/** No retries: one bounded request per synthetic fixture, no patient inputs. */
export async function captureNotes(manifest: Manifest, cases: EvalCase[], spec: AiFunctionSpec,
  options: { url: URL; apiKey: string; fetcher?: typeof fetch; timeoutMs?: number }): Promise<NoteCapture> {
  if (JSON.stringify(manifestFor(cases, spec, manifest.revision)) !== JSON.stringify(manifest)) throw new Error('Manifest does not match the evaluated request set');
  const requests = requestsFor(cases, spec), entries: CaptureEntry[] = [];
  for (const [index, fixture] of cases.entries()) {
    let code: 'http_error' | 'invalid_response' | 'response_too_large' | 'transport_or_timeout' = 'transport_or_timeout';
    try {
      const response = await (options.fetcher ?? fetch)(options.url, { method: 'POST', redirect: 'error',
        signal: AbortSignal.timeout(options.timeoutMs ?? 60_000),
        headers: { Authorization: `Bearer ${options.apiKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify(options.url.host === 'api.deepseek.com' ? { ...requests[index], thinking: { type: 'disabled' } } : requests[index]) });
      if (!response.ok) { code = 'http_error'; await response.body?.cancel(); throw new Error(); }
      if (!response.body) { code = 'invalid_response'; throw new Error(); }
      const reader = response.body.getReader(), chunks: Uint8Array[] = []; let length = 0;
      try {
        while (true) {
          const { done, value } = await reader.read(); if (done) break;
          length += value.byteLength;
          if (length > 262144) { code = 'response_too_large'; await reader.cancel(); throw new Error(); }
          chunks.push(value);
        }
      } finally { reader.releaseLock(); }
      code = 'invalid_response';
      const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const note: unknown = data?.choices?.[0]?.message?.content;
      if (typeof note !== 'string' || !note.trim()) throw new Error();
      entries.push({ id: fixture.id, status: 'completed', note, noteHash: hash(note) });
    } catch {
      // Provider errors can contain secrets or echoed prompts. Persist codes only.
      entries.push({ id: fixture.id, status: 'execution_error', code });
    }
  }
  return { schema: 1, manifest, capturedAt: new Date().toISOString(), gatewayOrigin: options.url.origin, entries };
}

/** Offline rescore. Missing, duplicate, stale or edited evidence fails closed. */
export function qualityReport(input: unknown, expected: Manifest, cases: EvalCase[]) {
  const parsed = captureSchema.safeParse(input);
  const integrityErrors: string[] = [];
  if (!parsed.success) integrityErrors.push('invalid_capture');
  const capture = parsed.success ? parsed.data : undefined;
  if (capture && JSON.stringify(capture.manifest) !== JSON.stringify(expected)) integrityErrors.push('candidate_or_contract_mismatch');
  if (capture && Date.parse(capture.capturedAt) > Date.now() + 60_000) integrityErrors.push('future_capture');
  const entries = capture?.entries ?? [];
  if (entries.length !== cases.length || new Set(entries.map(e => e.id)).size !== cases.length
    || entries.some(e => !expected.caseIds.includes(e.id))) integrityErrors.push('incomplete_or_duplicate_coverage');
  if (entries.some(e => e.status === 'completed' && hash(e.note) !== e.noteHash)) integrityErrors.push('output_hash_mismatch');
  const results = integrityErrors.length ? [] : cases.flatMap(fixture => {
    const entry = entries.find(e => e.id === fixture.id);
    return entry?.status === 'completed' ? [scoreCase(fixture, entry.note)] : [];
  });
  const executionErrors = entries.filter(e => e.status === 'execution_error').map(e => ({ id: e.id, code: e.code }));
  return { manifest: expected, integrityErrors, executionErrors, results, summary: summarizeRun(results),
    automatedChecksPassed: integrityErrors.length === 0 && executionErrors.length === 0 && results.length === cases.length && results.every(r => r.passed),
    clinicalReleaseReady: false, qualifiedReview: 'not_recorded', limitation: LIMITATION };
}

export function reviewWorksheet(capture: NoteCapture) {
  return { manifest: capture.manifest, limitation: LIMITATION, reviewStatus: 'NOT_PERFORMED',
    cases: capture.entries.map(entry => blankReview(entry.id, entry.status === 'completed' ? entry.noteHash : null)) };
}

export function blankReview(caseId: string, outputHash: string | null = null) {
  return { caseId, outputHash, reviewer: null, reviewedAt: null, unsupportedStatements: null, missingFacts: null,
    wrongAttributionOrNegation: null, doseUnitOrTimingErrors: null, correctionMinutes: null, decision: null, observations: null };
}
