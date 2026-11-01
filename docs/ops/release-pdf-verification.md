# Release and PDF follow-up — 2026-11-01

Follow-up to the merged audit (#296). These are repository fixes, not a
production deployment or a statement of clinical/privacy qualification.

## Confirmed failures and fixes

- CI still referenced deleted deployment assets. Restore the API migration
  launcher, frontend image, Nginx configuration, first-boot roles and Caddy
  overlay. Copy the existing `database/migrations` directory into the image;
  no migration is renamed or rewritten.
- Compile operations tools with their shared imports under `dist/ops/`.
  Validate the runtime login before granting the existing application groups;
  reject a superuser, BYPASSRLS login, or shared admin/runtime login.
- Install PostgreSQL client 16 to match Compose's server 16. Debian bookworm's
  default client 15 cannot dump a newer server. The package source is the
  [official PGDG repository](https://www.postgresql.org/download/linux/debian/).
- The database CI job lacked Poppler/Tesseract, although document-delivery
  tests call real extraction. Install those prerequisites; keep the native
  synthetic-page qualification in the actual API image.
- Missing/inaccessible native tools now return a safe 503 instead of telling
  the user their document is invalid. No parser stderr, filenames, paths or
  patient content are returned in that error.
- The release-runner fixture now copies its browser-artifact preservation
  helper. The checks and cleanup remain mandatory; missing evidence still
  blocks release.
- MinIO test setup has a single synchronous bucket creator. The image's
  asynchronous default-bucket creation previously raced the helper and failed
  with `BucketAlreadyOwnedByYou`. CORS, SSE-S3, download equality and rejection
  of unsigned reads remain mandatory smoke checks.
- Browser selectors follow the audited `Consultations` / `Clinical Notes`
  labels. A failed test must not make every later test reuse a retired refresh
  cookie: save the current synthetic session before closing each worker's
  context. [Playwright replaces workers after failures](https://playwright.dev/docs/test-retries#failures),
  even with retries disabled. These session files remain ignored and are not
  included in uploaded artifacts.
- Each CI browser invocation has a 15-minute global timeout inside a 40-minute
  job budget, leaving room for setup, both builds and failure artifacts. No
  assertion or per-test timeout is relaxed, and retries remain disabled.
- Stable notification/calendar effect dependencies remove two lint warnings.
  Pilot interface identifiers are catalogued. Medication check-in questions
  retain their existing English template and now have an explicit language
  notice and full-entry preview before assignment. UI language changes do not
  rewrite saved clinical questions or medication snapshots.

## Patient-free PDF preflight

From the repository's `server/` directory:

```sh
npm run build:operations
npm run check:document-tools
# For a deliberately English-only development installation:
npm run check:document-tools -- --language en
```

Or inside the built image:

```sh
docker run --rm gptdoc-api node dist/ops/scripts/check-document-tools.js
```

Exit 0 means all four executables respond and the requested OCR language packs
are listed. Exit 1 means a missing tool/language or failed probe; exit 2 means
invalid arguments. Output contains only tool names, readiness and missing
language identifiers. It does not call the AI gateway or open patient files.
This checks prerequisites, not OCR accuracy; the native image tests exercise
synthetic embedded-text PDFs, scanned pages, previewing and subprocess cleanup.
The image includes English, French, Spanish, Portuguese, Simplified Chinese,
Japanese and Italian OCR packs. OCR remains local to the API host, and extracted
text still needs review before clinical use.

## Verification

Local targeted frontend tests, lint-debt ledger and frontend typecheck pass.
Server build and operations compilation pass; 28 targeted server/release tests
pass. In [CI run 41350461631](https://github.com/ThomasGenua/doc-notes-ai/actions/runs/41350461631),
the API suite and Container images job pass, including real synthetic PDF/OCR,
all language-pack probes, first-boot migrations, role checks and HTTP 404 tests.
That run exposed the MinIO bucket-creation race above.
On revision `d5bcd8ec`, [run 41351205102](https://github.com/ThomasGenua/doc-notes-ai/actions/runs/41351205102)
also passed the full frontend and database jobs, including document delivery.
The browser selector/session corrections and the isolated `/practice` Nginx
route smoke test were added afterward; use PR #297's latest checks for their
results. Browser tests still discover all 186 cases in 83 files and lint cleanly.
This Windows environment
has neither Docker nor a complete Poppler/Tesseract installation. Do not count
mocked extraction tests as native qualification.

Local Windows limitations: the full API run had 577 passes, one shell-fixture
timeout and four optional skips. A later isolated shell run also exceeded its
120-second subprocess limit; earlier focused coverage passed. The Linux API
suite passed twice. A duplicate full Windows frontend run was stopped after
the Linux frontend suite passed; focused local frontend/account/catalog tests
passed. These interrupted/failed local runs are not reported as green.

The Container images job now additionally checks compiled operations paths,
PostgreSQL client version, all OCR language packs, first-boot migrations on a
fresh disposable volume, runtime role attributes/memberships, prerendered
Contact/Pricing pages, the app shell and real HTTP 404/noindex responses.
The disposable-volume cleanup is scoped to that CI run's unique Compose
project; it is not an instruction for a production volume.

## Production checks and unresolved access

Read-only public probes on 2026-11-01:

- `https://api.gptdoc.ai/health`: HTTP 200, `status: ok`.
- `https://api.gptdoc.ai/ready`: HTTP 200, `status: ready`.
- An unauthenticated WebSocket upgrade at `/realtime`: HTTP 404 from Express,
  through Cloudflare. The current upgrade handler should return 401 without a
  token. This is not a successful WebSocket connection and is still unresolved.

The owner confirmed Render **My Workspace** for read-only inspection. Both
service-list requests returned null/no accessible services, including previews.
That does not prove GPTDoc is absent from Render; it means the connection did
not expose a service to inspect. No production logs, environment values or
database rows were read, and nothing was deployed or reconfigured.

Before a pilot, the deployment owner must:

1. Identify the actual API service/host and grant read-only access to its
   deployment metadata and sanitized errors (no tokens or patient payloads).
2. Verify deployed commit, apply outstanding migrations through the controlled
   migration job, and check schema/role grants. An unauthenticated health check
   cannot establish whether the clinical-alerts query succeeds for a clinician.
3. Route `/realtime` to the API's HTTP server with WebSocket upgrades preserved;
   use the exact Nginx/Apache/Cloudflare checks in `../audit-deployment.md`.
   Caddy's supplied reverse proxy supports upgrades, but adding this file to
   Git does not change the current production proxy.
4. Run the PDF preflight on that host and a synthetic end-to-end upload/extract/
   review/export test. Confirm storage access, cleanup and backup/restore with
   the clinic's approved deployment configuration.

Do not enable live EMR filing, unvalidated clinical AI, or Canadian-residency
claims to get a test or deployment to pass.
