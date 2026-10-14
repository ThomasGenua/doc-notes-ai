# Checking a change before merge while hosted CI is off

GitHub Actions is switched off for this repository to save runner minutes.
Nothing checks a pull request automatically, so main has gone red three times
from merges nobody ran: duplicate translation keys, stale browser tests, and
tests that only fail with no environment. Run the checks yourself before
merging.

## The routine

1. Fetch the pull request's head and run the checks on it:

   ```sh
   git fetch origin pull/231/head:pr-231
   scripts/pre-merge-check.sh pr-231
   ```

   With no argument it checks your current `HEAD`. Add `--no-e2e` (after the
   ref, or on its own) to skip the browser job for a server-only or docs-only
   change.

2. Merge only if it ends with `All steps passed`. The summary prints one line
   per step, with the logs directory for anything that failed.

3. If a step also fails on main, it is not the pull request's fault. Check by
   running the script on `origin/main`, and say so in the pull request rather
   than merging silently over it.

4. Paste the summary into the pull request so the next person can see what was
   run.

The script checks the commit out into a temporary worktree, so your own
checkout and its uncommitted work are untouched. It drops its databases and the
worktree when it ends, and keeps only the logs.

## What it runs

The same commands as `.github/workflows/ci.yml`, with the same throwaway test
keys:

| CI job | Steps |
| --- | --- |
| Frontend | eslint, lint-debt ledger, typecheck, unit tests, build, bundle scope |
| API server | typecheck, tests with no environment (catches a test that loads the config at import) |
| Database | all migrations on an empty database, schema, type and query checks, tests as a non-BYPASSRLS role |
| End-to-end | seed, shipped build, browser tests, full-surface build, full-surface browser tests |

Not mirrored: the container image builds, the Deno edge-function typecheck,
CodeQL, and the manual language-release workflow. Run `docker build` and
`deno check` by hand when a change touches `Dockerfile*`, `deploy/` or
`supabase/functions/`.

On a four-core machine the whole run takes about 35 minutes; the browser tests
are about 20 of them.

## What it needs

- Node 22, and PostgreSQL 16 reachable as a superuser through the usual `PG*`
  variables. On first use it creates the two login roles CI uses
  (`gptdoc_admin` with BYPASSRLS, `gptdoc_api` without), with the password
  `ci` unless `CHECK_DB_PASSWORD` is set.
- `poppler-utils` and `tesseract-ocr` with the `eng fra spa por chi-sim jpn
  ita` language packs.
- A Playwright Chromium (`npx playwright install chromium`).
- S3-compatible storage on `S3_ENDPOINT` (default `http://127.0.0.1:9000`). If
  nothing answers there and Docker is available, the script starts the same
  MinIO image CI uses (`deploy/object-storage.sh`) and stops it afterwards.

No paid AI service is called: the browser tests use `e2e/stub-gateway.mjs`.

## Turning hosted CI back on for less (proposal, not applied)

Each push to a pull request runs all six jobs, and the merge runs them again on
main. From local timings, one run is roughly 60–75 runner-minutes: end-to-end
about 30, images 10–15, database about 9, frontend about 7, CodeQL 5–10, the
rest a few minutes. GitHub's free private allowance is 2,000 minutes a month,
so about 30 runs. These changes keep the same gates and cut most of that. They
are listed for you to decide on; none of them is in the workflow files.

1. **Skip the heavy jobs on draft pull requests.** Add `ready_for_review` to
   the `pull_request` types and `if: github.event.pull_request.draft == false`
   to the database, end-to-end and images jobs. Work in progress gets the
   ten-minute frontend and API checks; the full run happens once, when the pull
   request is marked ready.
2. **Do not repeat the run after merging.** Drop `push: branches: [main]`, or
   keep it for the frontend and API jobs only, and turn on "Require branches to
   be up to date before merging" so the pull request's run already tested what
   lands. Saves one full run per merge.
3. **Skip what a change cannot affect.** Ignore `docs/**` and `**/*.md` for
   every job, and use a path filter (for example `dorny/paths-filter`) so a
   frontend-only change skips the database job and a server-only change skips
   the frontend job. Use job-level `if:` rather than workflow `paths:`, so
   required checks report as skipped instead of waiting forever.
4. **Build images weekly and on release tags**, not on every push.
5. **Run CodeQL weekly** (it already has a Monday schedule) and drop its push
   and pull-request triggers.
6. **Cache the Playwright browser** (`~/.cache/ms-playwright`, keyed by the
   Playwright version) and give the end-to-end job a 40-minute timeout. Its
   tests now take about 20 minutes locally, the current limit is 20, and a
   run that times out is minutes spent for no answer.
7. **Keep Dependabot to one grouped pull request per project per week**, as it
   is now. Every Dependabot pull request is a full run.

For a typical pull request with four pushes, the current setup costs about
five full runs (four plus the merge), roughly 350 minutes. With 1, 2, 4 and 5,
it is three short runs and one full run without images, roughly 75 minutes.
