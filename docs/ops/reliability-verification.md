# Local reliability checks and observed deployment drift

GitHub Actions workflows remain disabled. These checks run locally; none
requires enabling Actions or changing workflow files.

## What failed and what changed

- In failed run `43332462340`, `HeadBucket` returned 404 for a new store, then
  `make_bucket: patient-documents` succeeded. The actual fatal error was a
  closed connection on the encrypted `smoke.bin` upload. A missing bucket was
  not, by itself, the terminal failure.
- The test setup now checks readiness, creates only after a missing-bucket
  response, and verifies authenticated bucket access before upload. Temporary
  transport/service failures get at most five requests with explicit connection
  and read timeouts. Permission, certificate and ownership errors still fail.
  The encrypted round trip, private-read refusal and browser CORS assertions
  remain mandatory. This does not change production storage behavior.
  A real cold-start check also caught curl emitting `000` on failed attempts;
  only the successful attempt's output is now returned, so a valid 403 cannot
  become `000000403` after transport recovery.
- Vitest sets Toronto's timezone in its parent process before creating workers.
  Setting `test.env.TZ` only inside a thread worker was too late for native Date
  behavior. A separate regression launches the calendar suite from UTC with both
  thread and fork pools.
- The 100-note closeout pagination test still exercises the full page boundary,
  but no longer calculates accessibility/visibility for every button just to
  find the load-more control. The appointment test identifies its validation
  alert explicitly and also runs with the device-timezone warning present.
  Test retries and global timeouts are not increased.

## Reproduce

Install the lockfiles with `npm ci` and `npm --prefix server ci`, using a
supported Node version. From the repository root:

```sh
npm run typecheck
npm --prefix server run typecheck
npx vitest run --pool=threads --maxWorkers=2
npm run test:diagnostics
node --import tsx --test server/src/release/storage-request.test.ts server/src/release/storage-s3.test.ts
npm run build
```

`npm run test:diagnostics` deliberately launches fresh UTC processes; do not
set a shell timezone to make the calendar regressions pass.

For real synthetic object storage, use Docker, AWS CLI and curl, and an unused
container name/ports. The script replaces only the container with that name:

```sh
export OBJECT_STORAGE_CONTAINER=gptdoc-disposable-storage-check
export OBJECT_STORAGE_PORT=19000 OBJECT_STORAGE_CONSOLE_PORT=19001
bash deploy/object-storage.sh
bash deploy/object-storage.sh stop
```

Never point this helper at production storage. Browser integration also needs
a disposable Postgres database, migrated schema, non-BYPASSRLS API role, seeded
synthetic accounts and the local model stub, as described by the E2E setup in
`.github/workflows/ci.yml`. Reading that setup does not enable the workflow.

## Point-in-time recovery drill

Continuous archiving is configuration plus a host timer, not a code path a unit
test can prove. The repository-side evidence is:

- `deploy/postgres/pitr.conf` and the `postgres` service in
  `compose.production.yml` set `wal_level=replica`, `archive_mode=on`,
  `archive_timeout=300` and an `archive_command` that writes into
  `WAL_ARCHIVE_DIR`;
- `deploy/wal-archive.sh` takes the base backup, encrypts and ships WAL, and
  prunes old local history;
- `npm --prefix server run backup:check` reads `pg_settings` and
  `pg_stat_archiver` and fails when the live server is not archiving;
- `deploy/restore-drill.sh` proves replay to a declared timestamp and writes the
  marker that `backup:check` reads.

Run the drill on a disposable host that has the archive, or a copy of it:

```sh
PITR_TARGET_TIME='2026-11-26 14:30:00+00' \
WAL_ARCHIVE_DIR=/var/lib/gptdoc/wal-archive \
  sh deploy/restore-drill.sh
```

It refuses `TARGET_ENV=production`, publishes no port, and removes its container
and scratch data on exit. Expected evidence is a promoted cluster, a non-zero
`public.patient_notes` count, one latest `public.audit_logs` row, the achieved
RPO in seconds and the drill wall time.

This change syntax-checks the shell scripts (`sh -n`) and tests the
archive-setting rules; it does not run a base backup, a restore or a deploy. A
drill that has not been run is not evidence that recovery works.

## Verification on this branch

- Production build and marketing prerender checks passed; frontend/API
  typechecks passed. Repository lint had no errors (existing warnings remain).
- Full frontend suite: **348 files / 3,441 tests passed** on the first corrected
  full run, with two thread workers and no shell timezone workaround.
- Diagnostics: **6 passed**, including fresh UTC parents with both worker pools.
- API unit suite: **663 passed / 4 skipped**. Database-gated suites were not
  enabled in that unit run; the browser run used real migrated Postgres with
  a restricted API role. The Linux test container needed Git, Git metadata and
  LF shell scripts; initial environment-only failures were corrected before
  the final full API run. Changed-file lint and API typecheck then passed.
- Real MinIO: **two empty-store starts passed** encryption, read-back, CORS and
  private-object checks, using AWS CLI 2.40.2 and the pinned repository image.
- Browser integration: **30 passed**, zero retries, covering `scribe.spec.ts`,
  `document-text-review.spec.ts` and `landing.spec.ts` (plus sign-in setup).
  This is targeted E2E coverage, not a claim that every browser spec was run.
- Production Nginx: `/`, `/pricing`, `/pricing/`, `/contact` and `/faq` returned
  prerendered content with HTTP 200; an unknown route returned 404 and noindex.

These checks used disposable local services and synthetic data. The model was
a local stub; these results are software evidence, not clinical qualification.

## Deployment was deferred by the owner

Public checks on 2026-11-13 UTC found:

- Frontend `/version.json`: `02f060b7a83e36321c5abe8a6fc3dd200b9a3c2c`, built
  September 29, not the current main baseline `87926a8a`.
- API `/version`: legacy metadata for `b5ade0de41b6d5f8e8e1fe8bd1eab4eb06f6a44c`,
  also built September 29, and different from the frontend.
- `/pricing` and a nonexistent URL both returned HTTP 200 with the old generic
  Ontario-first title and no prerendered heading. Status 200 alone therefore
  does not prove that pricing works.

The production build and `deploy/nginx-frontend.conf` on main already contain
pricing prerendering and proper unknown-route handling. Deploy the **complete**
`dist` output, including route directories, `app.html`, `404.html` and assets;
copying only `index.html` cannot deliver that fix. Do not use Vite's development
server as the production route verifier.

The owner subsequently asked to focus on codebase functionality and not the
server connection/deployment. No production process, proxy, database,
environment file or deployment was changed during these checks. The following
is a handoff for a future deployment, not a claim that one was performed.

Before updating, identify the actual checkout, process manager, static root,
proxy/tunnel destination, currently running revision and backup/rollback point.
Preserve secrets and clinic data; do not replace `.env`, reset a dirty checkout,
or skip migration-ledger checks. Deploy a tested, explicitly selected main SHA,
not this unmerged branch. Follow the matching Docker or manual-install path in
`docs/deployment.md` once the actual layout is known.

After deployment, verify both build identities and direct/public health, then
check `/`, `/pricing`, `/contact` and `/faq` for real prerendered content and
their correct titles. A nonexistent public URL must return HTTP 404 with
`noindex`; a 200 SPA fallback is a failure. Check a sign-in page without creating
an account or writing patient data. Realtime routing can be checked with
`deploy/check-realtime.mjs` as described in `docs/home-server-realtime.md`.
