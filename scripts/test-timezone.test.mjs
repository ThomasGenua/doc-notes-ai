import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const exec = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const vitest = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url));

// Exercise the real configuration from a UTC parent. Merely checking TZ inside
// an already-Toronto worker would miss a regression in worker startup order.
for (const pool of ['threads', 'forks']) {
  test(`calendar invariants hold in ${pool} launched from UTC`, { timeout: 60_000 }, async () => {
    try {
      await exec(process.execPath, [vitest, 'run', 'src/lib/calendarDate.test.ts', `--pool=${pool}`, '--maxWorkers=1'], {
        cwd: root,
        env: { ...process.env, TZ: 'UTC' },
        timeout: 55_000,
        maxBuffer: 1024 * 1024,
      });
    } catch (error) {
      throw new Error(`Calendar tests failed in ${pool}:\n${error.stdout ?? ''}\n${error.stderr ?? ''}`, { cause: error });
    }
  });
}
