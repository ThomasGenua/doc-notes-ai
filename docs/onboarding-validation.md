# Validation notes

The onboarding change was initially tested on main `02460b3`, then rebased onto
`36693ea` while upstream dependency updates were landing.

Verified on the last working frontend dependency installation:

- Full frontend suite after rebase: 1,290 tests pass across 103 test files.
- Focused Playwright run: both onboarding browser tests and both authentication
  setup tests pass. Rehearsal boot/reload makes zero API requests and opens zero
  sockets; a lost successful setup response can be retried before returning to
  the real workspace. Clinical tables, pilot metrics and EMR handoffs stay empty.
- Production build and bundle-scope check: 12 pilot screens present, 119 non-pilot screens absent.
- Full-surface test build succeeds.
- New frontend tests: 12 passing (5 setup UI, 5 state/finish-day, 2 isolated practice UI).
- Frontend typecheck passes; lint: 0 errors, 240 existing explicit-any warnings,
  118 other existing warnings. No added lint debt.
- Fresh PostgreSQL 16 migration run succeeds; schema-backed query and generated
  type checks succeed. The new migration adds no table columns.
- Seven API/RLS transaction tests pass, including injected profile-write failure
  rollback and concurrent retries. Tests use a non-superuser, non-BYPASSRLS API role.

## Upstream clean-install blocker

After rebasing onto `36693ea`, a normal `npm ci --ignore-scripts` fails before
installation: `date-fns@4.4.0` does not satisfy `react-day-picker@8.10.2`'s peer
range (`^2.28.0 || ^3.0.0`). This change does not modify either dependency or
either lockfile. Do not use `--force` or `--legacy-peer-deps` as release validation.
Restore a compatible upstream dependency set and run the locked CI pipeline
before merging or releasing this PR. Builds using the pre-existing local
installation are feature checks, not evidence of a reproducible clean install.

The updated server lockfile installs, but its upstream Zod 4 upgrade also leaves
three type errors in unchanged `server/src/auth/routes.ts:61` and
`server/src/config.ts:46` (the one-argument `z.record` call and the old refinement
message callback). The onboarding files introduce none of those errors. The
server typecheck passed before the upstream dependency update; the updated
server needs that compatibility work before a release can pass the locked checks.

Windows-only verification details: the Vitest alias now uses `fileURLToPath`
instead of URL.pathname. Existing PDF source regex tests and generated-types
checks compare LF literally; normalizing local line endings (no Git diff) made
those checks pass. The lint-debt script's `execFileSync('npx', ...)` does not launch
on this Windows host, so the same totals were verified using the ESLint API.
