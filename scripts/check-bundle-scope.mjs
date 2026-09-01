#!/usr/bin/env node
/**
 * Fails if a production build contains a screen the pilot does not ship.
 *
 * The view gate refuses to RENDER an unreviewed screen, which was never the
 * same claim as the code being absent: Index.tsx names every screen in a
 * `lazy(() => import(...))`, so the bundler emitted all 114 of them and a
 * production artifact carried roughly 1.2 MB of billing, interoperability and
 * clinical-decision code that the running application would refuse to open.
 *
 * The build plugin removes them. This asserts that it did, because a build
 * optimisation nobody checks is one that silently stops working — and the
 * failure mode is not a slow page, it is unreviewed clinical code shipped to a
 * clinic.
 *
 * Both directions are enforced, like the lint ledger:
 *   - any non-pilot chunk present  -> fail, the surface leaked back in
 *   - any pilot chunk MISSING      -> fail, the plugin removed too much
 *
 * The second is the one that matters most. A plugin that stubs everything
 * would satisfy a presence-only check while shipping a broken product.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const DIST = 'dist/assets';
const REGISTRY = 'src/lib/viewReadiness.ts';

function registryComponents() {
  const src = readFileSync(REGISTRY, 'utf8');
  const re = /'[a-z0-9-]+':\s*\{\s*status:\s*'(\w+)',\s*component:\s*'(\w+)'/g;
  const pilot = [];
  const nonPilot = [];
  for (let m = re.exec(src); m; m = re.exec(src)) {
    (m[1] === 'pilot' ? pilot : nonPilot).push(m[2]);
  }
  return { pilot, nonPilot };
}

let files;
try {
  files = readdirSync(DIST).filter((f) => f.endsWith('.js'));
} catch {
  console.error(`check-bundle-scope: no ${DIST}. Run the build first.`);
  process.exit(2);
}

// Guard on the guard: a build that emitted almost nothing would pass every
// assertion below by vacuous truth.
if (files.length < 20) {
  console.error(`check-bundle-scope: only ${files.length} chunks in ${DIST}; that is not a real build.`);
  process.exit(2);
}

const { pilot, nonPilot } = registryComponents();
if (pilot.length === 0 || nonPilot.length === 0) {
  console.error('check-bundle-scope: could not read the view registry; refusing to pass.');
  process.exit(2);
}

const chunkFor = (component) => files.find((f) => f.startsWith(`${component}-`));

const leaked = nonPilot
  .map((c) => ({ component: c, file: chunkFor(c) }))
  .filter((x) => x.file);

const missing = pilot.filter((c) => !chunkFor(c));

if (leaked.length > 0) {
  const bytes = leaked.reduce((n, x) => n + statSync(join(DIST, x.file)).size, 0);
  console.error(
    `check-bundle-scope: ${leaked.length} screen(s) outside the pilot are in this build ` +
      `(${(bytes / 1024).toFixed(0)} KB).`,
  );
  for (const x of leaked.slice(0, 15)) console.error(`  ${x.component}  ->  ${x.file}`);
  if (leaked.length > 15) console.error(`  ... and ${leaked.length - 15} more`);
  console.error(
    '\nThese are screens the application refuses to open. Shipping the code anyway puts\n' +
      'unreviewed clinical and billing logic in an artifact handed to a clinic. Either the\n' +
      'screen belongs in the pilot — say so in viewReadiness.ts — or it must not be built.',
  );
  process.exit(1);
}

if (missing.length > 0) {
  console.error(`check-bundle-scope: ${missing.length} PILOT screen(s) are missing from this build:`);
  for (const c of missing) console.error(`  ${c}`);
  console.error('\nThe build is stripping screens the pilot ships. That is a broken product, not a smaller one.');
  process.exit(1);
}

console.log(
  `check-bundle-scope: ${pilot.length} pilot screens present, ${nonPilot.length} non-pilot screens absent.`,
);
