import { AI_FUNCTIONS } from '../registry.js';
import { LANGUAGE_CASES } from './language-cases.js';
import { LANGUAGE_FIXTURE_HASH, languageQualityReport, outputHash, type LanguageEvidence } from './language-score.js';

// Deliberately no database or chart access. This evaluates the default scribe
// contract, not audio, custom templates, chart context or personal terminology.
export function languageRequests() {
  const spec = AI_FUNCTIONS['voice-to-note']!;
  return LANGUAGE_CASES.map(fixture => {
    const body = { transcript: fixture.transcript, language: fixture.language, noteLanguage: fixture.outputLanguage };
    const invalid = spec.validate?.(body);
    if (invalid) throw new Error('Invalid synthetic language fixture');
    return { caseId: fixture.id, request: { model: spec.model, stream: false, max_tokens: 1024,
      messages: [{ role: 'system', content: spec.systemPrompt }, { role: 'user', content: spec.buildUserMessage(body) }] } };
  });
}
export const languageContractHash = () => outputHash(JSON.stringify(languageRequests()));
export interface CapturedLanguageEvidence extends LanguageEvidence {
  contractHash: string; capturedAt: string;
  captures: Record<string, { requestHash: string; outputHash: string; returnedModel: string }>;
}

export async function captureLanguages(options: {
  endpoint: string; apiKey: string; revision: string; allowPaid: boolean; maxCalls: number;
  fetcher?: typeof fetch; checkpoint?: (evidence: CapturedLanguageEvidence) => Promise<void>;
}): Promise<CapturedLanguageEvidence> {
  if (!options.allowPaid) throw new Error('Explicit paid-call approval is required');
  if (!/^[a-f0-9]{40}$/.test(options.revision)) throw new Error('An exact source commit is required');
  if (!Number.isInteger(options.maxCalls) || options.maxCalls < LANGUAGE_CASES.length || options.maxCalls > 13) throw new Error('This suite requires a limit of exactly 13 calls');
  const endpoint = new URL(options.endpoint);
  if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash
    || (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)))) throw new Error('Use an HTTPS gateway without URL credentials or query parameters');
  if (!options.apiKey.trim()) throw new Error('A dedicated gateway key is required');
  const evidence: CapturedLanguageEvidence = { model: AI_FUNCTIONS['voice-to-note']!.model, revision: options.revision,
    fixtureHash: LANGUAGE_FIXTURE_HASH, contractHash: languageContractHash(), capturedAt: new Date().toISOString(), outputs: {}, captures: {}, reviews: [] };
  for (const { caseId, request } of languageRequests()) {
    // No retries: an ambiguous timeout may already have incurred a charge.
    const response = await (options.fetcher ?? fetch)(endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60_000),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${options.apiKey}` }, body: JSON.stringify(request) });
    if (!response.ok) throw new Error(`Gateway rejected synthetic case ${caseId} (HTTP ${response.status}); stopped without retry`);
    const text = await response.text();
    if (text.length > 100_000) throw new Error('Gateway response exceeds the capture limit');
    const payload = JSON.parse(text) as { model?: unknown; choices?: Array<{ finish_reason?: unknown; message?: { content?: unknown } }> };
    const choice = payload.choices?.[0];
    const output = choice?.message?.content;
    if (choice?.finish_reason !== 'stop' || typeof output !== 'string' || !output.trim() || output.length > 60_000
      || typeof payload.model !== 'string' || !payload.model.trim()) throw new Error(`Incomplete or invalid model response for ${caseId}`);
    evidence.outputs[caseId] = output;
    evidence.captures[caseId] = { requestHash: outputHash(JSON.stringify(request)), outputHash: outputHash(output), returnedModel: payload.model };
    await options.checkpoint?.(evidence);
  }
  return evidence;
}

export function languageReleaseReport(evidence: CapturedLanguageEvidence, expectedRevision: string) {
  const report = languageQualityReport(evidence);
  const contractMatches = /^[a-f0-9]{40}$/.test(expectedRevision) && evidence.revision === expectedRevision
    && evidence.model === AI_FUNCTIONS['voice-to-note']!.model && evidence.contractHash === languageContractHash();
  const capturedAt = Date.parse(evidence.capturedAt);
  const capturesMatch = Number.isFinite(capturedAt) && capturedAt <= Date.now() && languageRequests().every(({ caseId, request }) => {
    const capture = evidence.captures?.[caseId];
    return capture?.requestHash === outputHash(JSON.stringify(request)) && typeof evidence.outputs?.[caseId] === 'string'
      && capture.outputHash === outputHash(evidence.outputs[caseId]!) && typeof capture.returnedModel === 'string' && Boolean(capture.returnedModel.trim())
      && evidence.reviews.some(review => review.caseId === caseId && review.approved === true && review.fixtureReviewed === true
        && review.outputHash === capture.outputHash && Date.parse(review.reviewedAt) >= capturedAt && Date.parse(review.reviewedAt) <= Date.now());
  });
  return { ...report, contractMatches, capturesMatch, releaseReady: report.releaseReady && contractMatches && capturesMatch };
}

const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
export function languageReviewPack(evidence: CapturedLanguageEvidence): string {
  const report = languageQualityReport(evidence);
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Synthetic language review</title>'
    + '<style>body{font:16px system-ui;max-width:900px;margin:2rem auto;padding:1rem}pre{white-space:pre-wrap;overflow-wrap:anywhere}section{border-top:1px solid #888;padding:1rem 0}</style>'
    + '<h1>Synthetic language review — NOT APPROVED</h1><p>Qualified reviewers must examine both the fixture and output, including negation, doses, timing and speaker attribution. This pack cannot attest reviewer credentials or clinical safety. No real patient data.</p>'
    + `<p>Model: ${escape(evidence.model)}<br>Revision: ${escape(evidence.revision)}<br>Contract: ${escape(evidence.contractHash)}</p>`
    + LANGUAGE_CASES.map((fixture, index) => `<section><h2>${escape(fixture.id)}</h2><p>${escape(fixture.intent)}</p><h3>Source</h3><pre>${escape(fixture.transcript)}</pre><h3>Captured output</h3><pre>${escape(evidence.outputs[fixture.id] ?? 'NOT CAPTURED')}</pre><p>Screening: ${escape(JSON.stringify(report.cases[index]))}</p><p>Output SHA-256: ${escape(outputHash(evidence.outputs[fixture.id] ?? ''))}</p><p>Reviewer / qualification / review date / fixture corrections / clinical findings / decision: __________________</p></section>`).join('') + '</html>';
}
