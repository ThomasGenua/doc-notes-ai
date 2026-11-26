/**
 * Drug–drug interaction provider seam.
 *
 * This module is the only place an interaction request leaves the server. Two
 * rules shape it:
 *
 *   1. Only normalized drug identifiers cross the boundary — a name, a DIN, an
 *      ingredient. No patient id, chart text, note, date or free-text
 *      indication is ever put in the body, the headers, a log line or a cache
 *      key. The cache key is a SHA-256 digest of the sorted drug set, so even
 *      the in-process map never holds a drug name as a key.
 *   2. No key means no answer. An unconfigured deployment returns an empty
 *      pair list with a warning that says the source is not licensed. It never
 *      substitutes a local table, a scraped list or a guess. "No data" is not
 *      "no interaction".
 *
 * The licensed adapter targets the DrugBank Clinical API through an
 * operator-supplied endpoint. The exact request/response shape is a
 * contractual detail: `DRUGBANK_INTERACTIONS_URL` must come from the signed
 * DrugBank documentation rather than a guessed path. The response reader is
 * deliberately tolerant about field names but only maps severities it
 * recognises; anything else becomes `unknown` rather than a downgraded risk.
 */
import { createHash } from 'node:crypto';

export type InteractionSeverity =
  | 'contraindicated'
  | 'major'
  | 'moderate'
  | 'minor'
  | 'unknown';

export interface InteractionDrug {
  name: string;
  din?: string;
  ingredient?: string;
}

export interface InteractionQuery {
  drugs: InteractionDrug[];
}

export interface InteractionPair {
  a: string;
  b: string;
  severity: InteractionSeverity;
  summary: string;
  sourceId: string;
}

export interface InteractionResult {
  source: 'licensed' | 'unconfigured';
  pairs: InteractionPair[];
  warnings: string[];
  /** The licensed dataset that answered. Absent when unconfigured or unavailable. */
  dataset?: string;
  /** ISO timestamp of the licensed retrieval. Absent when nothing was retrieved. */
  retrievedAt?: string;
  /** True when this answer came from the seven-day in-process cache. */
  cached?: boolean;
}

export const MAX_INTERACTION_DRUGS = 10;
export const INTERACTION_TIMEOUT_MS = 10_000;
export const INTERACTION_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const DRUGBANK_DATASET = 'DrugBank Clinical API';

export const UNCONFIGURED_WARNING =
  'Drug interaction source is not licensed. No interaction data is available.';

const NAME_MAX = 120;
const DIN_MAX = 32;

const ALLOWED_DRUG_FIELDS = new Set(['name', 'din', 'ingredient']);

type CacheEntry = { expiresAt: number; result: InteractionResult };
const interactionCache = new Map<string, CacheEntry>();

/** Exposed for tests and for an operator-visible "clear cache" action if one is added. */
export function clearInteractionCache(): void {
  interactionCache.clear();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasControlCharacter(value: string): boolean {
  // Same test as the chart's reconciliation input: reject newlines, tabs and
  // other control characters, which is what free text smuggled into an
  // identifier looks like.
  return Array.from(value).some((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127;
  });
}

function cleanIdentifier(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max || hasControlCharacter(trimmed)) return null;
  return trimmed;
}

export type InteractionQueryParse =
  | { ok: true; query: InteractionQuery }
  | { ok: false; error: string };

/**
 * Validates the HTTP body before anything is normalized or sent.
 *
 * The key/field allow-list is the PHI boundary: a caller cannot smuggle a
 * patient name, a note or a date into the outbound payload because the only
 * keys that survive are `name`, `din` and `ingredient`. A body field outside
 * that set is a 400, not something silently dropped — silently dropping would
 * make the boundary invisible to the caller and to the test suite.
 */
export function parseInteractionQuery(body: unknown): InteractionQueryParse {
  if (!isRecord(body)) {
    return { ok: false, error: 'Send a JSON object with a drugs array.' };
  }
  if (Object.keys(body).some((key) => key !== 'drugs')) {
    return {
      ok: false,
      error: 'Send only a drugs array. Patient identifiers, notes and dates are not accepted.',
    };
  }
  if (!Array.isArray(body.drugs)) {
    return { ok: false, error: 'Send a drugs array.' };
  }
  if (body.drugs.length < 2) {
    return { ok: false, error: 'Add at least two medications to check.' };
  }
  if (body.drugs.length > MAX_INTERACTION_DRUGS) {
    return { ok: false, error: `Check at most ${MAX_INTERACTION_DRUGS} medications at a time.` };
  }

  const drugs: InteractionDrug[] = [];
  for (const entry of body.drugs) {
    if (!isRecord(entry) || Object.keys(entry).some((key) => !ALLOWED_DRUG_FIELDS.has(key))) {
      return {
        ok: false,
        error:
          'Each medication may contain only a name, a DIN and an ingredient. ' +
          'Patient identifiers, notes and dates are not accepted.',
      };
    }
    const name = cleanIdentifier(entry.name, NAME_MAX);
    if (!name) {
      return { ok: false, error: 'Each medication needs a name of 120 characters or fewer.' };
    }

    const drug: InteractionDrug = { name };
    if (entry.din !== undefined && entry.din !== '') {
      const din = cleanIdentifier(entry.din, DIN_MAX);
      if (!din) return { ok: false, error: 'A DIN must be a short identifier without line breaks.' };
      drug.din = din;
    }
    if (entry.ingredient !== undefined && entry.ingredient !== '') {
      const ingredient = cleanIdentifier(entry.ingredient, NAME_MAX);
      if (!ingredient) {
        return { ok: false, error: 'An ingredient must be 120 characters or fewer.' };
      }
      drug.ingredient = ingredient;
    }
    drugs.push(drug);
  }

  return { ok: true, query: { drugs } };
}

/** The exact outbound payload. Nothing outside this shape may be added. */
function outboundPayload(query: InteractionQuery): string {
  const drugs = query.drugs.map((drug) => ({
    name: drug.name,
    ...(drug.din ? { din: drug.din } : {}),
    ...(drug.ingredient ? { ingredient: drug.ingredient } : {}),
  }));
  return JSON.stringify({ drugs });
}

function cacheKey(query: InteractionQuery): string {
  const tokens = query.drugs
    .map((drug) => [drug.name, drug.din ?? '', drug.ingredient ?? ''].join('|').toLowerCase())
    .sort();
  return createHash('sha256').update(tokens.join('\n')).digest('hex');
}

function simpleName(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed || null;
  }
  if (isRecord(value) && typeof value.name === 'string') {
    const trimmed = value.name.trim();
    return trimmed || null;
  }
  return null;
}

function pairNames(row: Record<string, unknown>): [string, string] | null {
  const candidates: Array<[unknown, unknown]> = [
    [row.a, row.b],
    [row.drug1, row.drug2],
    [row.drug_a, row.drug_b],
    [row.drugA, row.drugB],
  ];
  for (const [left, right] of candidates) {
    const a = simpleName(left);
    const b = simpleName(right);
    if (a && b) return [a, b];
  }
  if (Array.isArray(row.drugs) && row.drugs.length >= 2) {
    const a = simpleName(row.drugs[0]);
    const b = simpleName(row.drugs[1]);
    if (a && b) return [a, b];
  }
  return null;
}

/**
 * Only canonical severities are mapped. A vendor word this code does not know
 * stays `unknown` — it is never folded into `minor`, because a downgrade is a
 * clinical claim the source did not make.
 */
function mapSeverity(value: unknown): InteractionSeverity {
  const text = typeof value === 'string' ? value.trim().toLowerCase() : '';
  switch (text) {
    case 'contraindicated':
      return 'contraindicated';
    case 'major':
      return 'major';
    case 'moderate':
      return 'moderate';
    case 'minor':
      return 'minor';
    default:
      return 'unknown';
  }
}

function summaryOf(row: Record<string, unknown>): string {
  for (const key of ['summary', 'description', 'detail'] as const) {
    const value = row[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return 'Interaction reported by the licensed source; the source supplied no summary text.';
}

function parsePayload(payload: unknown): { pairs: InteractionPair[]; warnings: string[] } | null {
  const rows = Array.isArray(payload)
    ? payload
    : isRecord(payload) && Array.isArray(payload.interactions)
      ? payload.interactions
      : null;
  if (!rows) return null;

  const pairs: InteractionPair[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  let missingIds = 0;

  for (const row of rows) {
    if (!isRecord(row)) {
      skipped += 1;
      continue;
    }
    const names = pairNames(row);
    if (!names) {
      skipped += 1;
      continue;
    }
    const rawId = row.id ?? row.interaction_id ?? row.source_id;
    const sourceId = typeof rawId === 'string' || typeof rawId === 'number'
      ? String(rawId).trim()
      : '';
    if (!sourceId) missingIds += 1;

    const pair: InteractionPair = {
      a: names[0],
      b: names[1],
      severity: mapSeverity(row.severity ?? row.severity_level ?? row.risk),
      summary: summaryOf(row),
      sourceId: sourceId || 'unidentified',
    };

    // The same pair may be repeated by a vendor across evidence records. Keep
    // one row per source record; identical records are not additional findings.
    const fingerprint = [pair.a, pair.b, pair.severity, pair.sourceId].join('\u0000').toLowerCase();
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    pairs.push(pair);
  }

  const warnings: string[] = [];
  if (skipped > 0) {
    warnings.push(
      `${skipped} interaction record${skipped === 1 ? '' : 's'} from the licensed source could not be ` +
        'read and were not displayed. This is not evidence that the combination is safe.',
    );
  }
  if (missingIds > 0) {
    warnings.push(
      `${missingIds} interaction record${missingIds === 1 ? '' : 's'} had no source identifier; ` +
        'trace them in the licensed dataset before relying on them.',
    );
  }
  return { pairs, warnings };
}

function errorName(error: unknown): string {
  return isRecord(error) && typeof error.name === 'string' ? error.name : '';
}

export interface InteractionSourceOptions {
  /** Defaults to DRUGBANK_API_KEY. */
  apiKey?: string;
  /** Defaults to DRUGBANK_INTERACTIONS_URL, supplied from the signed vendor contract. */
  endpoint?: string;
  /** Injectable for tests; defaults to the process-wide fetch. */
  fetchImpl?: typeof fetch;
  /** Injectable clock, milliseconds. */
  now?: () => number;
  timeoutMs?: number;
  cacheTtlMs?: number;
  /** Inject a private cache map so tests never share state. */
  cache?: Map<string, CacheEntry>;
}

/**
 * Checks a normalized drug set.
 *
 * - No key (or no contracted endpoint) → `source: 'unconfigured'`, no fetch.
 * - Licensed success → mapped pairs, dataset name and retrieval time.
 * - Timeout / transport failure / unreadable payload → empty pairs plus a
 *   warning. The function does not throw, and it never turns a failure into
 *   "no interactions".
 */
export async function checkInteractions(
  query: InteractionQuery,
  options: InteractionSourceOptions = {},
): Promise<InteractionResult> {
  const apiKey = (options.apiKey ?? process.env.DRUGBANK_API_KEY ?? '').trim();
  const endpoint = (options.endpoint ?? process.env.DRUGBANK_INTERACTIONS_URL ?? '').trim();

  if (!apiKey) {
    return { source: 'unconfigured', pairs: [], warnings: [UNCONFIGURED_WARNING] };
  }
  if (!endpoint) {
    return {
      source: 'unconfigured',
      pairs: [],
      warnings: [
        'A DrugBank API key is configured but DRUGBANK_INTERACTIONS_URL is not. ' +
          'No interaction data is available until the contracted endpoint is supplied.',
      ],
    };
  }

  const now = options.now ?? Date.now;
  const ttl = options.cacheTtlMs ?? INTERACTION_CACHE_TTL_MS;
  const cache = options.cache ?? interactionCache;
  const key = cacheKey(query);
  const hit = cache.get(key);
  if (hit && hit.expiresAt > now()) {
    return { ...hit.result, cached: true };
  }
  if (hit) cache.delete(key);

  const fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const timeoutMs = options.timeoutMs ?? INTERACTION_TIMEOUT_MS;
  const body = outboundPayload(query);

  let response: Response | null = null;
  let failure = '';

  // One retry, no more. A 4xx is a refusal (bad key, malformed contract) and
  // is not retried; transport errors, timeouts and 5xx get the single retry.
  for (let attempt = 0; attempt < 2 && !response; attempt += 1) {
    // A ref'd timer, cleared in `finally`. AbortSignal.timeout() uses an
    // unref'd timer, so a waiting request could let the process exit before the
    // deadline fired — which read as "no interaction data" only in the suite,
    // never in a live server. The controller is also what a real fetch cancels.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const candidate = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body,
        signal: controller.signal,
      });
      if (candidate.ok) {
        response = candidate;
        break;
      }
      failure = `returned HTTP ${candidate.status}`;
      if (candidate.status < 500) break;
    } catch (error) {
      const name = errorName(error);
      failure = name === 'TimeoutError' || name === 'AbortError'
        ? 'did not respond within the time limit'
        : 'could not be reached';
    } finally {
      clearTimeout(timer);
    }
  }

  if (!response) {
    return {
      source: 'licensed',
      pairs: [],
      warnings: [
        `The licensed interaction source ${failure || 'did not answer'}. ` +
          'No interaction data was retrieved; this does not establish that the combination is safe.',
      ],
    };
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return {
      source: 'licensed',
      pairs: [],
      warnings: [
        'The licensed interaction source returned a response that was not valid JSON. ' +
          'No interaction data was retrieved.',
      ],
    };
  }

  const parsed = parsePayload(payload);
  if (!parsed) {
    return {
      source: 'licensed',
      pairs: [],
      warnings: [
        'The licensed interaction source returned a response this server does not recognise. ' +
          'No interaction data was shown.',
      ],
    };
  }

  const result: InteractionResult = {
    source: 'licensed',
    pairs: parsed.pairs,
    warnings: parsed.warnings,
    dataset: DRUGBANK_DATASET,
    retrievedAt: new Date(now()).toISOString(),
  };
  cache.set(key, { expiresAt: now() + ttl, result });
  return result;
}
