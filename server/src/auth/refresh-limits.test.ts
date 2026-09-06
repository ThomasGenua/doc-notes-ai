import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Refresh limits at clinic scale — the endpoint issue #36 missed.
 *
 * #36 removed "N requests per fifteen minutes, keyed on IP" from the endpoints
 * it found, because a family practice has one internet connection and that
 * shape divides an allowance meant for a person across the whole building.
 * `/auth/login` was fixed. `/auth/refresh` kept `limiter(60, 15 * 60_000)`,
 * hard-coded at the route where no configuration could reach it.
 *
 * That is four refreshes a minute for an entire clinic. The access token lives
 * in memory, so every boot of /app posts here — every reload, every new tab,
 * every laptop waking from sleep. What the clinician sees when it runs out is
 * not a rate-limit message: the refresh fails, the route clears the cookie, and
 * they are signed out mid-clinic for no reason they can perceive.
 *
 * The end-to-end suite found it first, from the other side: 36 specs against
 * one IP crossed 60 refreshes inside one window on a fast CI runner, and the
 * last spec to ask failed on `expect(refreshed.ok())`. It passed on a slower
 * machine, where the same requests spread past the window — which is what a
 * fixed allowance over a long window looks like from the outside, and exactly
 * why it reads as flakiness rather than as a limit.
 *
 * These are source-level assertions on purpose. Driving 121 requests through a
 * real limiter to watch the 121st fail would take a minute of wall clock and
 * prove less than reading the two values, and `middleware.test.ts` already
 * covers that the limiter counts and refuses.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROUTES = readFileSync(path.join(HERE, 'routes.ts'), 'utf8');
const CONFIG = readFileSync(path.join(HERE, '../config.ts'), 'utf8');

describe('refresh request limit', () => {
  it('is counted per minute, not per quarter hour', () => {
    // The property #36 exists to protect. A window longer than a minute makes
    // the ceiling a budget the whole clinic shares for that long, and one
    // clinician's reload storm spends everybody's.
    const route = ROUTES.match(/app\.post\('\/auth\/refresh',\s*limiter\(([^)]*)\)/);
    assert.ok(route, '/auth/refresh no longer takes a limiter — has it moved?');
    // The WINDOW argument specifically. Matching the tail of the whole
    // argument list is not enough: `limiter(60, 15 * 60_000)` — the bug —
    // also ends in 60_000, and the first version of this test passed against
    // it.
    const [, window] = route[1]!.split(',');
    assert.equal(
      window?.trim(),
      '60_000',
      `/auth/refresh limiter window is not one minute: limiter(${route[1]})`,
    );
  });

  it('takes its ceiling from configuration rather than a literal', () => {
    // Hard-coding it is how this one survived the sweep: nothing in .env,
    // nothing in the deployment table, nothing a clinic hitting it could turn
    // up without reading the source.
    const route = ROUTES.match(/app\.post\('\/auth\/refresh',\s*limiter\(([^,]+),/);
    assert.ok(route);
    assert.equal(route[1]!.trim(), 'config.REFRESH_REQUESTS_PER_MINUTE');
  });

  it('is sized for a clinic rather than for one person', () => {
    // Read from config.ts rather than imported, so this holds without the
    // environment a loaded config demands. The number is a capacity decision;
    // what this pins is that lowering it is a deliberate act with a test to
    // change, not a quiet edit.
    const declared = CONFIG.match(
      /REFRESH_REQUESTS_PER_MINUTE:[^\n]*\.default\((\d+)\)/,
    );
    assert.ok(declared, 'REFRESH_REQUESTS_PER_MINUTE is no longer declared in config.ts');
    assert.ok(
      Number(declared[1]) >= 60,
      `default of ${declared[1]}/minute is below the old 60-per-15-minutes ceiling`,
    );
  });
});
