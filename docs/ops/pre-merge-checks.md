# Checking a change before merge while hosted CI is off

Hosted jobs can be blocked by the repository's Actions budget. An unstarted
job is not evidence that the application passed or failed its checks. Local
checks provide engineering evidence while the owner restores hosted capacity;
they do not replace required hosted checks or authorize a clinical release.

For a combined candidate-bound report, use
[the pilot release command](../pilot-release-report.md). It invokes this same
runner rather than maintaining a second set of software checks.

## The routine

Browser artifacts are now copied outside the disposable checkout into
`artifacts/e2e-shipped`, `artifacts/e2e-full`, and `artifacts/final` before cleanup.
Each snapshot includes a SHA-256 manifest. If preservation fails, cleanup keeps
the checkout and reports failure instead of deleting the remaining evidence.
Use synthetic data only; traces can contain application contents and must be
kept private. `connected-pdf-drafts` also attaches phase/status/timing diagnostics
without request or response bodies, and checks that a download retry matches
the exact archived bytes.

For a targeted local browser run on a workstation that reserves API port 8080,
set `E2E_API_PORT` to an unused port and build/run with
`VITE_API_URL=http://localhost:<that-port>`. Keep the app and API on the same
hostname (`localhost`) so refresh cookies remain same-site. The readiness probe
uses IPv4 loopback; its host does not change the browser's API URL. The full
pre-merge runner still uses its default isolated-service configuration.

1. Fetch the pull request's head and run the checks on it:

   ```sh
   git fetch origin pull/231/head:pr-231
   scripts/pre-merge-check.sh pr-231
   ```

   With no argument it checks your current `HEAD`. `--output <new-directory>`
   selects a new evidence directory. `--no-e2e` (after the ref, or on its own)
   skips the browser job, but now deliberately leaves incomplete evidence and
   a nonzero exit rather than reporting a complete qualification.

2. Review `local-checks.json` and `summary.txt`. The summary ends with every
   check that did not pass and why, the checks not covered locally and the
   overall outcome. A zero exit requires every declared local step, including
   cleanup, to pass. Failed setup, skipped or
   interrupted steps remain visible. A passing local run does not override
   hosted requirements or human review.

3. If a step also fails on main, it is not the pull request's fault. Check by
   running the script on `origin/main`, and say so in the pull request rather
   than merging silently over it.

4. Paste the summary into the pull request so the next person can see what was
   run.

The script checks the commit out into a temporary worktree, leaving your own
checkout and uncommitted work untouched. It generates unique per-run database,
role and bucket names, and cleans up only resources it successfully created.
It never drops an existing database to make room. Results and log hashes are
preserved outside the checkout, including when a step fails. Cleanup failures
are reported rather than hidden. A forced process/host termination can still
require operator cleanup of the specifically named run resources.

## What it runs

The same commands as `.github/workflows/ci.yml`, with the same throwaway test
keys:

| CI job | Steps |
| --- | --- |
| Frontend | eslint, lint-debt ledger, typecheck, unit tests, build, bundle scope |
| API server | typecheck, tests with no environment (catches a test that loads the config at import) |
| Database | all migrations on an empty database, schema, type and query checks, tests as a non-BYPASSRLS role |
| End-to-end | seed, shipped build, browser tests, full-surface build, full-surface browser tests |

The shipped browser tests run through `scripts/e2e-shipped.sh`. Specs tagged
`@own-storage` (clinic worksheet actions, document delivery, decision consult)
start their own synthetic object store on a fixed loopback port and refuse any
other endpoint, so each runs in its own pass with the API pointed at the port
its guard names, writing its failure artifacts under
`test-results/own-storage/<spec>` so the shared pass's are kept. Source-linked
draft suggestions stay off in those passes, as they ship, and the shared pass
checks that. Specs tagged `@care-drafts-enabled` then run in a last pass of their
own on freshly seeded data, with `AI_CARE_DRAFTS_ENABLED=true` and
`AI_DATA_BOUNDARY_ACKNOWLEDGED=true`, answered by the stub gateway and writing to
`test-results/care-drafts-enabled`. CI's end-to-end job runs the same passes.

Not mirrored: the container image builds/native OCR checks, the Deno edge-function
typecheck, CodeQL, and the manual language-release workflow. Run `docker build` and
`deno check` by hand when a change touches `Dockerfile*`, `deploy/` or
`supabase/functions/`.

Each executed check has a bounded timeout; a timeout is a failed check, not
permission to retry until it appears green.

## What it needs

- A POSIX Bash environment with `setsid`, GNU `timeout`, Git, Node 22 and npm.
  **Windows:** run the full runner inside a configured WSL/Linux environment
  with those tools. Git Bash alone normally lacks `setsid`; the runner refuses
  that missing prerequisite. The Node evidence-only command works separately
  from PowerShell using `npm.cmd`. Native Windows orchestration is not claimed.
- PostgreSQL 16 on an explicitly supplied loopback `PGHOST` and `PGPORT`, with
  `psql`, a superuser `PGUSER` and its test-only `PGPASSWORD`. Set
  `CHECK_DISPOSABLE_LOCAL=true` only for an approved disposable local cluster.
  Unique admin/API roles and passwords are generated for each run; the API
  role is not superuser or BYPASSRLS. Permanent `gptdoc_admin`/`gptdoc_api` roles
  and `CHECK_DB_PASSWORD` are no longer reused.
- `poppler-utils` and `tesseract-ocr` with the `eng fra spa por chi-sim jpn
  ita` language packs.
- `qpdf` (Apache-2.0) for encrypted official-form blanks. `npm run
  check:document-tools` in `server/` reports it; without it the official-form
  fill route refuses with `unsupported: 'decryption-unavailable'` instead of
  writing a file it could not open.
- A Playwright Chromium (`npx playwright install chromium`).
- An explicitly selected disposable S3-compatible local service:
  `CHECK_STORAGE_ENDPOINT`, `CHECK_STORAGE_ACCESS_KEY` and
  `CHECK_STORAGE_SECRET_KEY`. Only HTTP loopback endpoints are accepted. The
  service must support SSE-S3 and browser CORS for `http://localhost:4173`.
  The runner creates and verifies a new private bucket, then removes only
  that run-owned bucket. It does not start/stop a shared MinIO container,
  reuse an application bucket or inherit production AWS credentials.

No paid AI service is called: browser tests use `e2e/stub-gateway.mjs`.
Child commands receive an allowlisted environment, synthetic keys and captured
mail rather than inherited production provider settings. Dependency installation
in the fresh checkout still requires access to the configured npm registry. The
two installs, and nothing else, also receive the machine's network settings when
they are set: `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`, `HTTPS_PROXY`,
`HTTP_PROXY` and `NO_PROXY` (either case), and npm's own `cafile`, `proxy`,
`https-proxy`, `noproxy`, `registry` and `userconfig` settings. Behind a proxy
that inspects TLS, npm otherwise cannot verify the registry, and every package
it has not already cached fails to download.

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
