import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Every client call to a consent-gated AI function must send `aiConsent`.
 *
 * The server refuses a function declaring `requiresEncounterConsent` unless the
 * request carries the flag (server/src/ai/consent.ts, requestConsentRefusal).
 * That refusal is a 403 with no other symptom, so a call site that omits the
 * flag does not fail loudly — the feature simply never works. Two shipped that
 * way and stayed broken: CriticalFactsTray never returned a fact, and speaker
 * turns never appeared on a stored note.
 *
 * The gated list is READ FROM THE SERVER REGISTRY rather than restated here.
 * A copy would drift, and drift is the whole failure mode: verify-note-grounding
 * gained the flag server-side in one change and its caller was updated in the
 * same one, but nothing connected the two, so the two older call sites went on
 * being wrong.
 */
const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

/** Function names the server marks as requiring encounter consent. */
function gatedFunctionNames(): string[] {
  const registry = readFileSync(`${repoRoot}/server/src/ai/registry.ts`, 'utf8');
  // Each entry is `  'name': {` at two-space indent; the block runs until the
  // next entry at the same indent.
  const entries = [...registry.matchAll(/^ {2}'([a-z0-9-]+)':\s*\{$/gm)];
  return entries
    .filter(([, name], i) => {
      const start = entries[i].index!;
      const end = i + 1 < entries.length ? entries[i + 1].index! : registry.length;
      return registry.slice(start, end).includes('requiresEncounterConsent: true');
    })
    .map(([, name]) => name);
}

/** Every .ts/.tsx file under src/, excluding tests. */
function sourceFiles(): string[] {
  return readdirSync(`${repoRoot}/src`, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map((f) => `${repoRoot}/src/${f}`);
}

/**
 * The argument list of the `invoke(...)` call starting at `from`, by paren
 * balance — a fixed-size window would either miss a long body or run into the
 * next call.
 */
function invokeArguments(src: string, from: number): string {
  const open = src.indexOf('(', from);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '(') depth++;
    else if (src[i] === ')' && --depth === 0) return src.slice(open, i + 1);
  }
  return src.slice(open);
}

interface CallSite {
  file: string;
  fn: string;
  args: string;
}

function consentGatedCallSites(): CallSite[] {
  const gated = gatedFunctionNames();
  const sites: CallSite[] = [];

  for (const file of sourceFiles()) {
    const src = readFileSync(file, 'utf8');
    if (!src.includes('functions.invoke')) continue;

    for (const fn of gated) {
      const pattern = new RegExp(`functions\\.invoke\\(\\s*['"]${fn}['"]`, 'g');
      for (const match of src.matchAll(pattern)) {
        sites.push({
          file: file.slice(repoRoot.length),
          fn,
          args: invokeArguments(src, match.index!),
        });
      }
    }
  }
  return sites;
}

describe('client calls to consent-gated AI functions', () => {
  const sites = consentGatedCallSites();

  it('finds the call sites, so the check is not vacuous', () => {
    // Guards against a rename or a refactor to a wrapper silently emptying the
    // set — after which the assertion below would pass while checking nothing.
    expect(gatedFunctionNames().length).toBeGreaterThanOrEqual(5);
    expect(sites.length).toBeGreaterThanOrEqual(4);
  });

  it('sends aiConsent from every one of them', () => {
    const missing = sites
      .filter((s) => !s.args.includes('aiConsent'))
      .map((s) => `${s.fn} at ${s.file}`);

    expect(missing, 'these calls will be refused with a 403 by the server').toEqual([]);
  });
});
