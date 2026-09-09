# Validation notes

The onboarding change was initially tested on main `02460b3`, then rebased onto
`ed8c36f` while upstream dependency updates were landing.

Feature verification (repeated with the final locked dependencies as noted below):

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

## Final locked-dependency verification

Upstream PRs #123 and #124 resolved the date-fns peer conflict and server Zod 4
type errors encountered on `36693ea`. On `ed8c36f`, a fresh
`npm ci --ignore-scripts` succeeds without force or legacy peer resolution.
This feature change does not modify dependencies or lockfiles.

Confirmed again with the current locked dependencies: server typecheck, all
seven onboarding API/RLS tests, production build, bundle-scope check, full-surface
build and lint (0 errors; unchanged 240/118 warnings). The full frontend suite
passes again: 1,290 tests across 103 files using `--pool=threads --maxWorkers=4`.
The final production-build Playwright run also passes all four tests.

Remaining merge/release checks:

- Frontend typecheck reports five errors in unchanged
  `src/components/ui/resizable.tsx`: its `PanelGroup`/`PanelResizeHandle` API is
  incompatible with the upgraded `react-resizable-panels` v4 dependency.
- The upgraded Vitest fork workers time out during startup on this Windows
  host. The thread-pool run passes without a project configuration change;
  require the normal CI runner to pass before merging.
- This host runs Node 24.11.0; locked jsdom 30 requests Node >=24.15.0 on the
  Node 24 line. Treat that engine warning as an environment limitation.
- `npm audit` reports one high-severity development-tool dependency advisory,
  GHSA-2883-xcg3-v3hh, in js-yaml 4.3.1 via ESLint. Address in the upstream
  dependency maintenance work; no production dependency finding was reported.

Windows-only verification details: the Vitest alias now uses `fileURLToPath`
instead of URL.pathname. Existing PDF source regex tests and generated-types
checks compare LF literally; normalizing local line endings (no Git diff) made
those checks pass. The lint-debt script's `execFileSync('npx', ...)` does not launch
on this Windows host, so the same totals were verified using the ESLint API.
