import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { DocumentTextError, runTool } from './extract.js';

const privateFailure = (error: unknown) => error instanceof DocumentTextError
  && error.status === 422 && !error.message.includes('SYNTHETIC PRIVATE');

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
    throw error;
  }
}

async function readyPid(marker: string): Promise<number> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    try {
      const pid = Number(await readFile(marker, 'utf8'));
      assert.ok(Number.isSafeInteger(pid) && pid > 0);
      return pid;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    await pause(20);
  }
  throw new Error('Synthetic child did not become ready.');
}

describe('native parser subprocess lifecycle', () => {
  it('returns normal output with literal arguments and the minimal native environment', async () => {
    const key = 'NATIVE_RUNNER_SYNTHETIC_SECRET';
    const previous = process.env[key]; process.env[key] = 'SYNTHETIC PRIVATE';
    try {
      const output = await runTool(process.execPath, ['-e',
        "console.log(JSON.stringify({ argument: process.argv[1], secret: process.env.NATIVE_RUNNER_SYNTHETIC_SECRET ?? null, threads: process.env.OMP_THREAD_LIMIT }))",
        'literal; echo SYNTHETIC'], AbortSignal.timeout(15_000));
      assert.deepEqual(JSON.parse(output), { argument: 'literal; echo SYNTHETIC', secret: null, threads: '1' });
    } finally {
      if (previous === undefined) delete process.env[key]; else process.env[key] = previous;
    }
  });

  it('reports nonzero native exit without leaking stderr or output', async () => {
    await assert.rejects(runTool(process.execPath, ['-e',
      "console.error('SYNTHETIC PRIVATE'); console.log('SYNTHETIC PRIVATE'); process.exit(17)"], AbortSignal.timeout(15_000)), privateFailure);
  });

  it('settles failed spawns only after close and keeps their errors private', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'gptdoc-native-missing-'));
    try { await assert.rejects(runTool(join(folder, 'SYNTHETIC PRIVATE-missing-tool'), [], AbortSignal.timeout(15_000)), error =>
      error instanceof DocumentTextError && error.status === 503 && /unavailable/.test(error.message) && !error.message.includes('SYNTHETIC PRIVATE')); }
    finally { await rm(folder, { recursive: true, force: true }); }
  });

  it('keeps synchronous invalid-spawn errors private', async () => {
    await assert.rejects(runTool('SYNTHETIC PRIVATE\u0000', [], AbortSignal.timeout(15_000)), privateFailure);
  });

  it('refuses an already-aborted invocation without spawning a child', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'gptdoc-native-preabort-'));
    const marker = join(folder, 'synthetic.pid');
    const controller = new AbortController(); controller.abort();
    try {
      await assert.rejects(runTool(process.execPath, ['-e',
        "require('node:fs').writeFileSync(process.argv[1], String(process.pid))", marker], controller.signal), privateFailure);
      await assert.rejects(access(marker), { code: 'ENOENT' });
    } finally { await rm(folder, { recursive: true, force: true }); }
  });

  it('kills a SIGTERM-ignoring child and confirms it is gone before abort rejection', { timeout: 30_000 }, async () => {
    const folder = await mkdtemp(join(tmpdir(), 'gptdoc-native-abort-'));
    const marker = join(folder, 'synthetic.pid');
    const ignoredMarker = join(folder, 'synthetic-sigterm.pid');
    const controller = new AbortController();
    let pid: number | undefined;
    // Attach a rejection handler immediately while waiting for child readiness.
    const outcome = runTool(process.execPath, ['-e',
      "const fs = require('node:fs'); process.on('SIGTERM', () => fs.writeFileSync(process.argv[2], String(process.pid))); setInterval(() => {}, 1000); fs.writeFileSync(process.argv[1], String(process.pid))",
      marker, ignoredMarker], controller.signal).then(output => ({ output, error: undefined }), error => ({ output: undefined, error: error as unknown }));
    try {
      pid = await readyPid(marker); assert.equal(alive(pid), true);
      if (process.platform !== 'win32') {
        process.kill(pid, 'SIGTERM');
        assert.equal(await readyPid(ignoredMarker), pid);
        assert.equal(alive(pid), true, 'The synthetic child must really ignore SIGTERM before abort.');
      }
      controller.abort();
      const result = await outcome;
      assert.ok(privateFailure(result.error));
      assert.equal(alive(pid), false, 'The native job must not reject while its child remains alive.');
    } finally {
      controller.abort();
      // This is only the exact synthetic child PID created by this test.
      if (pid !== undefined && alive(pid)) process.kill(pid, 'SIGKILL');
      await outcome;
      await rm(folder, { recursive: true, force: true });
    }
  });
});
