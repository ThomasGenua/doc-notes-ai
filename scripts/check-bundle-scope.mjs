#!/usr/bin/env node
/**
 * Fails if a production build contains a screen the product does not ship, or
 * is missing one it does.
 *
 * The view gate refuses to RENDER a screen outside the shipped surface, which
 * was never the same claim as the code being absent: Index.tsx names every
 * screen in a `lazy(() => import(...))`, so without the build plugin the
 * bundler emits all of them, and a production artifact carries billing,
 * interoperability and clinical-decision code the application refuses to open.
 *
 * The build plugin removes them. This asserts that it did, because a build
 * optimisation nobody checks is one that silently stops working — and the
 * failure mode is not a slow page, it is unreviewed clinical code shipped to a
 * clinic.
 *
 * Both directions are enforced, like the lint ledger:
 *   - any stripped screen's chunk present  -> fail, the surface leaked back in
 *   - any shipped screen's chunk MISSING   -> fail, the plugin removed too much
 *
 * The second is the one that matters most. A plugin that stubs everything
 * would satisfy a presence-only check while shipping a broken product.
 *
 * The surface is the pilot screens plus the V1 launch list (build/viewSurface.mjs).
 * Set VITE_ENABLE_LEGACY_VIEWS=true to check a build made with that flag.
 */
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { viewSurface } from '../build/viewSurface.mjs';

const DIST = 'dist/assets';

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

const { shipped, stripped } = viewSurface({ legacy: process.env.VITE_ENABLE_LEGACY_VIEWS === 'true' });
if (shipped.length === 0 || stripped.length === 0) {
  console.error('check-bundle-scope: could not read the view registry; refusing to pass.');
  process.exit(2);
}

const chunkFor = (component) => files.find((f) => f.startsWith(`${component}-`));

const leaked = stripped
  .map((c) => ({ component: c, file: chunkFor(c) }))
  .filter((x) => x.file);

const missing = shipped.filter((c) => !chunkFor(c));

if (leaked.length > 0) {
  const bytes = leaked.reduce((n, x) => n + statSync(join(DIST, x.file)).size, 0);
  console.error(
    `check-bundle-scope: ${leaked.length} screen(s) the product does not ship are in this build ` +
      `(${(bytes / 1024).toFixed(0)} KB).`,
  );
  for (const x of leaked.slice(0, 15)) console.error(`  ${x.component}  ->  ${x.file}`);
  if (leaked.length > 15) console.error(`  ... and ${leaked.length - 15} more`);
  console.error(
    '\nThese are screens the application refuses to open. Shipping the code anyway puts\n' +
      'unreviewed clinical and billing logic in an artifact handed to a clinic. Either the\n' +
      'screen ships — say so in viewReadiness.ts — or it must not be built.',
  );
  process.exit(1);
}

if (missing.length > 0) {
  console.error(`check-bundle-scope: ${missing.length} shipped screen(s) are missing from this build:`);
  for (const c of missing) console.error(`  ${c}`);
  console.error('\nThe build is stripping screens the product ships. That is a broken product, not a smaller one.');
  process.exit(1);
}

console.log(
  `check-bundle-scope: ${shipped.length} shipped screens present, ${stripped.length} other screens absent.`,
);
