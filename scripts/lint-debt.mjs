/**
 * The lint ledger: eslint errors gate CI outright, and the two warning
 * categories are counted against checked-in ceilings that may only move DOWN.
 *
 * Why not just fix the warnings: 287 `any`s across 95 files is a
 * multi-thousand-line diff on a release candidate, and a rewrite that size to
 * satisfy a linter is how regressions get into a codebase that holds health
 * records. Why not ignore them: a warning nobody counts is decoration, and
 * the eight rules-of-hooks violations fixed alongside this script had been
 * sitting in exactly that pile.
 *
 * So, the same shape as KNOWN_UNCHECKED in src/lib/uncheckedWrites.test.ts:
 *
 *   count > ceiling  → fail: new debt was added; fix it, don't raise the number
 *   count < ceiling  → fail: paydown wasn't banked; lower the ceiling to match
 *
 * The second direction is what keeps the number honest. Without it the ceiling
 * drifts up from reality and the first direction quietly stops meaning
 * anything.
 */
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const eslintBin = join(dirname(require.resolve('eslint/package.json')), 'bin/eslint.js');

const CEILINGS = {
  '@typescript-eslint/no-explicit-any': 229,
  // Everything else at warn severity — today: react-hooks/exhaustive-deps and
  // react-refresh/only-export-components. Deliberately not per-rule: these are
  // small enough to share one number.
  other: 112,
};

let raw;
try {
  // Invoke the installed CLI directly; npx is a .cmd shim on Windows and
  // cannot be launched with execFileSync without an unnecessary shell.
  raw = execFileSync(process.execPath, [eslintBin, '.', '--format', 'json'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
} catch (error) {
  // eslint exits 1 when errors exist; the JSON is still on stdout. Errors are
  // CI's own gate (the plain `npx eslint .` step) — this script only counts
  // warnings, but refuses to count them off a run that failed to produce JSON.
  raw = error.stdout;
  if (!raw) {
    console.error('lint-debt: eslint produced no output');
    process.exit(2);
  }
}

const results = JSON.parse(raw);
const counts = { '@typescript-eslint/no-explicit-any': 0, other: 0 };
for (const file of results) {
  for (const message of file.messages) {
    if (message.severity !== 1) continue;
    if (message.ruleId === '@typescript-eslint/no-explicit-any') {
      counts['@typescript-eslint/no-explicit-any'] += 1;
    } else {
      counts.other += 1;
    }
  }
}

// The guard on the guard: an empty result set means eslint ran over nothing —
// a config change, a glob typo — and every ceiling would "pass" vacuously.
if (results.length < 100) {
  console.error(`lint-debt: eslint reported on only ${results.length} files, which cannot be right.`);
  process.exit(2);
}

let failed = false;
for (const [key, ceiling] of Object.entries(CEILINGS)) {
  const actual = counts[key];
  if (actual > ceiling) {
    console.error(
      `lint-debt: ${key} is at ${actual}, above the ceiling of ${ceiling}.\n` +
        `  New warnings were added. Fix them rather than raising the ceiling.`,
    );
    failed = true;
  } else if (actual < ceiling) {
    console.error(
      `lint-debt: ${key} is at ${actual}, below the ceiling of ${ceiling}.\n` +
        `  Debt was paid down — bank it: lower the ceiling in scripts/lint-debt.mjs to ${actual}.`,
    );
    failed = true;
  } else {
    console.log(`lint-debt: ${key} holds at ${actual}`);
  }
}

process.exit(failed ? 1 : 0);
