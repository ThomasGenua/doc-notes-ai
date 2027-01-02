/** Synthetic note fidelity harness. Default mode makes NO network requests. */
import { gatewayApiKey, gatewayUrl as activeGatewayUrl } from '../src/ai/providers.js';
import { canadaRoute } from '../src/ai/canada.js';
import { chatFetch } from '../src/ai/canada-chat.js';
import { execFileSync } from 'node:child_process';
import { open, readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { AI_FUNCTIONS } from '../src/ai/registry.js';
import { EVAL_CASES } from '../src/ai/evals/cases.js';
import { captureNotes, gatewayUrl, manifestFor, qualityReport, reviewWorksheet } from '../src/ai/evals/note-quality.js';

async function main() {
  const { values } = parseArgs({ options: {
    preflight: { type: 'boolean' }, 'run-synthetic': { type: 'boolean' },
    output: { type: 'string' }, report: { type: 'string' }, 'review-template': { type: 'string' },
  } });
  const modes = [values.preflight, values['run-synthetic'], Boolean(values.report)].filter(Boolean).length;
  if (modes > 1 || (values.output && !values['run-synthetic']) || (values['review-template'] && !values.report)) {
    throw new Error('Choose preflight, --run-synthetic --output NEW_FILE, or --report FILE [--review-template NEW_FILE].');
  }
  const cwd = fileURLToPath(new URL('../../', import.meta.url));
  const git = (...args: string[]) => execFileSync('git', ['-c', `safe.directory=${cwd.replaceAll('\\', '/').replace(/\/$/, '')}`, ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const revision = git('rev-parse', 'HEAD'), clean = !git('status', '--porcelain', '--untracked-files=normal');
  const spec = AI_FUNCTIONS['voice-to-note']!;
  const manifest = manifestFor(EVAL_CASES, spec, revision);
  if (!values.report && !values['run-synthetic']) {
    console.log(JSON.stringify({ mode: 'preflight_only', manifest, workingTreeClean: clean,
      providerCallsMade: 0, clinicalReleaseReady: false, next: 'Commit changes, then explicitly approve the configured gateway and cost before --run-synthetic. See docs/note-quality-evaluation.md.' }, null, 2));
    return clean ? 0 : 2;
  }
  if (!clean) throw new Error('Commit or separately preserve working changes first. Captures/reports must bind to a clean candidate.');
  if (values.report) {
    if ((await stat(values.report)).size > 8 * 1024 * 1024) throw new Error('Capture file exceeds 8 MiB.');
    const input: unknown = JSON.parse(await readFile(values.report, 'utf8'));
    const report = qualityReport(input, manifest, EVAL_CASES);
    if (values['review-template']) {
      if (report.integrityErrors.length) throw new Error('Cannot create a review worksheet from invalid evidence.');
      const file = await open(values['review-template'], 'wx', 0o600);
      try { await file.writeFile(JSON.stringify(reviewWorksheet(input as Parameters<typeof reviewWorksheet>[0]), null, 2)); }
      finally { await file.close(); }
    }
    console.log(JSON.stringify(report, null, 2));
    return report.automatedChecksPassed ? 0 : 1;
  }
  if (!values.output) throw new Error('Explicit capture requires --output NEW_FILE (never overwritten).');
  const url = gatewayUrl(canadaRoute() ? activeGatewayUrl() : process.env.AI_GATEWAY_URL), apiKey = gatewayApiKey();
  if (!apiKey) throw new Error('Set DEEPSEEK_API_KEY (or AI_GATEWAY_API_KEY for another gateway) in the operator environment, not in an argument or committed file.');
  // Reserve before any paid call. Interruption leaves an empty, invalid capture,
  // never a partial file that can pass. No default PHI or provider output in logs.
  const file = await open(values.output, 'wx', 0o600);
  try {
    const capture = await captureNotes(manifest, EVAL_CASES, spec, { url, apiKey,
      fetcher: (target, init) => chatFetch(String(target), init as RequestInit & { body: string }) });
    await file.writeFile(JSON.stringify(capture, null, 2));
    const report = qualityReport(capture, manifest, EVAL_CASES);
    console.log(JSON.stringify(report, null, 2));
    return report.automatedChecksPassed ? 0 : 1;
  } finally { await file.close(); }
}

try { process.exitCode = await main(); }
catch {
  // Do not echo arbitrary CLI paths, git output, provider payloads or secrets.
  console.error('Note evaluation setup failed. Check mode, clean checkout, HTTPS gateway settings and a new writable output path. See docs/note-quality-evaluation.md. No clinical qualification recorded.');
  process.exitCode = 2;
}
